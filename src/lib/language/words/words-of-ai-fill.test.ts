// @vitest-environment node

import { describe, expect, it } from "vitest";
import { AI_FILL_WORDS } from "./ai-fill-words";

const words = AI_FILL_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the button", words.readButton, "Isian AI"],
    ["the choose button", words.chooseDocumentButton, "Unggah"],
    ["the document rules", words.documentRules, "Dokumen opsional. PDF atau DOCX, maksimal 10 MB."],
    ["the wrong type", words.documentWrongType, "Dokumen harus berupa PDF atau DOCX."],
    ["the large document", words.documentTooLarge, "Ukuran dokumen melebihi 10 MB."],
    ["the failed upload", words.documentUploadFailed, "Dokumen gagal diunggah. Coba lagi."],
    [
      "the nothing found line",
      words.nothingFound,
      "Tidak ada isian yang bisa diambil dari postingan ini. Isi kolomnya secara manual.",
    ],
    ["the waiting line", words.readingPost, "Membaca postingan. Ini bisa sampai satu menit."],
    [
      "the waiting line with a guidebook",
      words.readingPostAndGuidebooks,
      "Membaca postingan dan dokumen lomba. Ini bisa sampai tiga menit.",
    ],
    ["the caption source", words.sources.caption, "Keterangan"],
    ["the badge", words.checkBadge, "Perlu dicek"],
    ["a check note", words.checkNotes.sources_differ, "Perlu dicek: sumber berbeda"],
    ["the suggested date", words.suggestedDate("5 Maret 2028"), "Mungkin maksudnya 5 Maret 2028."],
    ["the fee periods", words.feePeriods("Rp 1"), "Biaya Rp 1"],
    ["the close", words.closesOn("5 Maret 2028"), "Ditutup 5 Maret 2028"],
    [
      "a link with its domain",
      words.linkLine("Tautan", "https://contoh.id/daftar", "contoh.id"),
      "Tautan (domain contoh.id): https://contoh.id/daftar",
    ],
    ["a link with no domain", words.linkLine("Tautan", "contoh", null), "Tautan: contoh"],
    ["a prize line", words.prizeLine("Juara 1"), "Hadiah: Juara 1"],
    ["a date with its time", words.dateAndTime("Ditutup", "23:59"), "Ditutup pukul 23:59"],
    [
      "the picture left out",
      words.leftOutImage(3),
      "Gambar ke-3 tidak dibaca karena ukurannya terlalu besar.",
    ],
    [
      "the unread website",
      words.websiteSkipped(words.websiteSkips.website_no_text),
      "Situs tidak terbaca: halaman tidak memuat teks.",
    ],
    ["the use button", words.useButton, "Pakai"],
    ["the result title", words.resultTitle, "Hasil baca"],
    [
      "the contacts left out",
      words.contactsNotAdded(1, 10),
      "1 kontak tidak ditambahkan karena sudah ada atau melebihi 10.",
    ],
    ["the start button", words.startButton, "Baca postingan"],
    [
      "the line of what else is read",
      words.alsoRead("gambar poster yang sudah diunggah"),
      "Ikut dibaca: gambar poster yang sudah diunggah.",
    ],
    ["the posters also read", words.uploadedPosters, "gambar poster yang sudah diunggah"],
    ["the guidebook also read", words.namedGuidebook("panduan.pdf"), "dokumen lomba panduan.pdf"],
    ["the count of guidebooks also read", words.guidebookCount(4), "4 dokumen lomba"],
    [
      "the unread guidebooks",
      words.unreadGuidebooks("Debat dan Esai"),
      "Dokumen lomba yang tidak terbaca: Debat dan Esai. Isi datanya sendiri.",
    ],
    [
      "the draft that cannot be made",
      words.draftNotCreated,
      "Draf repost belum bisa dibuat. Tekan Batal, lalu lihat pesan di formulir.",
    ],
    [
      "the privacy note",
      words.privacyNote,
      "Keterangan, gambar poster, dokumen lomba, dan teks situs dikirim ke Anthropic untuk dibaca. Keterangan dan teks situs tidak disimpan.",
    ],
  ])("keeps %s", (_name, actual, expected) => {
    expect(actual).toBe(expected);
  });
});

describe("the English side", () => {
  const english = AI_FILL_WORDS.en;

  it.each([
    [
      "the waiting line with a guidebook",
      english.readingPostAndGuidebooks,
      "Reading the post and the competition documents. This can take up to three minutes.",
    ],
    ["the count of guidebooks also read", english.guidebookCount(4), "4 competition documents"],
    [
      "the unread guidebooks",
      english.unreadGuidebooks("Debat and Esai"),
      "Competition documents that could not be read: Debat and Esai. Fill in their details yourself.",
    ],
  ])("keeps %s", (_name, actual, expected) => {
    expect(actual).toBe(expected);
  });
});
