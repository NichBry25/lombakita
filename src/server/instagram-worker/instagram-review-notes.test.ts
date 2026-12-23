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

const SOURCE_POST_LINK_NOTE =
  "Isi sumber dengan tautan unggahan penyelenggara, bukan tautan profil";
const PROMO_DESCRIPTION_NOTE = "Perlu dicek: deskripsi menyebut akun promosi";

describe("buildWorkerReviewNotes", () => {
  it("lists the close and audience notes in order, then the source note", () => {
    const proposal: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang({ registrationEnd: null, audience: [] })],
    };

    const built = buildWorkerReviewNotes(proposal, [DIFFERING_CHECK]);

    expect(built.checks).toEqual([DIFFERING_CHECK]);
    expect(built.notes).toEqual([
      "Perlu dicek: tidak ada satu tanggal tutup",
      "Perlu dicek: audiens tidak disebut",
      SOURCE_POST_LINK_NOTE,
    ]);
  });

  it("gives every draft the source note and no poster note", () => {
    const proposal: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang()],
    };

    const built = buildWorkerReviewNotes(proposal, []);

    expect(built.notes).toEqual([SOURCE_POST_LINK_NOTE]);
  });

  it("flags a description of the lomba or of a cabang that names a promo account", () => {
    const inLomba: RepostInput = {
      title: "Olimpiade Sains Contoh",
      description: "Info lengkap di @infolomba",
      categories: [cabang()],
    };
    const inCabang: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang({ description: "Dari Info_Lomba.Beasiswa" })],
    };
    const clean: RepostInput = {
      title: "Olimpiade Sains Contoh",
      description: "Lomba esai nasional",
      categories: [cabang({ description: "Terbuka untuk umum" })],
    };

    expect(buildWorkerReviewNotes(inLomba, []).notes).toEqual([
      PROMO_DESCRIPTION_NOTE,
      SOURCE_POST_LINK_NOTE,
    ]);
    expect(buildWorkerReviewNotes(inCabang, []).notes).toEqual([
      PROMO_DESCRIPTION_NOTE,
      SOURCE_POST_LINK_NOTE,
    ]);
    expect(buildWorkerReviewNotes(clean, []).notes).toEqual([SOURCE_POST_LINK_NOTE]);
  });
});
