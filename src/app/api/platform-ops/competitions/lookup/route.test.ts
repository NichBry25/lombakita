// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";

const { requireSessionRole, lookupCompetitionBySlugs } = vi.hoisted(() => ({
  requireSessionRole: vi.fn(),
  lookupCompetitionBySlugs: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/moderation/lookup-service", () => ({ lookupCompetitionBySlugs }));

import { GET } from "./route";

const opsSession = { user: { id: "ops1", role: "platform_ops" }, expires: "x" };
const req = (qs: string) =>
  new Request(`http://localhost/api/platform-ops/competitions/lookup${qs}`);

const FOUND = {
  id: "comp_1",
  title: "Seed Design Sprint",
  slug: "seed-closing",
  institutionSlug: "seed-academy",
  institutionName: "Seed Academy",
};

beforeEach(() => {
  requireSessionRole.mockResolvedValue(opsSession);
  lookupCompetitionBySlugs.mockResolvedValue(FOUND);
});
afterEach(() => vi.clearAllMocks());

describe("GET /api/platform-ops/competitions/lookup", () => {
  it("returns the competition on a hit with trimmed slugs", async () => {
    const res = await GET(req("?institution=%20seed-academy%20&competition=seed-closing"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(lookupCompetitionBySlugs).toHaveBeenCalledExactlyOnceWith(
      "seed-academy",
      "seed-closing",
    );
    expect(body.competition).toEqual(FOUND);
  });

  it("answers 400 competition_slugs_required when a slug is missing or blank", async () => {
    const queries = [
      "?competition=seed-closing",
      "?institution=seed-academy",
      "?institution=%20%20&competition=seed-closing",
    ];

    for (const qs of queries) {
      const res = await GET(req(qs));
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.error.code).toBe("competition_slugs_required");
    }
    expect(lookupCompetitionBySlugs).not.toHaveBeenCalled();
  });

  it("answers 404 competition_not_found when nothing matches", async () => {
    lookupCompetitionBySlugs.mockResolvedValueOnce(null);

    const res = await GET(req("?institution=seed-academy&competition=nope"));
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error.code).toBe("competition_not_found");
  });

  it("answers 403 for a caller who is not platform_ops and reads nothing", async () => {
    requireSessionRole.mockRejectedValueOnce(new AccessError("forbidden", 403, "no"));

    const res = await GET(req("?institution=seed-academy&competition=seed-closing"));

    expect(res.status).toBe(403);
    expect(lookupCompetitionBySlugs).not.toHaveBeenCalled();
  });

  it("checks the role before it reads", async () => {
    await GET(req("?institution=seed-academy&competition=seed-closing"));

    const roleOrder = requireSessionRole.mock.invocationCallOrder[0]!;
    const readOrder = lookupCompetitionBySlugs.mock.invocationCallOrder[0]!;
    expect(roleOrder).toBeLessThan(readOrder);
  });
});
