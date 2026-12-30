// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { CompetitionError } from "@/server/competitions/competition-core";
import { FeeRuleError } from "@/server/finance/fee-rule-service";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";

const {
  requireAuthenticatedSession,
  publishOrOpenHostCheck,
  unpublishCompetition,
  assertCompetitionInInstitution,
  warn,
} = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  publishOrOpenHostCheck: vi.fn(),
  unpublishCompetition: vi.fn(),
  assertCompetitionInInstitution: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/competitions/competition-service", () => ({
  unpublishCompetition,
  assertCompetitionInInstitution,
}));
vi.mock("@/server/host-trust/host-check-service", () => ({ publishOrOpenHostCheck }));
vi.mock("@/lib/logger", () => ({ logger: { warn, info: vi.fn(), error: vi.fn() } }));

import { POST as PUBLISH } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { POST as UNPUBLISH } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/unpublish/route";

const adminSession = {
  user: { id: "admin_1", role: "recruiter", email: "admin@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const staffSession = {
  user: { id: "staff_1", role: "recruiter", email: "staff@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const memberSession = {
  user: { id: "member_1", role: "recruiter", email: "member@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const studentSession = {
  user: { id: "stud_1", role: "candidate", email: "stud@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makeRequest = () =>
  new Request("http://localhost", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });

// The header the shells attach through `sessionFetch`. Read from the helper rather than written
// out here, so a rename fails at the import instead of leaving this test asserting a dead name.
const makeRequestWithExpectedUser = (expectedUserId: string) =>
  new Request("http://localhost", {
    method: "POST",
    headers: { "content-type": "application/json", [SESSION_USER_HEADER]: expectedUserId },
  });

const makeParams = (institutionSlug: string, competitionId: string) => ({
  params: Promise.resolve({ institutionSlug, competitionId }),
});

const baseCompetition = {
  id: "comp_1",
  institutionId: "inst_1",
  status: "published",
  publishedAt: new Date().toISOString(),
};

describe("POST /api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns 200 on draft → published with verified institution", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    publishOrOpenHostCheck.mockResolvedValue({
      outcome: "published",
      competition: baseCompetition,
    });
    const response = await PUBLISH(makeRequest(), makeParams("lk-univ", "comp_1"));
    expect(response.status).toBe(200);
    expect(assertCompetitionInInstitution).toHaveBeenCalledWith("lk-univ", "comp_1");
    expect(publishOrOpenHostCheck).toHaveBeenCalledWith("admin_1", "comp_1", undefined, {
      feeDisclosureAcknowledged: false,
    });
    expect(await response.json()).toEqual({ competition: baseCompetition });
  });

  it("passes the fee disclosure flag of the body to the press", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    publishOrOpenHostCheck.mockResolvedValue({
      outcome: "published",
      competition: baseCompetition,
    });
    const postWithBody = (body: string) =>
      new Request("http://localhost", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });

    const acknowledged = await PUBLISH(
      postWithBody('{"feeDisclosureAcknowledged":true}'),
      makeParams("lk-univ", "comp_1"),
    );
    expect(acknowledged.status).toBe(200);
    expect(publishOrOpenHostCheck).toHaveBeenLastCalledWith("admin_1", "comp_1", undefined, {
      feeDisclosureAcknowledged: true,
    });

    const notBoolean = await PUBLISH(
      postWithBody('{"feeDisclosureAcknowledged":"yes"}'),
      makeParams("lk-univ", "comp_1"),
    );
    expect(notBoolean.status).toBe(200);
    expect(publishOrOpenHostCheck).toHaveBeenLastCalledWith("admin_1", "comp_1", undefined, {
      feeDisclosureAcknowledged: false,
    });

    const notJson = await PUBLISH(postWithBody("not json"), makeParams("lk-univ", "comp_1"));
    expect(notJson.status).toBe(200);
    expect(publishOrOpenHostCheck).toHaveBeenLastCalledWith("admin_1", "comp_1", undefined, {
      feeDisclosureAcknowledged: false,
    });
  });

  const pressWithBody = async (body: Record<string, unknown>) => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    publishOrOpenHostCheck.mockResolvedValue({
      outcome: "published",
      competition: baseCompetition,
    });
    const response = await PUBLISH(
      new Request("http://localhost", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      makeParams("lk-univ", "comp_1"),
    );
    expect(response.status).toBe(200);
    return publishOrOpenHostCheck.mock.lastCall![3] as { seenLastEditedAt?: string | null };
  };

  it.each([
    ["a text", "2027-01-02T03:04:05.678Z", "2027-01-02T03:04:05.678Z"],
    ["null", null, null],
    ["a value that is no text", 42, null],
  ])("hands on the seen time of a body that holds %s", async (_label, sent, handedOn) => {
    const options = await pressWithBody({ seenLastEditedAt: sent });

    expect(options.seenLastEditedAt).toBe(handedOn);
    expect(warn).not.toHaveBeenCalled();
  });

  it("hands on no seen time for a body without the field, and writes a warning", async () => {
    const options = await pressWithBody({ feeDisclosureAcknowledged: false });

    expect(options.seenLastEditedAt).toBeUndefined();
    expect(warn.mock.calls).toEqual([
      ["competition.publish.seen_time_missing", { competitionId: "comp_1" }],
    ]);
  });

  it("answers a fee rule refusal of the press in Indonesian", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    publishOrOpenHostCheck.mockRejectedValue(
      new FeeRuleError("fee_rule_not_in_force", "No platform fee rule is in force"),
    );
    const response = await PUBLISH(makeRequest(), makeParams("lk-univ", "comp_1"));
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(response.status).toBe(422);
    expect(body.error.code).toBe("fee_rule_not_in_force");
    expect(body.error.message).toBe(
      "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
    );
  });

  it("normalizes institution slug to lowercase before guard lookup", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    publishOrOpenHostCheck.mockResolvedValue({
      outcome: "published",
      competition: baseCompetition,
    });
    await PUBLISH(makeRequest(), makeParams("  LK-Univ  ", "comp_1"));
    expect(assertCompetitionInInstitution).toHaveBeenCalledWith("lk-univ", "comp_1");
  });

  it("returns 202 with the host check when the press opens one", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    publishOrOpenHostCheck.mockResolvedValue({
      outcome: "host_check_opened",
      hostCheck: {
        id: "check_1",
        status: "pending_review",
        submittedAt: new Date("2026-11-25T08:00:00.000Z"),
      },
      consentCarried: true,
    });
    const response = await PUBLISH(makeRequest(), makeParams("lk-univ", "comp_1"));
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      hostCheck: {
        id: "check_1",
        status: "pending_review",
        submittedAt: "2026-11-25T08:00:00.000Z",
      },
      consentCarried: true,
    });
  });

  it("passes the shown fee rule and waves of the body to the press", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    publishOrOpenHostCheck.mockResolvedValue({
      outcome: "published",
      competition: baseCompetition,
    });
    const body = JSON.stringify({
      feeDisclosureAcknowledged: true,
      feeRuleId: "rule_1",
      shownWaves: [{ categoryId: "cat_1", wavePosition: 1, amount: 75000, endsOn: null }],
    });

    const response = await PUBLISH(
      new Request("http://localhost", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      }),
      makeParams("lk-univ", "comp_1"),
    );

    expect(response.status).toBe(200);
    expect(publishOrOpenHostCheck).toHaveBeenLastCalledWith("admin_1", "comp_1", undefined, {
      feeDisclosureAcknowledged: true,
      shownFeeTerms: {
        feeRuleId: "rule_1",
        waves: [{ categoryId: "cat_1", wavePosition: 1, amount: 75000, endsOn: null }],
        language: null,
      },
    });
  });

  it.each([
    ["en", "en"],
    ["EN", null],
  ])("passes the shown language %s of the body to the press as %s", async (sent, passed) => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    publishOrOpenHostCheck.mockResolvedValue({
      outcome: "published",
      competition: baseCompetition,
    });
    const body = JSON.stringify({
      feeDisclosureAcknowledged: true,
      feeRuleId: "rule_1",
      shownWaves: [],
      shownLanguage: sent,
    });

    const response = await PUBLISH(
      new Request("http://localhost", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      }),
      makeParams("lk-univ", "comp_1"),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ competition: baseCompetition });
    expect(publishOrOpenHostCheck).toHaveBeenLastCalledWith("admin_1", "comp_1", undefined, {
      feeDisclosureAcknowledged: true,
      shownFeeTerms: { feeRuleId: "rule_1", waves: [], language: passed },
    });
  });

  it("answers 400 competition_invalid_payload for a malformed shownWaves", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    const body = JSON.stringify({
      feeDisclosureAcknowledged: true,
      feeRuleId: "rule_1",
      shownWaves: [{ categoryId: "cat_1", wavePosition: "one", amount: 75000, endsOn: null }],
    });

    const response = await PUBLISH(
      new Request("http://localhost", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      }),
      makeParams("lk-univ", "comp_1"),
    );
    const answer = (await response.json()) as { error: { code: string } };

    expect({ status: response.status, code: answer.error.code }).toEqual({
      status: 400,
      code: "competition_invalid_payload",
    });
    expect(publishOrOpenHostCheck).not.toHaveBeenCalled();
  });

  it("returns 404 when competition does not belong to the institution slug", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockRejectedValue(
      new CompetitionError("competition_not_found", 404, "Competition not found"),
    );
    const response = await PUBLISH(makeRequest(), makeParams("other-univ", "comp_1"));
    expect(response.status).toBe(404);
    expect(publishOrOpenHostCheck).not.toHaveBeenCalled();
  });

  it("returns 422 with structured failures on incomplete draft", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    publishOrOpenHostCheck.mockRejectedValue(
      new CompetitionError(
        "competition_publish_validation_failed",
        422,
        "Cannot publish: 2 validation issue(s) — see details.failures",
        {
          fields: ["mode", "topics"],
          failures: [
            { field: "mode", code: "missing", message: "mode is required to publish" },
            {
              field: "topics",
              code: "missing",
              message: "at least one topic is required to publish",
            },
          ],
        },
      ),
    );
    const response = await PUBLISH(makeRequest(), makeParams("lk-univ", "comp_1"));
    const body = (await response.json()) as {
      error: { code: string; details?: { failures?: { field: string }[] } };
    };
    expect(response.status).toBe(422);
    expect(body.error.code).toBe("competition_publish_validation_failed");
    expect(body.error.details?.failures?.map((f) => f.field)).toEqual(["mode", "topics"]);
  });

  it("returns 422 when institution is not verified", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    publishOrOpenHostCheck.mockRejectedValue(
      new CompetitionError(
        "competition_institution_not_verified",
        422,
        "Institution must be verified by platform ops before publishing competitions",
      ),
    );
    const response = await PUBLISH(makeRequest(), makeParams("lk-univ", "comp_1"));
    expect(response.status).toBe(422);
  });

  it("returns 403 when an institution_member attempts to publish", async () => {
    requireAuthenticatedSession.mockResolvedValue(memberSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    publishOrOpenHostCheck.mockRejectedValue(
      new AccessError("forbidden", 403, "Institution owner/staff access required"),
    );
    const response = await PUBLISH(makeRequest(), makeParams("lk-univ", "comp_1"));
    expect(response.status).toBe(403);
  });

  it("returns 403 for non-member student", async () => {
    requireAuthenticatedSession.mockResolvedValue(studentSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    publishOrOpenHostCheck.mockRejectedValue(
      new AccessError("forbidden", 403, "Institution owner/staff access required"),
    );
    const response = await PUBLISH(makeRequest(), makeParams("lk-univ", "comp_1"));
    expect(response.status).toBe(403);
  });

  it("returns 401 when unauthenticated", async () => {
    requireAuthenticatedSession.mockRejectedValue(
      new AccessError("unauthenticated", 401, "Authentication required"),
    );
    const response = await PUBLISH(makeRequest(), makeParams("lk-univ", "comp_1"));
    expect(response.status).toBe(401);
    expect(assertCompetitionInInstitution).not.toHaveBeenCalled();
  });

  it("returns 409 and never reaches the press when the expected user is another account", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    // Everything the route needs to publish successfully is staged, so a request that gets past the
    // session guard WILL publish. That is what makes the assertion below able to fail.
    publishOrOpenHostCheck.mockResolvedValue({
      outcome: "published",
      competition: baseCompetition,
    });

    const response = await PUBLISH(
      makeRequestWithExpectedUser("someone_else"),
      makeParams("lk-univ", "comp_1"),
    );

    const body = (await response.json()) as { error: { code: string } };
    expect(response.status).toBe(409);
    expect(body.error.code).toBe("session_user_mismatch");

    // The status alone cannot tell this refusal from one raised after the press: a guard that runs
    // below publishOrOpenHostCheck still answers 409, with the draft already published or sent for a
    // host check. So the assertion that carries the rule is that the press never ran.
    expect(publishOrOpenHostCheck).not.toHaveBeenCalled();
  });
});

describe("POST .../unpublish", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns 200 on published → draft (cascade-cancel)", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    unpublishCompetition.mockResolvedValue({
      competition: { ...baseCompetition, status: "draft" },
      cancelledCount: 3,
    });
    const response = await UNPUBLISH(makeRequest(), makeParams("lk-univ", "comp_1"));
    expect(response.status).toBe(200);
    expect(unpublishCompetition).toHaveBeenCalledWith("admin_1", "comp_1");
  });

  it("returns 422 when the competition is not published", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    unpublishCompetition.mockRejectedValue(
      new CompetitionError(
        "competition_invalid_transition",
        422,
        "Cannot unpublish a competition in 'draft' status",
      ),
    );
    const response = await UNPUBLISH(makeRequest(), makeParams("lk-univ", "comp_1"));
    expect(response.status).toBe(422);
  });

  it("returns 403 when an institution_member attempts to unpublish", async () => {
    requireAuthenticatedSession.mockResolvedValue(memberSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    unpublishCompetition.mockRejectedValue(
      new AccessError("forbidden", 403, "Institution owner/staff access required"),
    );
    const response = await UNPUBLISH(makeRequest(), makeParams("lk-univ", "comp_1"));
    expect(response.status).toBe(403);
  });

  it("returns 200 when institution_staff unpublishes", async () => {
    requireAuthenticatedSession.mockResolvedValue(staffSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    unpublishCompetition.mockResolvedValue({
      competition: { ...baseCompetition, status: "draft" },
      cancelledCount: 0,
    });
    const response = await UNPUBLISH(makeRequest(), makeParams("lk-univ", "comp_1"));
    expect(response.status).toBe(200);
    expect(unpublishCompetition).toHaveBeenCalledWith("staff_1", "comp_1");
  });

  it("returns 409 and never reaches the unpublish when the expected user is another account", async () => {
    requireAuthenticatedSession.mockResolvedValue(adminSession);
    assertCompetitionInInstitution.mockResolvedValue(undefined);
    unpublishCompetition.mockResolvedValue({
      competition: { ...baseCompetition, status: "draft" },
      cancelledCount: 0,
    });

    const response = await UNPUBLISH(
      makeRequestWithExpectedUser("someone_else"),
      makeParams("lk-univ", "comp_1"),
    );

    const body = (await response.json()) as { error: { code: string } };
    expect(response.status).toBe(409);
    expect(body.error.code).toBe("session_user_mismatch");
    // A guard below this line would still answer 409, with the competition already back in draft.
    expect(unpublishCompetition).not.toHaveBeenCalled();
  });
});
