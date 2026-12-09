// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireSessionRole, suggestOpsPaymentSearches } = vi.hoisted(() => ({
  requireSessionRole: vi.fn(),
  suggestOpsPaymentSearches: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/finance/ops-payment-review", () => ({ suggestOpsPaymentSearches }));

import { GET } from "./route";

const opsSession = { user: { id: "ops1", role: "platform_ops" }, expires: "x" };
const SUGGESTION = { kind: "Peserta", label: "Sari", detail: "Olimpiade" };
const requestFor = (query: string) =>
  new Request(`https://lombakita.test/api/platform-ops/payments/search-suggestions?q=${query}`);

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  suggestOpsPaymentSearches.mockResolvedValue([SUGGESTION]);
});
afterEach(() => vi.clearAllMocks());

describe("GET held payment search suggestions", () => {
  it("answers platform_ops with the suggestions for the typed words", async () => {
    const response = await GET(requestFor("sari"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ suggestions: [SUGGESTION] });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(suggestOpsPaymentSearches).toHaveBeenCalledWith("sari");
  });

  it("returns 403 and reads nothing when the caller is not platform_ops", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));

    const response = await GET(requestFor("sari"));

    expect(response.status).toBe(403);
    expect(suggestOpsPaymentSearches).not.toHaveBeenCalled();
  });
});
