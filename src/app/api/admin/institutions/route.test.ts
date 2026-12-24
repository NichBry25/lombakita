// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireSessionRole, listInstitutionsForPlatformOps } = vi.hoisted(() => ({
  requireSessionRole: vi.fn(),
  listInstitutionsForPlatformOps: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/institution-verification/verification-service", () => ({
  INSTITUTION_LIST_PAGE_SIZE: 20,
  listInstitutionsForPlatformOps,
}));

import { GET } from "./route";

const opsSession = { user: { id: "ops1", role: "platform_ops" }, expires: "x" };
const requestFor = (query = "") =>
  new Request(`https://lombakita.test/api/admin/institutions${query}`);

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  listInstitutionsForPlatformOps.mockResolvedValue({ institutions: [], total: 0, page: 1 });
});
afterEach(() => vi.clearAllMocks());

describe("GET admin institutions", () => {
  it("reads the chosen number of rows, and 20 for a number that is not one of the four choices", async () => {
    await GET(requestFor("?page=2&baris=5"));
    await GET(requestFor("?page=1&baris=100000"));

    expect(
      listInstitutionsForPlatformOps.mock.calls.map((call) => [call[0].page, call[0].pageSize]),
    ).toEqual([
      [2, 5],
      [1, 20],
    ]);
  });

  it("reads page 1 for a page number of twenty digits", async () => {
    await GET(requestFor("?page=12345678901234567890"));

    expect(listInstitutionsForPlatformOps.mock.calls[0]?.[0].page).toBe(1);
  });

  it("refuses a caller who is not platform_ops before it reads", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));

    const response = await GET(requestFor());

    expect(response.status).toBe(403);
    expect(listInstitutionsForPlatformOps).not.toHaveBeenCalled();
  });
});
