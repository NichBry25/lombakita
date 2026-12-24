// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireSessionRole, listHostChecksPage } = vi.hoisted(() => ({
  requireSessionRole: vi.fn(),
  listHostChecksPage: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/host-trust/host-check-decision-service", () => ({ listHostChecksPage }));

import { GET } from "./route";

const opsSession = { user: { id: "ops1", role: "platform_ops" }, expires: "x" };
const requestFor = (query = "") =>
  new Request(`https://lombakita.test/api/platform-ops/host-checks${query}`);

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  listHostChecksPage.mockResolvedValue({ hostChecks: [{ id: "check_1" }], total: 21 });
});
afterEach(() => vi.clearAllMocks());

describe("GET host-checks", () => {
  it("returns the asked page of the queue and the count for platform_ops", async () => {
    const response = await GET(requestFor("?page=2"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ hostChecks: [{ id: "check_1" }], total: 21 });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(listHostChecksPage).toHaveBeenCalledWith(2, undefined, 20);
  });

  it("reads page 1 when no page or no number is asked", async () => {
    await GET(requestFor());
    await GET(requestFor("?page=lain"));

    expect(listHostChecksPage.mock.calls).toEqual([
      [1, undefined, 20],
      [1, undefined, 20],
    ]);
  });

  it("reads page 1 for a page number of twenty digits", async () => {
    await GET(requestFor("?page=12345678901234567890"));

    expect(listHostChecksPage).toHaveBeenCalledWith(1, undefined, 20);
  });

  it("reads the chosen number of rows, and the default for a number that is not one of the four choices", async () => {
    await GET(requestFor("?page=1&baris=5"));
    await GET(requestFor("?page=1&baris=100000"));

    expect(listHostChecksPage.mock.calls).toEqual([
      [1, undefined, 5],
      [1, undefined, 20],
    ]);
  });

  it("returns 403 and reads nothing when the caller is not platform_ops", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));

    const response = await GET(requestFor());

    expect(response.status).toBe(403);
    expect(listHostChecksPage).not.toHaveBeenCalled();
  });
});
