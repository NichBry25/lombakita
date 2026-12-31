// @vitest-environment node

import { describe, expect, it } from "vitest";
import { BRANCH_EDITOR_WORDS } from "./branch-editor-words";
import { REPOST_VALUE_WORDS } from "./repost-value-words";

const branch = BRANCH_EDITOR_WORDS.id;
const value = REPOST_VALUE_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    [branch.several.saveFallback, "Cabang lomba gagal disimpan. Coba lagi."],
    [branch.only.saveFallback, "Detail lomba gagal disimpan. Coba lagi."],
    [branch.feeSaveRefusals.competition_not_found, "Lomba tidak ditemukan."],
    [
      branch.feeSaveRefusals.competition_institution_not_verified,
      "Institusi harus terverifikasi sebelum dapat memungut biaya pendaftaran. Lomba gratis tetap dapat dipublikasikan.",
    ],
    [
      branch.feeSaveRefusals.payment_instructions_missing,
      "Informasi pembayaran institusi belum diisi. Pemilik institusi mengisinya di Pengaturan.",
    ],
    [
      branch.feeSaveRefusals.fee_rule_not_in_force,
      "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
    ],
    [value.groupLinkNames.url, "Tautan grup"],
    [value.groupLinkNames.description, "Keterangan tautan grup"],
    [value.fieldNames.categoryDescriptions, "Deskripsi"],
    [
      value.fixed.wave_end_after_close,
      "Tanggal akhir gelombang tidak boleh setelah penutupan pendaftaran.",
    ],
    [value.fixed.wave_end_date_missing, "Hanya gelombang terakhir yang boleh tanpa tanggal akhir."],
    [value.fixed.wave_end_dates_not_rising, "Tanggal akhir gelombang harus makin lambat."],
    [value.fixed.fee_missing, "Isi minimal satu biaya."],
    [value.fixed.event_ends_before_start, "Acara berakhir harus setelah acara mulai."],
    [
      value.fixed.results_before_event_end,
      "Pengumuman hasil harus pada atau setelah acara berakhir.",
    ],
    [value.named.not_a_web_link("Tautan grup"), "Tautan grup harus diawali http:// atau https://."],
    [value.named.not_a_date("Pendaftaran ditutup"), "Pendaftaran ditutup bukan tanggal valid."],
    [value.named.below_one("Anggota tim minimum"), "Anggota tim minimum minimal 1."],
    [value.limited.too_many_branches("categories", 20), "Maksimal 20 cabang lomba."],
    [
      value.limited.too_long("Nama cabang", 200),
      "Nama cabang terlalu panjang. Maksimal 200 karakter.",
    ],
  ])("reads %s", (read, present) => {
    expect(read).toBe(present);
  });

  it("words a refused year of a branch date in English", () => {
    expect(BRANCH_EDITOR_WORDS.en.saveRefusals.fixedReasons?.implausible_year).toBe(
      "Check the year. Enter a year between 2000 and 2100.",
    );
  });

  // An Indonesian page shows the server's own sentence for what these maps word in English.
  it("adds no sentence for a refusal of a save or of a file", () => {
    expect(branch.saveRefusals).toEqual({ codes: {}, fixedReasons: {}, limitedReasons: {} });
    expect(branch.hostedFileRefusals).toEqual({ codes: {} });
  });
});
