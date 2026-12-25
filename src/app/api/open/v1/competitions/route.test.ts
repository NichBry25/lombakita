// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const { listPublicCompetitions } = vi.hoisted(() => ({ listPublicCompetitions: vi.fn() }));

vi.mock("@/server/competitions/competition-public-service", () => ({
  listPublicCompetitions,
  getPublicCompetitionDetail: vi.fn(),
}));

import { GET } from "@/app/api/open/v1/competitions/route";

const listedItem = {
  slug: "lomba-uji",
  title: "Lomba Uji",
  description: "Deskripsi lomba.",
  channel: "hosted",
  institutionSlug: "penyelenggara",
  institutionName: "Penyelenggara Uji",
  location: "online",
  registrationStartAt: new Date("2027-01-01T00:00:00Z"),
  registrationEndAt: new Date("2027-02-01T00:00:00Z"),
  eventStartAt: null,
  eventEndAt: null,
  resultAnnouncementAt: null,
  cancelledAt: null,
  hasPublishedResult: false,
  categoryCount: 1,
  mode: "individual",
  primaryTopic: "essay",
  repostLowestPriceToday: 0,
  repostEveryCabangStatesPrice: true,
  repostStatedPricesAllEqual: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  listPublicCompetitions.mockResolvedValue({
    data: [listedItem],
    meta: { total: 1, page: 1, limit: 20, totalPages: 1, searchEngine: "db" },
  });
});

describe("GET /api/open/v1/competitions", () => {
  it("an institutionSlug that is not a slug is refused before any read", async () => {
    const query = new URLSearchParams({ institutionSlug: 'x" OR status = "draft' });

    const response = await GET(new Request(`http://localhost/api/open/v1/competitions?${query}`));

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("institution_slug_invalid");
    expect(listPublicCompetitions).not.toHaveBeenCalled();
  });

  it("a session cookie changes nothing", async () => {
    const address = "http://localhost/api/open/v1/competitions";

    const withoutCookie = await GET(new Request(address));
    const withCookie = await GET(
      new Request(address, { headers: { cookie: "next-auth.session-token=abc" } }),
    );

    expect(await withCookie.json()).toEqual(await withoutCookie.json());
  });
});
