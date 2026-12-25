// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const { getPublicCompetitionDetail } = vi.hoisted(() => ({
  getPublicCompetitionDetail: vi.fn(),
}));

// Every function src/server/auth/session.ts exports that reads a session.
const sessionReaders = vi.hoisted(() => ({
  getCurrentSession: vi.fn(),
  requireAuthenticatedSession: vi.fn(),
  requireSessionRole: vi.fn(),
}));

vi.mock("@/server/competitions/competition-public-service", () => ({
  listPublicCompetitions: vi.fn(),
  getPublicCompetitionDetail,
}));

vi.mock("@/server/auth/session", () => sessionReaders);

import { GET } from "@/app/api/open/v1/competitions/[institutionSlug]/[slug]/route";

const hostedDetail = {
  slug: "lomba-uji",
  title: "Lomba Uji",
  description: "Deskripsi lomba.",
  channel: "hosted",
  location: "online",
  cabang: [],
  cabangFeeFacts: null,
  rounds: [],
  organizer: { slug: "penyelenggara", name: "Penyelenggara Uji", socialLinks: [] },
};

const readCompetition = (institutionSlug: string, slug: string, headers?: HeadersInit) => {
  const address = "http://localhost/api/open/v1/competitions/penyelenggara/lomba-uji";
  return GET(new Request(address, { headers }), {
    params: Promise.resolve({ institutionSlug, slug }),
  });
};

const NOT_FOUND = {
  error: { code: "competition_not_found", message: "Lomba tidak ditemukan." },
};

beforeEach(() => {
  vi.clearAllMocks();
  getPublicCompetitionDetail.mockResolvedValue(null);
});

describe("GET /api/open/v1/competitions/[institutionSlug]/[slug]", () => {
  it("a missing competition answers 404", async () => {
    const response = await readCompetition("penyelenggara", "tidak-ada");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual(NOT_FOUND);
  });

  it("a slug with a control character answers 404 before any read", async () => {
    const withNulSlug = await readCompetition("penyelenggara", "lomba\u0000");
    const withNulInstitution = await readCompetition("penyelenggara\u0000", "lomba");

    for (const response of [withNulSlug, withNulInstitution]) {
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual(NOT_FOUND);
    }
    expect(getPublicCompetitionDetail).not.toHaveBeenCalled();
  });

  it("the single read reads no session", async () => {
    getPublicCompetitionDetail.mockResolvedValue(hostedDetail);

    const response = await readCompetition("penyelenggara", "lomba-uji", {
      cookie: "next-auth.session-token=abc",
    });

    expect(response.status).toBe(200);
    for (const reader of Object.values(sessionReaders)) expect(reader).not.toHaveBeenCalled();
  });
});
