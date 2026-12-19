// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireSessionRole, suggestUsersByPrefix } = vi.hoisted(() => ({
  requireSessionRole: vi.fn(),
  suggestUsersByPrefix: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/moderation/lookup-service", () => ({ suggestUsersByPrefix }));

import { GET } from "./route";

const opsSession = { user: { id: "ops1", role: "platform_ops" }, expires: "x" };
const SUGGESTION = { email: "budi@example.test", name: "Budi", username: "budi_s" };
const requestFor = (query: string) =>
  new Request(`https://lombakita.test/api/platform-ops/users/suggestions?q=${query}`);

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  suggestUsersByPrefix.mockResolvedValue([SUGGESTION]);
});
afterEach(() => vi.clearAllMocks());

describe("GET user search suggestions", () => {
  it("answers platform staff with the suggestions", async () => {
    const response = await GET(requestFor("bud"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ suggestions: [SUGGESTION] });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(suggestUsersByPrefix).toHaveBeenCalledWith("bud");
  });

  it("refuses every other role before reading", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));

    const response = await GET(requestFor("bud"));

    expect(response.status).toBe(403);
    expect(suggestUsersByPrefix).not.toHaveBeenCalled();
  });
});
