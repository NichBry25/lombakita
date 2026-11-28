// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { CompetitionFreezeError } from "@/server/competitions/competition-freeze-core";
import { CompetitionReportError } from "@/server/competitions/competition-report-core";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";

const { requireSessionRole, requireAuthenticatedSession, liftCompetitionFreeze } = vi.hoisted(
  () => ({
    requireSessionRole: vi.fn(),
    requireAuthenticatedSession: vi.fn(),
    liftCompetitionFreeze: vi.fn(),
  }),
);

vi.mock("@/server/auth/session", () => ({ requireSessionRole, requireAuthenticatedSession }));
vi.mock("@/server/competitions/competition-freeze-service", () => ({ liftCompetitionFreeze }));

import { POST } from "./route";

const opsSession = { user: { id: "ops-1", role: "platform_ops" }, expires: "x" };
const candidateSession = { user: { id: "cand-1", role: "candidate" }, expires: "x" };
const context = { params: Promise.resolve({ competitionId: "comp-1" }) };

const liftRequest = (): Request =>
  new Request("http://localhost/api/platform-ops/competitions/comp-1/unfreeze", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ note: "Tidak terbukti." }),
  });

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  requireAuthenticatedSession.mockResolvedValue(opsSession);
  liftCompetitionFreeze.mockResolvedValue({ competitionId: "comp-1", dateCheckRequired: false });
});
afterEach(() => vi.clearAllMocks());

describe("POST platform-ops unfreeze", () => {
  it("lifts for platform_ops", async () => {
    const response = await POST(liftRequest(), context);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ competitionId: "comp-1", dateCheckRequired: false });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(liftCompetitionFreeze).toHaveBeenCalledOnce();
    expect(liftCompetitionFreeze).toHaveBeenCalledWith("ops-1", "comp-1", {
      note: "Tidak terbukti.",
    });
  });

  it("a candidate gets 403 and nothing is lifted", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));
    requireAuthenticatedSession.mockResolvedValueOnce(candidateSession);

    const response = await POST(liftRequest(), context);

    expect(response.status).toBe(403);
    expect(liftCompetitionFreeze).not.toHaveBeenCalled();
  });

  it("a signed-out caller gets 401", async () => {
    const unauthenticated = new AccessError("unauthenticated", 401, "Authentication required");
    requireSessionRole.mockRejectedValueOnce(unauthenticated);
    requireAuthenticatedSession.mockRejectedValueOnce(unauthenticated);

    const response = await POST(liftRequest(), context);

    expect(response.status).toBe(401);
    expect(liftCompetitionFreeze).not.toHaveBeenCalled();
  });

  it("answers freeze_lift_workspace_suspended with 409", async () => {
    liftCompetitionFreeze.mockRejectedValueOnce(
      new CompetitionFreezeError(
        "freeze_lift_workspace_suspended",
        409,
        "The competition's workspace is suspended. Reinstate it first, or cancel the competition for fraud",
      ),
    );

    const response = await POST(liftRequest(), context);

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("freeze_lift_workspace_suspended");
  });

  it("answers report_decision_note_required with 400", async () => {
    liftCompetitionFreeze.mockRejectedValueOnce(
      new CompetitionReportError(
        "report_decision_note_required",
        400,
        "A decision on reports carries a note of 1 to 1000 characters",
      ),
    );

    const response = await POST(liftRequest(), context);

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe("report_decision_note_required");
  });

  it("answers operator_actor_conflicted with 403", async () => {
    liftCompetitionFreeze.mockRejectedValueOnce(
      new OperatorActorError("operator_actor_conflicted", 403, "conflicted"),
    );

    const response = await POST(liftRequest(), context);

    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.error.code).toBe("operator_actor_conflicted");
  });
});
