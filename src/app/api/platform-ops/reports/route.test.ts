// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireAuthenticatedSession, requireSessionRole, listReportQueue } = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  requireSessionRole: vi.fn(),
  listReportQueue: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession, requireSessionRole }));
vi.mock("@/server/competitions/competition-report-service", () => ({ listReportQueue }));

import { GET } from "./route";

const opsSession = { user: { id: "ops1", role: "platform_ops" }, expires: "x" };
const candidateSession = { user: { id: "cand1", role: "candidate" }, expires: "x" };
const QUEUE = { groups: [{ competitionId: "comp_1" }], frozen: [] };

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  requireAuthenticatedSession.mockResolvedValue(opsSession);
  listReportQueue.mockResolvedValue(QUEUE);
});
afterEach(() => vi.clearAllMocks());

describe("GET platform-ops reports", () => {
  it("returns the queue for platform_ops", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ reportQueue: QUEUE });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(listReportQueue).toHaveBeenCalledWith("ops1");
  });

  it("a candidate gets 403 and the queue is not read", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));
    requireAuthenticatedSession.mockResolvedValueOnce(candidateSession);

    const response = await GET();

    expect(response.status).toBe(403);
    expect(listReportQueue).not.toHaveBeenCalled();
  });

  it("a signed-out caller gets 401", async () => {
    const unauthenticated = new AccessError("unauthenticated", 401, "Authentication required");
    requireSessionRole.mockRejectedValueOnce(unauthenticated);
    requireAuthenticatedSession.mockRejectedValueOnce(unauthenticated);

    const response = await GET();

    expect(response.status).toBe(401);
    expect(listReportQueue).not.toHaveBeenCalled();
  });
});
