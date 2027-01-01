// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  buildWorkerReviewNotes,
  captionNotInDraftNote,
  contradictionNotesOf,
  leftOutNotesAt,
  promoNamedNotesOf,
  qrAddressNote,
} from "@/server/instagram-worker/instagram-review-notes";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import type { LeftOutKind } from "@/server/reposts/repost-reading-left-out";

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

const NO_PRIZE_TEXT = "Hadiah tidak ditemukan. Periksa postingannya.";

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
  it("lists the close and audience notes in order", () => {
    const proposal: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang({ registrationEnd: null, audience: [] })],
    };

    const built = buildWorkerReviewNotes(proposal, [DIFFERING_CHECK], 0, []);

    expect(built.checks).toEqual([DIFFERING_CHECK]);
    expect(built.notes).toEqual([
      "Perlu dicek: tidak ada satu tanggal tutup",
      "Perlu dicek: audiens tidak disebut",
      NO_PRIZE_TEXT,
    ]);
  });

  it("gives a complete draft no note", () => {
    const proposal: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang({ prizes: [{ title: "Juara 1", description: "Piala" }] })],
    };

    const built = buildWorkerReviewNotes(proposal, [], 0, []);

    expect(built.notes).toEqual([]);
  });

  it("says that no prize was found when no cabang has a prize row with a reward", () => {
    const participants = { title: "Semua peserta", description: "E-sertifikat" };
    const winners = { title: "Juara 1", description: "Piala" };
    const notesOf = (...categories: RepostCabangInput[]) =>
      buildWorkerReviewNotes({ categories }, [], 0, []).notes;

    expect(notesOf(cabang({ prizes: [participants] }), cabang())).toEqual([]);
    expect(notesOf(cabang({ prizes: [{ title: "Juara 1", description: "" }] }))).toEqual([
      NO_PRIZE_TEXT,
    ]);
    expect(notesOf(cabang(), cabang({ prizes: [participants, winners] }))).toEqual([]);
    expect(buildWorkerReviewNotes({}, [], 0, []).notes).toContain(NO_PRIZE_TEXT);
  });

  it("adds the note about images left out", () => {
    const proposal: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang()],
    };

    expect(buildWorkerReviewNotes(proposal, [], 2, []).notes).toEqual([
      NO_PRIZE_TEXT,
      "Perlu dicek: 2 gambar bertanda akun promosi tidak dipakai",
    ]);
    expect(buildWorkerReviewNotes(proposal, [], 0, []).notes).toEqual([NO_PRIZE_TEXT]);
  });

  it("names each cabang left out for a removed link", () => {
    const proposal: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang()],
    };

    const built = buildWorkerReviewNotes(proposal, [], 2, ['Cabang "Esai"', "Cabang 3"]);

    expect(built.notes).toEqual([
      NO_PRIZE_TEXT,
      "Perlu dicek: 2 gambar bertanda akun promosi tidak dipakai",
      'Cabang "Esai" tidak dimasukkan: tautan pendaftarannya milik info lomba yang sudah diturunkan',
      "Cabang 3 tidak dimasukkan: tautan pendaftarannya milik info lomba yang sudah diturunkan",
    ]);
  });

  it("adds no note for a description that names a promo account", () => {
    const namedByHandle: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang({ description: "Info lengkap di @infolomba" })],
    };
    const namedByName: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang({ description: "Dari Info_Lomba.Beasiswa" })],
    };
    const clean: RepostInput = {
      title: "Olimpiade Sains Contoh",
      categories: [cabang({ description: "Terbuka untuk umum" })],
    };

    expect(buildWorkerReviewNotes(namedByHandle, [], 0, []).notes).toEqual([NO_PRIZE_TEXT]);
    expect(buildWorkerReviewNotes(namedByName, [], 0, []).notes).toEqual([NO_PRIZE_TEXT]);
    expect(buildWorkerReviewNotes(clean, [], 0, []).notes).toEqual([NO_PRIZE_TEXT]);
  });
});

describe("leftOutNotesAt", () => {
  it.each<[LeftOutKind, string]>([
    ["refused_field", "Tidak masuk ke draf: isi"],
    ["refused_lomba_field", "Tidak masuk ke draf: isi"],
    ["no_real_date", "Tidak masuk ke draf: isi"],
    ["refused_cabang", "Cabang tidak masuk ke draf: isi"],
    ["cabang_over_limit", "Cabang melebihi batas dan tidak masuk ke draf: isi"],
    ["merged_cabang", "Dua cabang yang sama digabung: isi"],
    ["text_rest", "Teks terlalu panjang, sisanya: isi"],
    ["prize_rest", "Teks terlalu panjang, sisanya: isi"],
    ["prize_changed", "Teks hadiah diubah karena mirip tautan, akun, atau nomor. Aslinya: isi"],
    ["prize_left_out", "Hadiah tidak masuk ke draf: isi"],
    ["contact_left_out", "Kontak tidak masuk ke draf: isi"],
    ["guidebook_left_out", "Dokumen lomba tidak masuk ke draf: isi"],
    ["year_to_check", "Tahun ini tidak tercetak, periksa: isi"],
  ])("writes the note of %s", (kind, note) => {
    const entries = [{ kind, text: "isi", cabangPosition: null }];

    expect(leftOutNotesAt(entries, null)).toEqual([note]);
    expect(leftOutNotesAt(entries, 0)).toEqual([]);
  });
});

describe("promoNamedNotesOf", () => {
  it("names each price and stage name that names a promo account, once", () => {
    const wave = { name: "Via @infolomba", amount: 50_000, endsOn: null };
    const stage = { title: "@infolomba", startDate: "2027-02-10", endDate: null };
    const input = { categories: [cabang({ feeWaves: [wave, wave] })], stages: [stage] };

    expect(promoNamedNotesOf(input)).toEqual([
      "Nama harga atau jadwal menyebut akun info lomba. Periksa: Via @infolomba, @infolomba",
    ]);
  });

  it("gives no note when no name does", () => {
    expect(promoNamedNotesOf({ categories: [cabang()] })).toEqual([]);
  });
});

describe("contradictionNotesOf", () => {
  it("says that Individu has a fee per team", () => {
    const perTeam = cabang({ mode: "individual", feeState: "stated", feeBasis: "per_team" });

    expect(contradictionNotesOf(perTeam)).toEqual([
      "Jenis Individu dengan biaya per tim. Periksa postingannya.",
    ]);
  });

  it("says that a price holds until a day after registration closes", () => {
    const late = { name: "Umum", amount: 75_000, endsOn: "2027-01-30" };
    const close = { date: "2027-01-20", time: null };

    expect(contradictionNotesOf(cabang({ registrationEnd: close, feeWaves: [late] }))).toContain(
      "Ada harga yang berlaku sampai sesudah pendaftaran ditutup. Periksa tanggalnya.",
    );
    const onTheClose = { ...late, endsOn: "2027-01-20" };
    expect(
      contradictionNotesOf(cabang({ registrationEnd: close, feeWaves: [onTheClose] })),
    ).toEqual([]);
  });

  it("says that registration opens after it closes", () => {
    const opensLate = cabang({ registrationStartDate: "2026-12-21" });

    expect(contradictionNotesOf(opensLate)).toEqual([
      "Pendaftaran dibuka sesudah ditutup. Periksa tahunnya.",
    ]);
    expect(contradictionNotesOf(cabang({ registrationStartDate: "2026-12-20" }))).toEqual([]);
  });
});

describe("invisible formatting characters", () => {
  it("are taken out of the notes", () => {
    const link = "https://lomba.example/\u202Egnp.exe";

    const built = buildWorkerReviewNotes({ categories: [cabang()] }, [], 0, [], [link]);

    expect(built.notes).toEqual([NO_PRIZE_TEXT, "https://lomba.example/gnp.exe"]);
    expect(captionNotInDraftNote([link])).toBe(
      "Ada di caption, tidak ada di draf: https://lomba.example/gnp.exe",
    );
  });
});

describe("qrAddressNote", () => {
  it("prints the host the browser opens", () => {
    const disguised = "https://instagram.com\u2044p\u2044x.evil.com/a";

    const note = qrAddressNote(disguised);

    expect(note).toBe(`Kode QR di gambar: https://${new URL(disguised).host}/a`);
  });

  it("prints an address with a plain host as the code says it", () => {
    const address = "https://LombaEsai.com/Daftar?a=1";

    expect(qrAddressNote(address)).toBe(`Kode QR di gambar: ${address}`);
  });
});

describe("captionNotInDraftNote", () => {
  it("lists the parts of the caption", () => {
    expect(captionNotInDraftNote(["bit.ly/abc", "25K"])).toBe(
      "Ada di caption, tidak ada di draf: bit.ly/abc, 25K",
    );
  });
});
