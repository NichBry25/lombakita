// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { CompetitionReportError } from "@/server/competitions/competition-report-core";

const { requireAuthenticatedSession, requireSessionRole, createCompetitionReport } = vi.hoisted(
  () => ({
    requireAuthenticatedSession: vi.fn(),
    requireSessionRole: vi.fn(),
    createCompetitionReport: vi.fn(),
  }),
);

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession, requireSessionRole }));
vi.mock("@/server/competitions/competition-report-service", () => ({ createCompetitionReport }));

import { POST } from "./route";

const candidateSession = { user: { id: "user-1", role: "candidate" }, expires: "x" };
const context = { params: Promise.resolve({ competitionId: "comp_1" }) };

const reportRequest = (headers: Record<string, string> = {}): Request =>
  new Request("http://localhost/api/v1/competitions/comp_1/reports", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ reason: "penipuan", note: "Uji." }),
  });

beforeEach(() => {
  requireAuthenticatedSession.mockResolvedValue(candidateSession);
  requireSessionRole.mockResolvedValue(candidateSession);
  createCompetitionReport.mockResolvedValue({ id: "rep_1" });
});
afterEach(() => vi.clearAllMocks());

describe("POST competition reports", () => {
  it("refuses a signed-out caller before the service", async () => {
    const signedOut = new AccessError("unauthenticated", 401, "Authentication required");
    requireAuthenticatedSession.mockRejectedValueOnce(signedOut);
    requireSessionRole.mockRejectedValueOnce(signedOut);

    const response = await POST(reportRequest(), context);

    expect(response.status).toBe(401);
    expect(createCompetitionReport).not.toHaveBeenCalled();
  });

  it("refuses a mismatched X-Expected-User-Id before the service", async () => {
    const response = await POST(reportRequest({ "X-Expected-User-Id": "user-2" }), context);

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("session_user_mismatch");
    expect(createCompetitionReport).not.toHaveBeenCalled();
  });

  it("answers 201 with the report id", async () => {
    const response = await POST(reportRequest({ "X-Expected-User-Id": "user-1" }), context);

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ report: { id: "rep_1" } });
    expect(createCompetitionReport).toHaveBeenCalledTimes(1);
    expect(createCompetitionReport).toHaveBeenCalledWith("user-1", "comp_1", {
      reason: "penipuan",
      note: "Uji.",
    });
  });

  it("answers a refusal with its own status and code", async () => {
    createCompetitionReport.mockRejectedValueOnce(
      new CompetitionReportError(
        "report_already_sent",
        409,
        "This account has already reported this competition",
      ),
    );

    const response = await POST(reportRequest(), context);

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("report_already_sent");
  });
});
