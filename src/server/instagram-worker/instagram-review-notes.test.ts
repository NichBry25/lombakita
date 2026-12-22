// @vitest-environment node

import { describe, expect, it } from "vitest";
import { buildWorkerReviewNotes } from "@/server/instagram-worker/instagram-review-notes";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";

const cabang = (overrides: Partial<RepostCabangInput> = {}): RepostCabangInput => ({
  title: "Cabang Uji",
  registrationEnd: { date: "2026-12-20", time: null },
  submissionDeadline: null,
  audience: ["umum"],
  mode: "individual",
  minTeamSize: null,
  maxTeamSize: null,
  feeState: "free",
  feeBasis: null,
  feeWaves: [],
  prizeTotalAmount: null,
  prizeFirstAmount: null,
  topics: [],
  description: null,
  audienceNotStated: false,
  topicsNotStated: false,
  ...overrides,
});

const DIFFERING_CHECK: ReadingCheck = {
  field: "fee",
  cabangIndex: 0,
  cabangLabel: "Cabang Uji",
  reason: "sources_differ",
  candidates: [
    { source: "poster", value: "50000" },
    { source: "caption", value: "75000" },
  ],
  suggestion: null,
};

describe("buildWorkerReviewNotes", () => {
  it("lists the close, audience and organiser poster notes in order", () => {
    const proposal: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang({ registrationEnd: null, audience: [] })],
    };

    const built = buildWorkerReviewNotes(proposal, [DIFFERING_CHECK], {
      kind: "organiser_image",
      handle: "himpunanuji",
      postedAt: new Date("2026-12-01T03:00:00Z"),
    });

    expect(built.checks).toEqual([DIFFERING_CHECK]);
    expect(built.notes).toEqual([
      "Perlu dicek: tidak ada satu tanggal tutup",
      "Perlu dicek: audiens tidak disebut",
      "Poster dari unggahan @himpunanuji tanggal 1 Desember 2026, pastikan ini poster utama",
    ]);
  });

  it("names the missing organiser poster and the promo post", () => {
    const proposal: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang({ audience: ["umum"] })],
    };

    const withPermalink = buildWorkerReviewNotes(proposal, [], {
      kind: "no_organiser",
      promoPermalink: "https://www.instagram.com/p/PROMO1/",
    });
    const withoutPermalink = buildWorkerReviewNotes(proposal, [], {
      kind: "no_organiser",
      promoPermalink: null,
    });
    const withoutImage = buildWorkerReviewNotes(proposal, [], { kind: "organiser_without_image" });

    expect(withPermalink.notes).toEqual([
      "Ambil poster dari akun penyelenggara",
      "Sumber awal: https://www.instagram.com/p/PROMO1/",
    ]);
    expect(withoutPermalink.notes).toEqual(["Ambil poster dari akun penyelenggara"]);
    expect(withoutImage.notes).toEqual(["Poster tidak bisa diambil"]);
  });
});
