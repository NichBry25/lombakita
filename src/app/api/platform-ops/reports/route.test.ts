// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireAuthenticatedSession, requireSessionRole, listReportQueue, listReportQueueSection } =
  vi.hoisted(() => ({
    requireAuthenticatedSession: vi.fn(),
    requireSessionRole: vi.fn(),
    listReportQueue: vi.fn(),
    listReportQueueSection: vi.fn(),
  }));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession, requireSessionRole }));
vi.mock("@/server/competitions/competition-report-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/competitions/competition-report-service")>();
  return {
    isReportQueueSection: actual.isReportQueueSection,
    listReportQueue,
    listReportQueueSection,
  };
});

import { GET } from "./route";

const opsSession = { user: { id: "ops1", role: "platform_ops" }, expires: "x" };
const candidateSession = { user: { id: "cand1", role: "candidate" }, expires: "x" };
const QUEUE = { groups: [{ competitionId: "comp_1" }], frozen: [] };
const requestFor = (query = "") =>
  new Request(`https://lombakita.test/api/platform-ops/reports${query}`);

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  requireAuthenticatedSession.mockResolvedValue(opsSession);
  listReportQueue.mockResolvedValue(QUEUE);
  listReportQueueSection.mockResolvedValue({ reportQueue: QUEUE, total: 21 });
});
afterEach(() => vi.clearAllMocks());

describe("GET platform-ops reports", () => {
  it("returns one page of the asked list and its count, read as the caller", async () => {
    const response = await GET(requestFor("?section=frozen&page=3"));

    expect(await response.json()).toEqual({ reportQueue: QUEUE, total: 21 });
    expect(listReportQueueSection).toHaveBeenCalledWith(
      "ops1",
      "frozen",
      3,
      undefined,
      undefined,
      20,
      undefined,
    );
    expect(listReportQueue).not.toHaveBeenCalled();
  });

  it("narrows the list to the institution named in the address, and to none without a name", async () => {
    await GET(requestFor("?section=frozen&page=1&institution=komunitas-pena"));
    await GET(requestFor("?section=frozen&page=1"));
    await GET(requestFor("?section=frozen&page=1&institution="));

    expect(listReportQueueSection.mock.calls.map((call) => call[6])).toEqual([
      "komunitas-pena",
      undefined,
      undefined,
    ]);
  });

  it("reads the chosen number of rows, and the default for a number that is not one of the four choices", async () => {
    await GET(requestFor("?section=groups&page=1&baris=50"));
    await GET(requestFor("?section=groups&page=1&baris=100000"));

    expect(listReportQueueSection.mock.calls).toEqual([
      ["ops1", "groups", 1, undefined, undefined, 50, undefined],
      ["ops1", "groups", 1, undefined, undefined, 20, undefined],
    ]);
  });

  it("returns the queue for platform_ops", async () => {
    const response = await GET(requestFor());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ reportQueue: QUEUE });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(listReportQueue).toHaveBeenCalledWith("ops1");
  });

  it("a candidate gets 403 and the queue is not read", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));
    requireAuthenticatedSession.mockResolvedValueOnce(candidateSession);

    const response = await GET(requestFor());

    expect(response.status).toBe(403);
    expect(listReportQueue).not.toHaveBeenCalled();
  });

  it("a signed-out caller gets 401", async () => {
    const unauthenticated = new AccessError("unauthenticated", 401, "Authentication required");
    requireSessionRole.mockRejectedValueOnce(unauthenticated);
    requireAuthenticatedSession.mockRejectedValueOnce(unauthenticated);

    const response = await GET(requestFor());

    expect(response.status).toBe(401);
    expect(listReportQueue).not.toHaveBeenCalled();
  });
});
