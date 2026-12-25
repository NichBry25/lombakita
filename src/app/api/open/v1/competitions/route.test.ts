// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const { listPublicCompetitions } = vi.hoisted(() => ({ listPublicCompetitions: vi.fn() }));

// Every function src/server/auth/session.ts exports that reads a session.
const sessionReaders = vi.hoisted(() => ({
  getCurrentSession: vi.fn(),
  requireAuthenticatedSession: vi.fn(),
  requireSessionRole: vi.fn(),
}));

vi.mock("@/server/competitions/competition-public-service", () => ({
  listPublicCompetitions,
  getPublicCompetitionDetail: vi.fn(),
}));

vi.mock("@/server/auth/session", () => sessionReaders);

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

  it("a search text over 100 characters is refused before any read", async () => {
    const searchFor = (letters: number) =>
      GET(new Request(`http://localhost/api/open/v1/competitions?q=${"a".repeat(letters)}`));

    const refused = await searchFor(101);

    expect(listPublicCompetitions).not.toHaveBeenCalled();
    expect(refused.status).toBe(400);
    const body = (await refused.json()) as { error: { code: string } };
    expect(body.error.code).toBe("search_text_too_long");

    const accepted = await searchFor(100);

    expect(accepted.status).toBe(200);
  });

  it("the search reads no session", async () => {
    const request = new Request("http://localhost/api/open/v1/competitions", {
      headers: { cookie: "next-auth.session-token=abc" },
    });

    const response = await GET(request);

    expect(response.status).toBe(200);
    for (const reader of Object.values(sessionReaders)) expect(reader).not.toHaveBeenCalled();
  });
});
