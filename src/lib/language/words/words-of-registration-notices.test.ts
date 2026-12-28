import { describe, expect, it } from "vitest";
import { EMAIL_WORDS } from "./email-words";
import { REGISTRATION_NOTICE_WORDS } from "./registration-notice-words";

const emails = EMAIL_WORDS.id;
const { inbox, email } = REGISTRATION_NOTICE_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the greeting with a name", emails.greeting("Budi"), "Hai Budi,"],
    ["the greeting without a name", emails.greeting(null), "Hai,"],
    ["the lead of the group links", emails.groupLinksLead, "Gabung grup peserta:"],
    ["the reason line", emails.reasonLine("Foto buram"), "Alasan: Foto buram"],
    ["the line to open", emails.openRegistrationsLine("URL"), "Buka pendaftaran Anda di URL."],
    ["the line to see", emails.seeRegistrationsLine("URL"), "Lihat pendaftaran Anda di URL."],
    ["the line to upload", emails.uploadDocumentsLine("URL", 2), "Unggah dokumen Anda di URL."],
    ["the title of a confirmation", inbox.confirmed.title, "Pendaftaran dikonfirmasi"],
    ["the title of a cancellation", inbox.canceled.title, "Pendaftaran dibatalkan"],
    ["the title of a received file", inbox.submissionReceived.title, "Karya diterima"],
    ["the title of new results", inbox.resultAnnounced.title, "Hasil diumumkan"],
    ["the title of changed results", inbox.resultUpdated.title, "Hasil diperbarui"],
    ["the title of a removal", inbox.participantRemoved.title, "Anda dihapus dari lomba"],
    [
      "the sentence to a payer",
      inbox.participantRemoved.payerRefund,
      "Pembayaran Anda ada pada penyelenggara, bukan pada Lombakita. Hubungi penyelenggara untuk pengembalian dana.",
    ],
    ["the title of an undone removal", inbox.removalUndone.title, "Penghapusan dibatalkan"],
    [
      "the subject of a confirmation",
      email.confirmed.subject("Robot"),
      "Pendaftaran Anda berhasil — Robot",
    ],
    ["the kind of a team", email.confirmed.kindLine("team"), "Jenis pendaftaran: Tim"],
    [
      "the line of a document",
      email.documentRequest.documentLine("KTP"),
      "Dokumen yang diminta: KTP",
    ],
    ["the line of a deadline", email.documentRequest.deadlineLine("BESOK"), "Batas waktu: BESOK"],
    [
      "the line that keeps a registration",
      email.documentRequest.staysActive,
      "Pendaftaran Anda tetap aktif selama proses ini.",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
