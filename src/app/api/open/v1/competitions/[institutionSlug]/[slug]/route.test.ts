// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

const { getPublicCompetitionDetail } = vi.hoisted(() => ({
  getPublicCompetitionDetail: vi.fn(),
}));

vi.mock("@/server/competitions/competition-public-service", () => ({
  listPublicCompetitions: vi.fn(),
  getPublicCompetitionDetail,
}));

import { GET } from "@/app/api/open/v1/competitions/[institutionSlug]/[slug]/route";

describe("GET /api/open/v1/competitions/[institutionSlug]/[slug]", () => {
  it("a missing competition answers 404", async () => {
    getPublicCompetitionDetail.mockResolvedValue(null);

    const response = await GET(
      new Request("http://localhost/api/open/v1/competitions/penyelenggara/tidak-ada"),
      { params: Promise.resolve({ institutionSlug: "penyelenggara", slug: "tidak-ada" }) },
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "competition_not_found", message: "Lomba tidak ditemukan." },
    });
  });
});
