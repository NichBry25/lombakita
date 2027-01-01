import { describe, expect, it } from "vitest";
import { INBOX_WORDS } from "./inbox-words";

const inbox = INBOX_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the unread count", inbox.page.unreadCount(1), "1 belum dibaca"],
    ["the empty inbox", inbox.page.emptyTitle, "Kotak masuk masih tenang"],
    [
      "the sentence of the empty inbox",
      inbox.page.emptyDescription,
      "Notifikasi, undangan institusi, dan undangan tim akan muncul di sini.",
    ],
    ["the unread mark", inbox.page.unreadName, " (belum dibaca)"],
    [
      "the hint of a team invitation",
      inbox.page.openUntilCloseHint,
      "Undangan ini berlaku sampai pendaftaran ditutup.",
    ],
    ["the role line", inbox.page.roleLine("Staf"), "Peran: Staf"],
    ["the competition line", inbox.page.competitionLine("Esai"), "Lomba: Esai"],
    [
      "the sentence for an invited person",
      inbox.page.organizerSeesUsername,
      "Penyelenggara dapat melihat username Anda selama undangan ini belum dijawab.",
    ],
    [
      "the captain offer",
      inbox.captainOfferBody({ captainName: "Andi", teamName: "Elang", competitionTitle: "Robot" }),
      "Andi menawarkan peran kapten tim Elang di Robot.",
    ],
    [
      "the question of a captain offer",
      inbox.answer.captainOfferConfirm.accept.title,
      "Terima peran kapten?",
    ],
    [
      "the text before a decline",
      inbox.answer.invitationConfirm.decline.body,
      "Undangan ini akan ditolak dan tidak dapat dibatalkan.",
    ],
    [
      "the text before an accept that joins a registered team",
      inbox.answer.registeredTeamAcceptBody,
      "Tim ini sudah terdaftar. Jika Anda menerima undangan ini, Anda langsung terdaftar di lomba bersama tim. Penyelenggara menerima nama, username, dan email Anda, serta karya dan berkas yang Anda kirim.",
    ],
    [
      "the text before an accept that joins a team that is not registered yet",
      inbox.answer.formingTeamAcceptBody,
      "Anda akan bergabung sesuai undangan ini. Saat kapten mendaftarkan tim, penyelenggara menerima nama, username, dan email Anda, serta karya dan berkas yang Anda kirim. Jika Anda mengirim bukti transfer, penyelenggara juga menerima nama lengkap Anda.",
    ],
    ["the message after an accept", inbox.answer.invitationDone.accept, "Undangan diterima."],
    ["the failed decline", inbox.answer.failed.decline, "Gagal menolak undangan. Coba lagi."],
    [
      "the failed delete",
      inbox.notificationButtons.deleteFailed,
      "Gagal menghapus notifikasi. Coba lagi.",
    ],
    [
      "the invitee who holds a place",
      inbox.refusals.member_holds_competition_place,
      "Anda masih terdaftar di lomba lembaga ini yang belum selesai, jadi belum dapat menerima undangan sebagai pemilik atau staf.",
    ],
    [
      "the competitions that are being changed",
      inbox.refusals.invitation_accept_retry,
      "Sedang ada perubahan lain pada lomba lembaga ini. Coba lagi.",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
