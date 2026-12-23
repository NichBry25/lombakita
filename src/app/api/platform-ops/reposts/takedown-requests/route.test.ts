// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireSessionRole, listTakedownQueue, listTakedownQueueSection } = vi.hoisted(() => ({
  requireSessionRole: vi.fn(),
  listTakedownQueue: vi.fn(),
  listTakedownQueueSection: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/reposts/repost-moderation-service", () => ({
  isTakedownQueueSection: (value: unknown) => value === "requests" || value === "takenDown",
  listTakedownQueue,
  listTakedownQueueSection,
}));

import { GET } from "./route";

const opsSession = { user: { id: "ops1", role: "platform_ops" }, expires: "x" };
const requestFor = (query = "") =>
  new Request(`https://lombakita.test/api/platform-ops/reposts/takedown-requests${query}`);

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  listTakedownQueue.mockResolvedValue({ requests: [], takenDown: [] });
  listTakedownQueueSection.mockResolvedValue({ queue: { requests: [], takenDown: [] }, total: 21 });
});
afterEach(() => vi.clearAllMocks());

describe("GET reposts takedown-requests", () => {
  it("returns one page of the asked list and its count, read as the caller", async () => {
    const response = await GET(requestFor("?section=requests&page=2"));

    expect(await response.json()).toEqual({ queue: { requests: [], takenDown: [] }, total: 21 });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(listTakedownQueueSection).toHaveBeenCalledWith("ops1", "requests", 2, undefined, 20);
  });

  it("reads the chosen number of rows, and the default for a number that is not one of the four choices", async () => {
    await GET(requestFor("?section=takenDown&page=1&baris=50"));
    await GET(requestFor("?section=takenDown&page=1&baris=100000"));

    expect(listTakedownQueueSection.mock.calls).toEqual([
      ["ops1", "takenDown", 1, undefined, 50],
      ["ops1", "takenDown", 1, undefined, 20],
    ]);
  });

  it("refuses a caller who is not platform_ops before it reads", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));

    const response = await GET(requestFor("?section=requests"));

    expect(response.status).toBe(403);
    expect(listTakedownQueueSection).not.toHaveBeenCalled();
  });
});
