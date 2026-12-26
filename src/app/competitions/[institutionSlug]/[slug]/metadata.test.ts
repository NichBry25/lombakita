// @vitest-environment node
//
// A shared competition link has to look like that competition.
//
// Before this page declared any metadata it inherited the root layout's, so every competition ever
// pasted into WhatsApp — the channel this audience shares in, and one that reads Open Graph rather
// than the page — previewed as the site name and the site's own description. Every competition
// looked identical, to a person and to a crawler.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";

const getPublicCompetitionDetail = vi.fn();

vi.mock("@/server/competitions/competition-public-service", () => ({
  getPublicCompetitionDetail: (institutionSlug: string, slug: string) =>
    getPublicCompetitionDetail(institutionSlug, slug),
  listPublicCompetitions: vi.fn(),
}));

const isTakenDownRepostAt = vi.fn();
const getPublicRepostTeaser = vi.fn();

vi.mock("@/server/reposts/repost-public-read", () => ({
  isTakenDownRepostAt: (institutionSlug: string, slug: string) =>
    isTakenDownRepostAt(institutionSlug, slug),
  getPublicRepostTeaser: (competitionId: string) => getPublicRepostTeaser(competitionId),
  findRedirectTarget: vi.fn(),
}));

const loadPublicWinnerLines = vi.fn();

vi.mock("@/server/competitions/public-winners-read", () => ({
  loadPublicWinnerLines: (competitionId: string) => loadPublicWinnerLines(competitionId),
}));

import { generateMetadata } from "./page";

const params = (institutionSlug: string, slug: string) =>
  Promise.resolve({ institutionSlug, slug });

const competition = (overrides: Record<string, unknown> = {}) => ({
  title: "Hackathon Nusantara",
  description: "Lomba membangun produk digital selama 48 jam.",
  organizer: { name: "Seed Academy", logoUrl: "https://cdn.example.test/logo.png" },
  images: [],
  underReview: false,
  registrationPaused: false,
  ...overrides,
});

beforeEach(() => {
  getPublicCompetitionDetail.mockReset();
  getPublicCompetitionDetail.mockResolvedValue(competition());
  isTakenDownRepostAt.mockReset();
  isTakenDownRepostAt.mockResolvedValue(false);
  getPublicRepostTeaser.mockReset();
  getPublicRepostTeaser.mockResolvedValue({ organizerLine: "Himpunan Uji", firstPosterId: null });
  loadPublicWinnerLines.mockReset();
  loadPublicWinnerLines.mockResolvedValue({});
});

describe("competition detail metadata", () => {
  it("titles the page after the competition and its organizer", async () => {
    const metadata = await generateMetadata({ params: params("seed-academy", "seed-open") });

    expect(metadata.title).toBe("Hackathon Nusantara · Seed Academy · Lombakita");
  });

  it("describes the competition rather than the site", async () => {
    const metadata = await generateMetadata({ params: params("seed-academy", "seed-open") });

    expect(metadata.description).toBe("Lomba membangun produk digital selama 48 jam.");
  });

  it("carries Open Graph tags naming this competition, which is what a link preview reads", async () => {
    const { openGraph } = await generateMetadata({ params: params("seed-academy", "seed-open") });

    expect(openGraph?.title).toBe("Hackathon Nusantara · Seed Academy · Lombakita");
    expect(openGraph?.description).toBe("Lomba membangun produk digital selama 48 jam.");
    expect(openGraph?.url).toBe("/competitions/seed-academy/seed-open");
    expect((openGraph as { images?: Array<{ url: string }> })?.images).toEqual([
      { url: "https://cdn.example.test/logo.png" },
    ]);
  });

  it("invites indexing only for a competition that resolved", async () => {
    const metadata = await generateMetadata({ params: params("seed-academy", "seed-open") });

    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(metadata.alternates?.canonical).toBe("/competitions/seed-academy/seed-open");
  });

  it("withholds indexing while the competition is under review", async () => {
    getPublicCompetitionDetail.mockResolvedValue(competition({ underReview: true }));

    const metadata = await generateMetadata({ params: params("seed-academy", "seed-open") });

    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.title).toBe("Hackathon Nusantara · Seed Academy · Lombakita");
    expect(metadata.alternates?.canonical).toBe("/competitions/seed-academy/seed-open");
  });

  it("withholds indexing while the competition waits for the date check", async () => {
    getPublicCompetitionDetail.mockResolvedValue(competition({ registrationPaused: true }));

    const metadata = await generateMetadata({ params: params("seed-academy", "seed-open") });

    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("withholds a competition that is unpublished, archived or withheld", async () => {
    // The page answers 404 for exactly these, so `getPublicCompetitionDetail` returning null is
    // how an unpublished competition reaches this function. It must not opt into indexing, and it
    // then inherits the root layout's `noindex`.
    getPublicCompetitionDetail.mockResolvedValue(null);

    const metadata = await generateMetadata({ params: params("seed-academy", "draft-only") });

    expect(metadata.robots).toBeUndefined();
    expect(metadata.title).toBe("Halaman tidak ditemukan · Lombakita");
    expect(metadata.openGraph).toBeUndefined();
  });

  it("truncates an organizer's long prose instead of handing a scraper a wall of text", async () => {
    getPublicCompetitionDetail.mockResolvedValue(competition({ description: "a".repeat(400) }));

    const { description } = await generateMetadata({ params: params("seed-academy", "long") });

    expect(description?.length).toBeLessThanOrEqual(201);
    expect(description?.endsWith("…")).toBe(true);
  });

  it("collapses the whitespace an organizer's line breaks leave in a preview", async () => {
    getPublicCompetitionDetail.mockResolvedValue(
      competition({ description: "Baris satu.\n\n   Baris dua." }),
    );

    const { description } = await generateMetadata({ params: params("seed-academy", "wrapped") });

    expect(description).toBe("Baris satu. Baris dua.");
  });

  it("falls back to a stated sentence when an organizer left the description empty", async () => {
    getPublicCompetitionDetail.mockResolvedValue(competition({ description: "   " }));

    const { description } = await generateMetadata({ params: params("seed-academy", "bare") });

    expect(description).toBe("Hackathon Nusantara, diselenggarakan Seed Academy di Lombakita.");
  });

  it("asks for a text-only card when the organizer has no logo, not someone else's picture", async () => {
    getPublicCompetitionDetail.mockResolvedValue(
      competition({ organizer: { name: "Seed Academy", logoUrl: null } }),
    );

    const metadata = await generateMetadata({ params: params("seed-academy", "no-logo") });

    expect((metadata.openGraph as { images?: unknown })?.images).toBeUndefined();
    expect((metadata.twitter as { card?: string })?.card).toBe("summary");
  });

  it("titles a repost after its organiser line and keeps its description out of the preview", async () => {
    getPublicCompetitionDetail.mockResolvedValue(
      competition({ channel: "staff_repost", description: "Deskripsi repost." }),
    );

    const metadata = await generateMetadata({ params: params("lombakita", "repost") });

    expect(metadata.title).toBe("Hackathon Nusantara · Himpunan Uji · Lombakita");
    expect(metadata.description).toBe("Info lomba dari Himpunan Uji.");
    expect(JSON.stringify(metadata)).not.toContain("Deskripsi repost.");
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
  });

  it("a repost with a poster sets the share image and a large card", async () => {
    getPublicCompetitionDetail.mockResolvedValue(
      competition({ id: "repost-1", channel: "staff_repost" }),
    );
    getPublicRepostTeaser.mockResolvedValue({
      organizerLine: "Himpunan Uji",
      firstPosterId: "image-1",
    });

    const metadata = await generateMetadata({ params: params("lombakita", "repost") });

    expect((metadata.openGraph as { images?: unknown })?.images).toEqual([
      { url: "/api/v1/competitions/repost-1/share-image/image-1" },
    ]);
    expect((metadata.twitter as { card?: string })?.card).toBe("summary_large_image");
  });

  it("a hosted competition with a poster points the preview at the share image of its first poster", async () => {
    getPublicCompetitionDetail.mockResolvedValue(
      competition({
        id: "hosted-1",
        channel: "hosted",
        images: [
          { id: "image-1", position: 0, previewUrl: null },
          { id: "image-2", position: 1, previewUrl: null },
        ],
      }),
    );

    const metadata = await generateMetadata({ params: params("seed-academy", "seed-open") });

    expect((metadata.openGraph as { images?: unknown })?.images).toEqual([
      { url: "/api/v1/competitions/hosted-1/share-image/image-1" },
    ]);
    expect((metadata.twitter as { card?: string })?.card).toBe("summary_large_image");
  });

  it("a repost with no poster keeps the text card", async () => {
    getPublicCompetitionDetail.mockResolvedValue(
      competition({ id: "repost-1", channel: "staff_repost" }),
    );

    const metadata = await generateMetadata({ params: params("lombakita", "repost") });

    expect((metadata.openGraph as { images?: unknown })?.images).toBeUndefined();
    expect((metadata.twitter as { card?: string })?.card).toBe("summary");
  });

  it("withholds the page of a taken-down repost and titles it as removed", async () => {
    getPublicCompetitionDetail.mockResolvedValue(null);
    isTakenDownRepostAt.mockResolvedValue(true);

    const metadata = await generateMetadata({ params: params("lombakita", "repost") });

    expect(metadata.title).toBe("Info lomba sudah diturunkan · Lombakita");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("the metadata of a hosted competition never reads the winners and holds no winner name", async () => {
    loadPublicWinnerLines.mockResolvedValue({
      cat_x: [{ kind: "individual", resultLabel: "Juara 1", name: "Sari Putri Wijaya" }],
    });
    getPublicCompetitionDetail.mockResolvedValue(competition({ channel: "hosted" }));

    const metadata = await generateMetadata({ params: params("seed-academy", "seed-open") });

    expect(metadata.title).toBeTruthy();
    expect(loadPublicWinnerLines).not.toHaveBeenCalled();
    expect(JSON.stringify(metadata)).not.toContain("Sari Putri Wijaya");
  });

  it("reads the competition named by the URL", async () => {
    await generateMetadata({ params: params("other-academy", "other-slug") });

    expect(getPublicCompetitionDetail).toHaveBeenCalledWith("other-academy", "other-slug");
  });
});

const metadataIn = async (language: AppLanguage, appEnv: string) => {
  vi.stubEnv("APP_ENV", appEnv);
  vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
  return generateMetadata({ params: params("seed-academy", "seed-open") });
};

describe.each([
  { branch: "a hosted competition", channel: "hosted" },
  { branch: "a repost", channel: "staff_repost" },
])("the addresses of $branch for search engines", ({ channel }) => {
  const plain = "/competitions/seed-academy/seed-open";
  const english = "/en/competitions/seed-academy/seed-open";
  const languages = { id: plain, en: english, "x-default": plain };

  beforeEach(() => {
    getPublicCompetitionDetail.mockResolvedValue(competition({ channel }));
  });
  afterEach(() => vi.unstubAllEnvs());

  it("names its English address as canonical in English, with all three languages", async () => {
    const metadata = await metadataIn("en", "preview");

    expect(metadata.alternates).toStrictEqual({ canonical: english, languages });
    expect(metadata.openGraph?.url).toBe(english);
  });

  it("names its plain address as canonical in Indonesian, with the same languages", async () => {
    const metadata = await metadataIn("id", "preview");

    expect(metadata.alternates).toStrictEqual({ canonical: plain, languages });
    expect(metadata.openGraph?.url).toBe(plain);
  });

  it("names its plain address alone with English closed", async () => {
    const metadata = await metadataIn("id", "production");

    expect(metadata.alternates).toStrictEqual({ canonical: plain });
    expect(metadata.openGraph?.url).toBe(plain);
  });
});

describe("the competition page's titles and descriptions in English", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("describes a competition that has no description", async () => {
    getPublicCompetitionDetail.mockResolvedValue(competition({ description: "   " }));

    const metadata = await metadataIn("en", "preview");

    expect(metadata.description).toBe(
      "Hackathon Nusantara, organized by Seed Academy on Lombakita.",
    );
  });

  it("describes a repost by its organizer line", async () => {
    getPublicCompetitionDetail.mockResolvedValue(competition({ channel: "staff_repost" }));

    const metadata = await metadataIn("en", "preview");

    expect(metadata.description).toBe("Competition info from Himpunan Uji.");
  });

  it("titles a missing competition as not found", async () => {
    getPublicCompetitionDetail.mockResolvedValue(null);

    const metadata = await metadataIn("en", "preview");

    expect(metadata).toStrictEqual({ title: "Page not found · Lombakita" });
  });

  it("titles a taken-down repost as removed", async () => {
    getPublicCompetitionDetail.mockResolvedValue(null);
    isTakenDownRepostAt.mockResolvedValue(true);

    const metadata = await metadataIn("en", "preview");

    expect(metadata.title).toBe("This competition info has been taken down · Lombakita");
  });
});
