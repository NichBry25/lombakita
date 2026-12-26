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

describe("buildWorkerReviewNotes", () => {
  it("lists the close and audience notes in order, then the source note", () => {
    const proposal: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang({ registrationEnd: null, audience: [] })],
    };

    const built = buildWorkerReviewNotes(proposal, [DIFFERING_CHECK], 0, []);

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

    const built = buildWorkerReviewNotes(proposal, [], 0, []);

    expect(built.notes).toEqual([SOURCE_POST_LINK_NOTE]);
  });

  it("adds the note about images left out before the source note", () => {
    const proposal: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang()],
    };

    expect(buildWorkerReviewNotes(proposal, [], 2, []).notes).toEqual([
      "Perlu dicek: 2 gambar berbingkai atau bertanda akun promosi tidak dipakai",
      SOURCE_POST_LINK_NOTE,
    ]);
    expect(buildWorkerReviewNotes(proposal, [], 0, []).notes).toEqual([SOURCE_POST_LINK_NOTE]);
  });

  it("names each cabang left out for a removed link before the source note", () => {
    const proposal: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang()],
    };

    const built = buildWorkerReviewNotes(proposal, [], 2, ['Cabang "Esai"', "Cabang 3"]);

    expect(built.notes).toEqual([
      "Perlu dicek: 2 gambar berbingkai atau bertanda akun promosi tidak dipakai",
      'Cabang "Esai" tidak dimasukkan: tautan pendaftarannya milik info lomba yang sudah diturunkan',
      "Cabang 3 tidak dimasukkan: tautan pendaftarannya milik info lomba yang sudah diturunkan",
      SOURCE_POST_LINK_NOTE,
    ]);
  });

  it("adds no note for a description that names a promo account", () => {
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

    expect(buildWorkerReviewNotes(inLomba, [], 0, []).notes).toEqual([SOURCE_POST_LINK_NOTE]);
    expect(buildWorkerReviewNotes(inCabang, [], 0, []).notes).toEqual([SOURCE_POST_LINK_NOTE]);
    expect(buildWorkerReviewNotes(clean, [], 0, []).notes).toEqual([SOURCE_POST_LINK_NOTE]);
  });
});
