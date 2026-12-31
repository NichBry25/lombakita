// @vitest-environment node

import { describe, expect, it } from "vitest";
import { COMPETITION_EDITOR_WORDS } from "./competition-editor-words";
import { PUBLISH_LOCK_WORDS } from "./publish-lock-words";

const editor = COMPETITION_EDITOR_WORDS.id;
const locks = PUBLISH_LOCK_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the last step", editor.stepTitles[5], "Tinjau dan terbitkan"],
    ["the step position", editor.frame.stepPosition(2, 5), "Langkah 2 dari 5 · "],
    ["the required legend", editor.frame.requiredLegend, " wajib diisi"],
    ["the leave question", editor.leaveDialog.title, "Keluar tanpa menyimpan?"],
    [
      "the leave body",
      editor.leaveDialog.body,
      "Perubahan di halaman ini belum tersimpan dan akan hilang jika Anda keluar.",
    ],
    [
      "a part that did not load",
      editor.partLoadFailed(editor.partLabels.cabang),
      "Cabang lomba gagal dimuat. Muat ulang halaman lalu coba lagi.",
    ],
    [
      "a part that was not saved",
      editor.partSaveFailed(editor.partLabels.rounds, "Coba lagi."),
      "Tahapan & linimasa belum tersimpan. Coba lagi.",
    ],
    ["a failed save", editor.saveFailed, "Perubahan gagal disimpan. Coba lagi."],
    ["the city refusal", editor.cityTooLong, "Kota terlalu panjang. Maksimal 200 karakter."],
    ["the saved message", editor.saved, "Perubahan tersimpan."],
    ["the entry count", editor.checkEntries(1), "Periksa 1 isian"],
    [
      "the missing fields",
      editor.missingFieldsPublishReason("Lokasi"),
      "Lengkapi bidang wajib sebelum menerbitkan: Lokasi.",
    ],
    ["the poster heading", editor.poster.heading, "Poster lomba"],
    ["the cutoff", editor.summary.cutoffValue("3"), "3 hari sebelum acara mulai"],
    ["the edit button", editor.summary.editStepName("Jadwal"), "Edit jadwal"],
    ["the autosave failure", editor.autosave.failed, "Gagal menyimpan"],
    ["the cabang list lock", locks.cabangList, "Daftar cabang terkunci setelah terbit"],
    [
      "the slug lock",
      locks.lockedField.slug,
      "Slug tidak dapat diubah setelah lomba terbit, agar tautan yang sudah dibagikan tetap berfungsi.",
    ],
    [
      "the minimum after the close",
      locks.minimumClosed,
      "Minimum peserta tidak bisa diubah setelah pendaftaran cabang ditutup.",
    ],
    [
      "the event end order",
      locks.timeline.eventEndNotAfterStart,
      "Acara berakhir harus setelah acara mulai.",
    ],
  ])("keeps %s", (_name, actual, expected) => {
    expect(actual).toBe(expected);
  });
});

describe("the sentences of an impossible year", () => {
  it.each([
    ["id", "Periksa tahunnya. Isi tahun antara 2000 dan 2100."],
    ["en", "Check the year. Enter a year between 2000 and 2100."],
  ] as const)("reads under a field in %s", (language, sentence) => {
    expect(PUBLISH_LOCK_WORDS[language].timeline.implausibleYear).toBe(sentence);
  });

  it.each([
    ["id", "Periksa tahun pada Acara mulai, Acara berakhir. Isi tahun antara 2000 dan 2100."],
    ["en", "Check the year of Acara mulai, Acara berakhir. Enter a year between 2000 and 2100."],
  ] as const)("names the fields in %s", (language, sentence) => {
    const names = ["Acara mulai", "Acara berakhir"].join(", ");

    expect(PUBLISH_LOCK_WORDS[language].timeline.implausibleYearOf(names)).toBe(sentence);
  });
});
