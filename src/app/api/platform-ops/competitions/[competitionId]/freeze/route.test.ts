// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { CompetitionFreezeError } from "@/server/competitions/competition-freeze-core";
import { CompetitionReportError } from "@/server/competitions/competition-report-core";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";

const { requireSessionRole, requireAuthenticatedSession, freezeCompetition } = vi.hoisted(() => ({
  requireSessionRole: vi.fn(),
  requireAuthenticatedSession: vi.fn(),
  freezeCompetition: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireSessionRole, requireAuthenticatedSession }));
vi.mock("@/server/competitions/competition-freeze-service", () => ({ freezeCompetition }));

import { POST } from "./route";

const NOTE = "Diminta transfer di luar rekening yang tertulis.";
const opsSession = { user: { id: "ops-1", role: "platform_ops" }, expires: "x" };
const candidateSession = { user: { id: "cand-1", role: "candidate" }, expires: "x" };
const context = { params: Promise.resolve({ competitionId: "comp-1" }) };

const freezeRequest = (): Request =>
  new Request("http://localhost/api/platform-ops/competitions/comp-1/freeze", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reportIds: ["r1"], guidelineItem: "tanpa-kata-sandi", note: NOTE }),
  });

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  requireAuthenticatedSession.mockResolvedValue(opsSession);
  freezeCompetition.mockResolvedValue({
    competitionId: "comp-1",
    frozenAt: new Date("2027-01-05T03:00:00.000Z"),
    actionedReportIds: ["r1"],
  });
});
afterEach(() => vi.clearAllMocks());

describe("POST platform-ops freeze", () => {
  it("freezes for platform_ops", async () => {
    const response = await POST(freezeRequest(), context);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      competitionId: "comp-1",
      frozenAt: "2027-01-05T03:00:00.000Z",
      actionedReportIds: ["r1"],
    });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(freezeCompetition).toHaveBeenCalledOnce();
    expect(freezeCompetition).toHaveBeenCalledWith("ops-1", "comp-1", {
      reportIds: ["r1"],
      guidelineItem: "tanpa-kata-sandi",
      note: NOTE,
    });
  });

  it("a candidate gets 403 and nothing is frozen", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));
    requireAuthenticatedSession.mockResolvedValueOnce(candidateSession);

    const response = await POST(freezeRequest(), context);

    expect(response.status).toBe(403);
    expect(freezeCompetition).not.toHaveBeenCalled();
  });

  it("a signed-out caller gets 401", async () => {
    const unauthenticated = new AccessError("unauthenticated", 401, "Authentication required");
    requireSessionRole.mockRejectedValueOnce(unauthenticated);
    requireAuthenticatedSession.mockRejectedValueOnce(unauthenticated);

    const response = await POST(freezeRequest(), context);

    expect(response.status).toBe(401);
    expect(freezeCompetition).not.toHaveBeenCalled();
  });

  it("answers competition_already_frozen with 409", async () => {
    freezeCompetition.mockRejectedValueOnce(
      new CompetitionFreezeError(
        "competition_already_frozen",
        409,
        "This competition is already frozen",
      ),
    );

    const response = await POST(freezeRequest(), context);

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("competition_already_frozen");
  });

  it("answers report_nothing_open with 409", async () => {
    freezeCompetition.mockRejectedValueOnce(
      new CompetitionReportError(
        "report_nothing_open",
        409,
        "None of the given reports of this competition is still open",
      ),
    );

    const response = await POST(freezeRequest(), context);

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("report_nothing_open");
  });

  it("answers operator_actor_conflicted with 403", async () => {
    freezeCompetition.mockRejectedValueOnce(
      new OperatorActorError("operator_actor_conflicted", 403, "conflicted"),
    );

    const response = await POST(freezeRequest(), context);

    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.error.code).toBe("operator_actor_conflicted");
  });
});
