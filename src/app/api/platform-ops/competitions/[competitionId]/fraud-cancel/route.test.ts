// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { CompetitionFreezeError } from "@/server/competitions/competition-freeze-core";
import { CompetitionReportError } from "@/server/competitions/competition-report-core";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";

const { requireSessionRole, requireAuthenticatedSession, cancelCompetitionForFraud } = vi.hoisted(
  () => ({
    requireSessionRole: vi.fn(),
    requireAuthenticatedSession: vi.fn(),
    cancelCompetitionForFraud: vi.fn(),
  }),
);

vi.mock("@/server/auth/session", () => ({ requireSessionRole, requireAuthenticatedSession }));
vi.mock("@/server/competitions/competition-freeze-service", () => ({
  cancelCompetitionForFraud,
}));

import { POST } from "./route";

const NOTE = "Penipuan terbukti: rekening penampung bukan milik penyelenggara.";
const opsSession = { user: { id: "ops-1", role: "platform_ops" }, expires: "x" };
const candidateSession = { user: { id: "cand-1", role: "candidate" }, expires: "x" };
const context = { params: Promise.resolve({ competitionId: "comp-1" }) };

const fraudCancelRequest = (): Request =>
  new Request("http://localhost/api/platform-ops/competitions/comp-1/fraud-cancel", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reportIds: ["r1"], guidelineItem: "tanpa-kata-sandi", note: NOTE }),
  });

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  requireAuthenticatedSession.mockResolvedValue(opsSession);
  cancelCompetitionForFraud.mockResolvedValue({
    competitionId: "comp-1",
    cancelledAt: new Date("2027-01-18T03:00:00.000Z"),
    frozenCompetitionIds: ["comp-2"],
  });
});
afterEach(() => vi.clearAllMocks());

describe("POST platform-ops fraud-cancel", () => {
  it("cancels for fraud for platform_ops", async () => {
    const response = await POST(fraudCancelRequest(), context);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      competitionId: "comp-1",
      cancelledAt: "2027-01-18T03:00:00.000Z",
      frozenCompetitionIds: ["comp-2"],
    });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(cancelCompetitionForFraud).toHaveBeenCalledOnce();
    expect(cancelCompetitionForFraud).toHaveBeenCalledWith("ops-1", "comp-1", {
      reportIds: ["r1"],
      guidelineItem: "tanpa-kata-sandi",
      note: NOTE,
    });
  });

  it("a candidate gets 403 and nothing is cancelled", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));
    requireAuthenticatedSession.mockResolvedValueOnce(candidateSession);

    const response = await POST(fraudCancelRequest(), context);

    expect(cancelCompetitionForFraud).not.toHaveBeenCalled();
    expect(response.status).toBe(403);
  });

  it("a signed-out caller gets 401", async () => {
    const unauthenticated = new AccessError("unauthenticated", 401, "Authentication required");
    requireSessionRole.mockRejectedValueOnce(unauthenticated);
    requireAuthenticatedSession.mockRejectedValueOnce(unauthenticated);

    const response = await POST(fraudCancelRequest(), context);

    expect(cancelCompetitionForFraud).not.toHaveBeenCalled();
    expect(response.status).toBe(401);
  });

  it("answers competition_not_frozen with 409", async () => {
    cancelCompetitionForFraud.mockRejectedValueOnce(
      new CompetitionFreezeError("competition_not_frozen", 409, "This competition is not frozen"),
    );

    const response = await POST(fraudCancelRequest(), context);

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("competition_not_frozen");
  });

  it("answers fraud_cancel_retry with 409", async () => {
    cancelCompetitionForFraud.mockRejectedValueOnce(
      new CompetitionFreezeError(
        "fraud_cancel_retry",
        409,
        "The workspace's competitions changed while the cancellation took its locks. Try again",
      ),
    );

    const response = await POST(fraudCancelRequest(), context);

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("fraud_cancel_retry");
  });

  it("answers competition_already_cancelled with 409", async () => {
    cancelCompetitionForFraud.mockRejectedValueOnce(
      new CompetitionFreezeError(
        "competition_already_cancelled",
        409,
        "This competition is no longer a frozen published competition",
      ),
    );

    const response = await POST(fraudCancelRequest(), context);

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("competition_already_cancelled");
  });

  it("answers report_decision_note_required with 400", async () => {
    cancelCompetitionForFraud.mockRejectedValueOnce(
      new CompetitionReportError(
        "report_decision_note_required",
        400,
        "A decision on reports carries a note of 1 to 1000 characters",
      ),
    );

    const response = await POST(fraudCancelRequest(), context);

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe("report_decision_note_required");
  });

  it("answers operator_actor_conflicted with 403", async () => {
    cancelCompetitionForFraud.mockRejectedValueOnce(
      new OperatorActorError("operator_actor_conflicted", 403, "conflicted"),
    );

    const response = await POST(fraudCancelRequest(), context);

    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.error.code).toBe("operator_actor_conflicted");
  });
});
