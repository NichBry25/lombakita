// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { CompetitionReportError } from "@/server/competitions/competition-report-core";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";

const { requireAuthenticatedSession, requireSessionRole, closeCompetitionReports } = vi.hoisted(
  () => ({
    requireAuthenticatedSession: vi.fn(),
    requireSessionRole: vi.fn(),
    closeCompetitionReports: vi.fn(),
  }),
);

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession, requireSessionRole }));
vi.mock("@/server/competitions/competition-report-service", () => ({ closeCompetitionReports }));

import { POST } from "./route";

const opsSession = { user: { id: "ops1", role: "platform_ops" }, expires: "x" };
const candidateSession = { user: { id: "cand1", role: "candidate" }, expires: "x" };
const context = { params: Promise.resolve({ competitionId: "comp_1" }) };

const closeRequest = (): Request =>
  new Request("http://localhost/api/platform-ops/competitions/comp_1/reports/close", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reportIds: ["r1"], note: "Tidak ada pelanggaran." }),
  });

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  requireAuthenticatedSession.mockResolvedValue(opsSession);
  closeCompetitionReports.mockResolvedValue({ closedReportIds: ["r1"] });
});
afterEach(() => vi.clearAllMocks());

describe("POST platform-ops reports close", () => {
  it("closes for platform_ops", async () => {
    const response = await POST(closeRequest(), context);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ closedReportIds: ["r1"] });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(closeCompetitionReports).toHaveBeenCalledWith("ops1", "comp_1", {
      reportIds: ["r1"],
      note: "Tidak ada pelanggaran.",
    });
  });

  it("a candidate gets 403 and nothing is closed", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));
    requireAuthenticatedSession.mockResolvedValueOnce(candidateSession);

    const response = await POST(closeRequest(), context);

    expect(response.status).toBe(403);
    expect(closeCompetitionReports).not.toHaveBeenCalled();
  });

  it("a signed-out caller gets 401", async () => {
    const unauthenticated = new AccessError("unauthenticated", 401, "Authentication required");
    requireSessionRole.mockRejectedValueOnce(unauthenticated);
    requireAuthenticatedSession.mockRejectedValueOnce(unauthenticated);

    const response = await POST(closeRequest(), context);

    expect(response.status).toBe(401);
    expect(closeCompetitionReports).not.toHaveBeenCalled();
  });

  it("answers report_nothing_open with 409", async () => {
    closeCompetitionReports.mockRejectedValueOnce(
      new CompetitionReportError(
        "report_nothing_open",
        409,
        "None of the given reports of this competition is still open",
      ),
    );

    const response = await POST(closeRequest(), context);

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("report_nothing_open");
  });

  it("answers operator_actor_conflicted with 403", async () => {
    closeCompetitionReports.mockRejectedValueOnce(
      new OperatorActorError("operator_actor_conflicted", 403, "conflicted"),
    );

    const response = await POST(closeRequest(), context);

    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.error.code).toBe("operator_actor_conflicted");
  });
});
