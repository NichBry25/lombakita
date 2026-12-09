// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { CompetitionError } from "@/server/competitions/competition-core";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";

const {
  requireAuthenticatedSession,
  assertCompetitionInInstitution,
  cancelCompetitionForInsufficientParticipation,
  confirmCompetitionWillProceed,
  resolveParticipationTarget,
  cancelCabangForInsufficientParticipation,
  confirmCabangWillProceed,
  assertCompetitionAccess,
} = vi.hoisted(() => ({
  assertCompetitionAccess: vi.fn(),
  requireAuthenticatedSession: vi.fn(),
  assertCompetitionInInstitution: vi.fn(),
  cancelCompetitionForInsufficientParticipation: vi.fn(),
  confirmCompetitionWillProceed: vi.fn(),
  resolveParticipationTarget: vi.fn(),
  cancelCabangForInsufficientParticipation: vi.fn(),
  confirmCabangWillProceed: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/competitions/competition-access", () => ({ assertCompetitionAccess }));
vi.mock("@/server/competitions/competition-service", () => ({
  assertCompetitionInInstitution,
}));
vi.mock("@/server/competitions/competition-participation-service", () => ({
  cancelCompetitionForInsufficientParticipation,
  confirmCompetitionWillProceed,
  resolveParticipationTarget,
  cancelCabangForInsufficientParticipation,
  confirmCabangWillProceed,
}));

import { POST } from "./route";

const session = {
  user: { id: "owner_1", role: "recruiter", email: "owner@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const request = (decision: unknown, expectedUserId?: string) =>
  new Request("http://localhost", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(expectedUserId !== undefined ? { [SESSION_USER_HEADER]: expectedUserId } : {}),
    },
    body: JSON.stringify({ decision }),
  });

const context = (institutionSlug = "lk-univ") => ({
  params: Promise.resolve({ institutionSlug, competitionId: "comp_1" }),
});

const jsonRequest = (body: unknown) =>
  new Request("http://localhost", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("POST .../participation-decision", () => {
  beforeEach(() => {
    resolveParticipationTarget.mockResolvedValue({ kind: "competition" });
    assertCompetitionAccess.mockResolvedValue({
      competition: {},
      membershipRole: "institution_owner",
    });
  });
  afterEach(() => vi.clearAllMocks());

  it("cancels through the access-checked service", async () => {
    requireAuthenticatedSession.mockResolvedValue(session);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    cancelCompetitionForInsufficientParticipation.mockResolvedValue({
      competition: { id: "comp_1", status: "published", cancelledAt: new Date() },
      cancelledRegistrationCount: 8,
    });

    const response = await POST(request("cancel"), context("  LK-Univ "));

    expect(response.status).toBe(200);
    expect(assertCompetitionInInstitution).toHaveBeenCalledWith("lk-univ", "comp_1");
    expect(cancelCompetitionForInsufficientParticipation).toHaveBeenCalledWith("owner_1", "comp_1");
    expect(confirmCompetitionWillProceed).not.toHaveBeenCalled();
  });

  it("confirms proceeding below the minimum", async () => {
    requireAuthenticatedSession.mockResolvedValue(session);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    confirmCompetitionWillProceed.mockResolvedValue({
      competition: { id: "comp_1", status: "published", participationConfirmedAt: new Date() },
      cancelledRegistrationCount: 0,
    });

    const response = await POST(request("proceed"), context());

    expect(response.status).toBe(200);
    expect(confirmCompetitionWillProceed).toHaveBeenCalledWith("owner_1", "comp_1");
    expect(cancelCompetitionForInsufficientParticipation).not.toHaveBeenCalled();
  });

  it("rejects an unknown decision before invoking a service", async () => {
    requireAuthenticatedSession.mockResolvedValue(session);
    assertCompetitionInInstitution.mockResolvedValue(undefined);

    const response = await POST(request("later"), context());
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(400);
    expect(body.error.code).toBe("competition_invalid_payload");
    expect(cancelCompetitionForInsufficientParticipation).not.toHaveBeenCalled();
    expect(confirmCompetitionWillProceed).not.toHaveBeenCalled();
  });

  it("returns 409 when the minimum has already been met", async () => {
    requireAuthenticatedSession.mockResolvedValue(session);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    cancelCompetitionForInsufficientParticipation.mockRejectedValue(
      new CompetitionError(
        "competition_participation_decision_unavailable",
        409,
        "The competition is already confirmed and can no longer be cancelled",
      ),
    );

    const response = await POST(request("cancel"), context());

    expect(response.status).toBe(409);
  });

  it("returns 409 competition_participation_decision_unavailable before the registration close", async () => {
    requireAuthenticatedSession.mockResolvedValue(session);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    cancelCompetitionForInsufficientParticipation.mockRejectedValue(
      new CompetitionError(
        "competition_participation_decision_unavailable",
        409,
        "The participation decision is not available before registrationEndAt",
      ),
    );

    const response = await POST(request("cancel"), context());
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(409);
    expect(body.error.code).toBe("competition_participation_decision_unavailable");
  });

  it("returns 403 when the caller is neither owner nor staff", async () => {
    requireAuthenticatedSession.mockResolvedValue(session);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    cancelCompetitionForInsufficientParticipation.mockRejectedValue(
      new AccessError("forbidden", 403, "Institution owner/staff access required"),
    );

    const response = await POST(request("cancel"), context());

    expect(response.status).toBe(403);
  });

  it("returns 409 and never reaches a decision service when the expected user is another account", async () => {
    requireAuthenticatedSession.mockResolvedValue(session);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    cancelCompetitionForInsufficientParticipation.mockResolvedValue({
      competition: { id: "comp_1", status: "published", cancelledAt: new Date() },
      cancelledRegistrationCount: 0,
    });

    const response = await POST(request("cancel", "someone_else"), context());
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(409);
    expect(body.error.code).toBe("session_user_mismatch");
    // A guard below this line would still answer 409, with the competition already cancelled.
    expect(cancelCompetitionForInsufficientParticipation).not.toHaveBeenCalled();
  });

  it("lets a staff member decide", async () => {
    requireAuthenticatedSession.mockResolvedValue({
      ...session,
      user: { ...session.user, id: "staff_1" },
    });
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    assertCompetitionAccess.mockResolvedValue({
      competition: {},
      membershipRole: "institution_staff",
    });
    cancelCompetitionForInsufficientParticipation.mockResolvedValue({
      competition: { id: "comp_1", status: "published", cancelledAt: new Date() },
      cancelledRegistrationCount: 3,
    });

    const response = await POST(request("cancel"), context());

    expect(response.status).toBe(200);
    expect(assertCompetitionAccess).toHaveBeenCalledWith("staff_1", "comp_1", "member");
    expect(cancelCompetitionForInsufficientParticipation).toHaveBeenCalledWith("staff_1", "comp_1");
  });

  it("checks access before it reads the cabang", async () => {
    requireAuthenticatedSession.mockResolvedValue(session);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    assertCompetitionAccess.mockRejectedValueOnce(
      new AccessError("forbidden", 403, "Institution owner/staff access required"),
    );

    const response = await POST(
      jsonRequest({ decision: "cancel", categoryId: "cat_other" }),
      context(),
    );
    const body = (await response.json()) as { error?: { code?: string } };

    expect(response.status).toBe(403);
    expect(body.error?.code).toBe("forbidden");
    expect(assertCompetitionAccess).toHaveBeenCalledWith("owner_1", "comp_1", "member");
    expect(resolveParticipationTarget).not.toHaveBeenCalled();
    expect(cancelCabangForInsufficientParticipation).not.toHaveBeenCalled();
    expect(cancelCompetitionForInsufficientParticipation).not.toHaveBeenCalled();
  });

  it("decides the cabang the body names", async () => {
    requireAuthenticatedSession.mockResolvedValue(session);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    resolveParticipationTarget.mockResolvedValue({ kind: "cabang", categoryId: "cat_1" });
    cancelCabangForInsufficientParticipation.mockResolvedValue({
      category: {
        id: "cat_1",
        cancelledAt: new Date(),
        cancellationReason: "insufficient_participants",
        participationConfirmedAt: null,
      },
      cancelledRegistrationCount: 2,
      competitionCancelled: false,
    });
    confirmCabangWillProceed.mockResolvedValue({
      category: {
        id: "cat_1",
        cancelledAt: null,
        cancellationReason: null,
        participationConfirmedAt: new Date(),
      },
      cancelledRegistrationCount: 0,
      competitionCancelled: false,
    });

    const cancelResponse = await POST(
      jsonRequest({ decision: "cancel", categoryId: "cat_1" }),
      context(),
    );

    expect(cancelResponse.status).toBe(200);
    expect(resolveParticipationTarget).toHaveBeenCalledWith("comp_1", "cat_1");
    expect(cancelCabangForInsufficientParticipation).toHaveBeenCalledWith(
      "owner_1",
      "comp_1",
      "cat_1",
    );
    expect(cancelCompetitionForInsufficientParticipation).not.toHaveBeenCalled();
    expect(confirmCompetitionWillProceed).not.toHaveBeenCalled();

    const proceedResponse = await POST(
      jsonRequest({ decision: "proceed", categoryId: "cat_1" }),
      context(),
    );

    expect(proceedResponse.status).toBe(200);
    expect(confirmCabangWillProceed).toHaveBeenCalledWith("owner_1", "comp_1", "cat_1");
  });

  it("answers the refusal of the cabang choice and decides nothing", async () => {
    requireAuthenticatedSession.mockResolvedValue(session);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    resolveParticipationTarget.mockRejectedValue(
      new CompetitionError(
        "competition_invalid_payload",
        400,
        "categoryId is required for a competition with more than one cabang",
      ),
    );

    const response = await POST(jsonRequest({ decision: "cancel" }), context());
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(400);
    expect(body.error.code).toBe("competition_invalid_payload");
    expect(cancelCompetitionForInsufficientParticipation).not.toHaveBeenCalled();
    expect(confirmCompetitionWillProceed).not.toHaveBeenCalled();
    expect(cancelCabangForInsufficientParticipation).not.toHaveBeenCalled();
    expect(confirmCabangWillProceed).not.toHaveBeenCalled();
  });
});
