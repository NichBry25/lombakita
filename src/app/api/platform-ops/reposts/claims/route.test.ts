// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireSessionRole, listClaimQueue, listClaimQueueSection } = vi.hoisted(() => ({
  requireSessionRole: vi.fn(),
  listClaimQueue: vi.fn(),
  listClaimQueueSection: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/reposts/repost-claim-staff-service", () => ({
  isClaimQueueSection: (value: unknown) => value === "pending" || value === "disputed",
  listClaimQueue,
  listClaimQueueSection,
}));

import { GET } from "./route";

const opsSession = { user: { id: "ops1", role: "platform_ops" }, expires: "x" };
const requestFor = (query = "") =>
  new Request(`https://lombakita.test/api/platform-ops/reposts/claims${query}`);

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  listClaimQueue.mockResolvedValue([]);
  listClaimQueueSection.mockResolvedValue({ claims: [], total: 21 });
});
afterEach(() => vi.clearAllMocks());

describe("GET reposts claims", () => {
  it("returns one page of the asked status and its count, read as the caller", async () => {
    const response = await GET(requestFor("?section=pending&page=2"));

    expect(await response.json()).toEqual({ claims: [], total: 21 });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(listClaimQueueSection).toHaveBeenCalledWith("ops1", "pending", 2, undefined, 20);
  });

  it("reads the chosen number of rows, and the default for a number that is not one of the four choices", async () => {
    await GET(requestFor("?section=pending&page=1&baris=5"));
    await GET(requestFor("?section=pending&page=1&baris=100000"));

    expect(listClaimQueueSection.mock.calls).toEqual([
      ["ops1", "pending", 1, undefined, 5],
      ["ops1", "pending", 1, undefined, 20],
    ]);
  });

  it("refuses a caller who is not platform_ops before it reads", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));

    const response = await GET(requestFor("?section=pending"));

    expect(response.status).toBe(403);
    expect(listClaimQueueSection).not.toHaveBeenCalled();
  });
});
