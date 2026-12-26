import { describe, expect, it } from "vitest";
import { DOCUMENT_REQUEST_WORDS } from "./document-request-words";
import { HELD_REGISTRATION_WORDS } from "./held-registration-words";
import { SUBMISSION_WORDS } from "./submission-words";

const held = HELD_REGISTRATION_WORDS.id;
const documents = DOCUMENT_REQUEST_WORDS.id;
const submission = SUBMISSION_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the page title", held.pageTitle("Lomba X"), "Pendaftaran Lomba X"],
    ["the branch", held.branch("Fisika"), "Cabang Fisika."],
    [
      "the next step",
      held.nextStepNote,
      "Cek tab Pembayaran dan dokumen dan Karya untuk melihat aksi selanjutnya.",
    ],
    [
      "the competition that is not published",
      held.notPublishedNote,
      "Lomba ini sudah tidak tayang, jadi pendaftaran tidak dapat diubah dari sini.",
    ],
    [
      "the empty payment tab",
      held.noPaymentOrDocumentsDescription,
      "Tagihan dan permintaan dokumen dari penyelenggara akan muncul di sini.",
    ],
    [
      "the empty result tab",
      held.noResultDescription,
      "Hasil lomba ini akan muncul di sini setelah penyelenggara mengumumkannya.",
    ],
    ["the notes of the organizer", held.organizerNotes, "Catatan penyelenggara"],
    ["the document card", documents.cardTitle, "Dokumen diminta"],
    ["the deadline column", documents.deadlineColumn, "Batas waktu"],
    ["a rejected document", documents.rejectedWithReason("X"), "Dokumen ditolak. Alasan: X"],
    ["a new upload", documents.uploadAgainWithReason("X"), "Perlu diunggah ulang. Alasan: X"],
    ["a deleted file", documents.deleted("a.pdf"), "a.pdf dihapus."],
    [
      "the closed uploads",
      documents.uploadsClosedAtStart,
      "Unggahan dokumen ditutup saat acara dimulai.",
    ],
    [
      "the paused uploads",
      documents.uploadsPaused,
      "Unggahan dijeda selama pemeriksaan. Berkas yang sudah Anda kirim tetap tersimpan.",
    ],
    ["the submission card", submission.cardTitle, "Status karya"],
    ["the view of a submission", submission.viewFileName("a.pdf"), "Lihat berkas a.pdf"],
    [
      "the formats of a submission",
      submission.formatsAndSizeLimit("PDF"),
      "PDF (maks. 50 MB). Kemas beberapa berkas sebagai ZIP.",
    ],
    ["the opening date", submission.opensOn("X"), "Pengumpulan karya dibuka pada X."],
    ["the closing date", submission.closedOn("X"), "Pengumpulan karya ditutup pada X."],
    ["the locked entry", submission.entryLocked, "Pengumpulan karya sudah ditutup."],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
