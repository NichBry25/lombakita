// @vitest-environment node

import type { Session } from "next-auth";
import { describe, expect, it, vi } from "vitest";

const { reportUnexpectedErrorMock } = vi.hoisted(() => ({ reportUnexpectedErrorMock: vi.fn() }));
vi.mock("@/server/observability/report-unexpected-error", () => ({
  reportUnexpectedError: reportUnexpectedErrorMock,
}));

import {
  AccessError,
  assertAuthenticatedSession,
  assertSessionMatchesExpectedUser,
  assertSessionRole,
  normalizeSessionRole,
  toAccessDeniedResponse,
  type AuthenticatedSession,
} from "@/server/auth/access-core";
import { assertAccountNotDeactivated } from "@/server/registration-documents/registration-document-service";

type TransactionArgument = Parameters<typeof assertAccountNotDeactivated>[0];

// Answers the one account-status read the guard makes, the way the database would.
const transactionReadingAccountStatus = (status: string): TransactionArgument =>
  ({
    select: () => ({
      from: () => ({
        where: () => ({ for: () => Promise.resolve([{ status }]) }),
      }),
    }),
  }) as unknown as TransactionArgument;

const buildSession = (overrides?: Partial<Session>): Session => {
  return {
    user: {
      id: "user_123",
      email: "candidate@example.com",
      role: "candidate",
      name: null,
      image: null,
    },
    expires: new Date(Date.now() + 60_000).toISOString(),
    ...overrides,
  } as Session;
};

describe("access-core", () => {
  it("throws unauthenticated when session is missing", () => {
    expect(() => assertAuthenticatedSession(null)).toThrow(AccessError);
  });

  it("normalizes authenticated session for a candidate", () => {
    const session = assertAuthenticatedSession(buildSession());

    expect(session.user.id).toBe("user_123");
    expect(session.user.role).toBe("candidate");
  });

  it("throws forbidden for disallowed roles", () => {
    const session = assertAuthenticatedSession(buildSession());

    expect(() => assertSessionRole(session, ["platform_ops"])).toThrowError(
      /Insufficient role permissions/i,
    );
  });

  it("allows explicitly permitted roles", () => {
    const session = assertAuthenticatedSession(
      buildSession({ user: { id: "ops_1", role: "platform_ops" } as Session["user"] }),
    );

    const guarded = assertSessionRole(session, ["platform_ops", "finance_ops"]);

    expect(guarded.user.role).toBe("platform_ops");
  });

  // DEC-0060 capability model — a dual-verified self-service account signed in under one role
  // still satisfies a gate for its other verified role.
  it("allows a candidate gate for a recruiter-active account that also has candidate verified", () => {
    const session = assertAuthenticatedSession(
      buildSession({
        user: {
          id: "dual_1",
          role: "recruiter",
          verifiedRoles: ["candidate", "recruiter"],
        } as Session["user"],
      }),
    );

    expect(() => assertSessionRole(session, ["candidate"])).not.toThrow();
    expect(() => assertSessionRole(session, ["recruiter"])).not.toThrow();
  });

  it("forbids a recruiter gate for a candidate-only account", () => {
    const session = assertAuthenticatedSession(
      buildSession({
        user: {
          id: "cand_only",
          role: "candidate",
          verifiedRoles: ["candidate"],
        } as Session["user"],
      }),
    );

    expect(() => assertSessionRole(session, ["recruiter"])).toThrowError(
      /Insufficient role permissions/i,
    );
  });

  // No privilege widening: an operational account whose candidate_verified_at is a migration
  // CHECK-satisfier (surfaced as verifiedRoles: ["candidate"]) must NOT gain candidate access,
  // because its active role is not self-service.
  it("forbids a candidate gate for a platform_ops account even when verifiedRoles contains candidate", () => {
    const session = assertAuthenticatedSession(
      buildSession({
        user: {
          id: "ops_backfill",
          role: "platform_ops",
          verifiedRoles: ["candidate"],
        } as Session["user"],
      }),
    );

    expect(() => assertSessionRole(session, ["candidate"])).toThrowError(
      /Insufficient role permissions/i,
    );
    // its own operational gate still passes
    expect(() => assertSessionRole(session, ["platform_ops"])).not.toThrow();
  });

  // Step 6.2 — suspension gate.
  it("throws account_suspended (403) when session.user.suspendedAt is set, before any role check", () => {
    const suspended = buildSession({
      user: {
        id: "user_123",
        role: "candidate",
        suspendedAt: "2026-06-02T00:00:00.000Z",
      } as Session["user"],
    });

    try {
      assertAuthenticatedSession(suspended);
      throw new Error("expected AccessError");
    } catch (e) {
      expect(e).toBeInstanceOf(AccessError);
      expect((e as AccessError).code).toBe("account_suspended");
      expect((e as AccessError).status).toBe(403);
    }
  });

  it("does not block when suspendedAt is absent", () => {
    const session = assertAuthenticatedSession(buildSession());
    expect(session.user.id).toBe("user_123");
  });
});

// Step 7.1-MFA choke point #1 of 2 (the other is requireRolePage, page-guard.test.ts). This is the
// API-side half of the "confined session" guard-removal proof: an operational session that passes
// sessionHasRole must still be refused by assertSessionRole until mfaStatus is satisfied.
describe("assertSessionRole — MFA gate", () => {
  it("throws mfa_enrolment_required for an operational role with no verified factor", () => {
    const session = assertAuthenticatedSession(
      buildSession({
        user: {
          id: "ops_1",
          role: "platform_ops",
          mfaStatus: "enrolment_required",
        } as Session["user"],
      }),
    );

    try {
      assertSessionRole(session, ["platform_ops"]);
      throw new Error("expected AccessError");
    } catch (e) {
      expect(e).toBeInstanceOf(AccessError);
      expect((e as AccessError).code).toBe("mfa_enrolment_required");
      expect((e as AccessError).status).toBe(403);
    }
  });

  it("throws mfa_challenge_required for an operational role with a stale or absent claim", () => {
    const session = assertAuthenticatedSession(
      buildSession({
        user: {
          id: "ops_1",
          role: "finance_ops",
          mfaStatus: "challenge_required",
        } as Session["user"],
      }),
    );

    expect(() => assertSessionRole(session, ["finance_ops"])).toThrowError(AccessError);
    try {
      assertSessionRole(session, ["finance_ops"]);
    } catch (e) {
      expect((e as AccessError).code).toBe("mfa_challenge_required");
    }
  });

  // GUARD-REMOVAL PROOF target, together with the two throwing cases above: deleting
  // assertMfaSatisfiedForOperationalSession's call site makes every one of these three tests
  // indistinguishable — the two "required" cases would stop throwing.
  it("allows an operational role once mfaStatus is satisfied", () => {
    const session = assertAuthenticatedSession(
      buildSession({
        user: { id: "ops_1", role: "platform_ops", mfaStatus: "satisfied" } as Session["user"],
      }),
    );

    expect(() => assertSessionRole(session, ["platform_ops"])).not.toThrow();
  });

  it("never gates a self-service role on mfaStatus, even if the field were somehow set", () => {
    const session = assertAuthenticatedSession(
      buildSession({
        user: {
          id: "cand_1",
          role: "candidate",
          verifiedRoles: ["candidate"],
          mfaStatus: "enrolment_required",
        } as Session["user"],
      }),
    );

    expect(() => assertSessionRole(session, ["candidate"])).not.toThrow();
  });

  it("covers reviewer_or_judge by the isSelfServiceRole negation, not a role literal", () => {
    const session = assertAuthenticatedSession(
      buildSession({
        user: {
          id: "rev_1",
          role: "reviewer_or_judge",
          mfaStatus: "enrolment_required",
        } as Session["user"],
      }),
    );

    try {
      assertSessionRole(session, ["reviewer_or_judge"]);
      throw new Error("expected AccessError");
    } catch (e) {
      expect((e as AccessError).code).toBe("mfa_enrolment_required");
    }
  });

  it("defaults an absent mfaStatus (a pre-existing test fixture) to not_applicable", () => {
    const session = assertAuthenticatedSession(
      buildSession({ user: { id: "ops_1", role: "platform_ops" } as Session["user"] }),
    );

    expect(session.user.mfaStatus).toBe("not_applicable");
    expect(() => assertSessionRole(session, ["platform_ops"])).not.toThrow();
  });
});

describe("normalizeSessionRole — Rollback Step 1.3 fail-clean behaviour", () => {
  it.each(["candidate", "recruiter", "reviewer_or_judge", "platform_ops", "finance_ops"] as const)(
    "accepts %s as a valid user-level role",
    (role) => {
      expect(normalizeSessionRole(role)).toBe(role);
    },
  );

  it.each(["student", "institution_admin", "institution_staff"])(
    "rejects legacy pre-rollback token %s with AccessError unauthenticated",
    (legacyRole) => {
      expect(() => normalizeSessionRole(legacyRole)).toThrowError(AccessError);
    },
  );

  it("rejects unknown tokens", () => {
    expect(() => normalizeSessionRole("not_a_real_role")).toThrowError(AccessError);
  });

  it("one stale-session refusal for a bad role and a deactivated account", async () => {
    const refusalForBadRole = (() => {
      try {
        normalizeSessionRole("student");
      } catch (error) {
        return error;
      }
      return null;
    })();
    const refusalForDeactivatedAccount = await assertAccountNotDeactivated(
      transactionReadingAccountStatus("deactivated"),
      "user_gone",
    ).catch((error: unknown) => error);

    expect(refusalForBadRole).toBeInstanceOf(AccessError);
    expect(refusalForDeactivatedAccount).toBeInstanceOf(AccessError);
    const badRoleRefusal = refusalForBadRole as AccessError;
    const deactivatedRefusal = refusalForDeactivatedAccount as AccessError;
    expect(deactivatedRefusal.code).toBe("unauthenticated");
    expect(deactivatedRefusal.status).toBe(401);
    expect(deactivatedRefusal.code).toBe(badRoleRefusal.code);
    expect(deactivatedRefusal.status).toBe(badRoleRefusal.status);
    expect(deactivatedRefusal.message).toBe(badRoleRefusal.message);
  });

  it("lets an account that is not deactivated through", async () => {
    await expect(
      assertAccountNotDeactivated(transactionReadingAccountStatus("active"), "user_live"),
    ).resolves.toBeUndefined();
  });

  it("rejects null / undefined / empty strings", () => {
    expect(() => normalizeSessionRole(null)).toThrowError(AccessError);
    expect(() => normalizeSessionRole(undefined)).toThrowError(AccessError);
    expect(() => normalizeSessionRole("")).toThrowError(AccessError);
  });

  it("rejects a session whose role field carries the legacy 'student' token", () => {
    const session = {
      user: { id: "user_legacy", role: "student", email: "x@example.com" },
      expires: new Date(Date.now() + 60_000).toISOString(),
    } as unknown as Session;

    expect(() => assertAuthenticatedSession(session)).toThrowError(AccessError);
  });

  it("rejects a session whose role field carries the legacy 'institution_admin' token", () => {
    const session = {
      user: { id: "user_legacy_admin", role: "institution_admin", email: "x@example.com" },
      expires: new Date(Date.now() + 60_000).toISOString(),
    } as unknown as Session;

    expect(() => assertAuthenticatedSession(session)).toThrowError(AccessError);
  });
});

describe("assertSessionMatchesExpectedUser — cross-session form-submission guard", () => {
  const buildAuthSession = (userId: string): AuthenticatedSession =>
    assertAuthenticatedSession(
      buildSession({ user: { id: userId, role: "candidate" } as Session["user"] }),
    );

  const makeRequest = (header?: string): Request => {
    const headers = new Headers();
    if (header !== undefined) {
      headers.set("X-Expected-User-Id", header);
    }
    return new Request("http://localhost/api/v1/candidate/me/profile", {
      method: "PATCH",
      headers,
    });
  };

  it("passes when header matches session.user.id", () => {
    const session = buildAuthSession("user_match");
    const request = makeRequest("user_match");
    expect(() => assertSessionMatchesExpectedUser(request, session)).not.toThrow();
  });

  it("throws session_user_mismatch (409) when header differs from session", () => {
    const session = buildAuthSession("user_session");
    const request = makeRequest("user_different");
    try {
      assertSessionMatchesExpectedUser(request, session);
      expect.fail("expected AccessError");
    } catch (err) {
      expect(err).toBeInstanceOf(AccessError);
      expect((err as AccessError).code).toBe("session_user_mismatch");
      expect((err as AccessError).status).toBe(409);
    }
  });

  it("passes when header is absent (backward compatibility with older clients)", () => {
    const session = buildAuthSession("user_no_header");
    const request = makeRequest(undefined);
    expect(() => assertSessionMatchesExpectedUser(request, session)).not.toThrow();
  });

  it("passes when header is empty string (treated as absent)", () => {
    const session = buildAuthSession("user_empty_header");
    const request = makeRequest("");
    expect(() => assertSessionMatchesExpectedUser(request, session)).not.toThrow();
  });
});

describe("account state unavailable refusal", () => {
  it("refuses a flagged session before suspension or role validation", () => {
    const session = buildSession({
      user: {
        id: "user_123",
        role: undefined,
        suspendedAt: "2026-10-14T00:00:00.000Z",
        accountStateUnavailable: true,
      } as unknown as Session["user"],
    });
    expect(() => assertAuthenticatedSession(session)).toThrowError(
      expect.objectContaining({
        code: "account_state_unavailable",
        status: 503,
        message: "Account status is temporarily unavailable",
      }),
    );
  });
  it("passes an account_state_unavailable AccessError through as HTTP 503", async () => {
    const error = new AccessError(
      "account_state_unavailable" as never,
      503 as never,
      "Account status is temporarily unavailable",
    );
    const response = toAccessDeniedResponse(error);
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "account_state_unavailable",
        message: "Account status is temporarily unavailable",
      },
    });
  });
});

describe("toAccessDeniedResponse — unexpected errors", () => {
  it("reports an error that is not an AccessError and answers the fixed 500", async () => {
    reportUnexpectedErrorMock.mockClear();
    const error = new Error("Failed query: x\nparams: secret-value");

    const response = toAccessDeniedResponse(error);

    expect(reportUnexpectedErrorMock).toHaveBeenCalledWith("an access-guarded route", error);
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "access_guard_failed",
        message: "Unexpected access-guard failure",
      },
    });
  });

  it("does not report an AccessError", () => {
    reportUnexpectedErrorMock.mockClear();

    toAccessDeniedResponse(new AccessError("forbidden", 403, "Forbidden"));

    expect(reportUnexpectedErrorMock).not.toHaveBeenCalled();
  });
});
