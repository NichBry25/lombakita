import { describe, expect, it } from "vitest";
import { INSTITUTION_NOTICE_WORDS } from "./institution-notice-words";
import { TEAM_NOTICE_WORDS } from "./team-notice-words";

const { joinReminder, canceledBelowMinimum, captainChanged, captainOfferLapsed } =
  TEAM_NOTICE_WORDS.id;
const { checkmark, trustRemoved, trustRaised, hostCheckApproved, repost, organizerActivity } =
  INSTITUTION_NOTICE_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    [
      "the title of a join reminder",
      joinReminder.title("Robot", 24),
      "Pendaftaran Robot ditutup dalam 24 jam",
    ],
    [
      "the sentence of pending invitees",
      joinReminder.pendingSentence(["Sari", "Dewi"]),
      "Undangan untuk Sari, Dewi belum diterima.",
    ],
    [
      "the sentence of expiring invitations",
      joinReminder.invitationsExpire,
      "Undangan yang belum diterima sampai saat itu tidak dapat diterima lagi.",
    ],
    [
      "the sentence of a team that stays",
      canceledBelowMinimum.teamStays,
      "Tim Anda tetap ada bersama anggota yang sudah bergabung.",
    ],
    [
      "the sentence of nobody deciding",
      canceledBelowMinimum.notByTheOrganizer,
      "Pembatalan ini tidak dilakukan oleh penyelenggara dan bukan atas permintaan Anda.",
    ],
    ["the title of a new captain", captainChanged.title, "Kapten tim berganti"],
    [
      "the sentence to the new captain",
      captainChanged.newCaptainBody("Biru", "Robot"),
      "Anda sekarang kapten tim Biru di Robot.",
    ],
    ["the title of a lapsed offer", captainOfferLapsed.title, "Tawaran kapten tidak berlaku"],
    [
      "the subject of a lapsed offer",
      captainOfferLapsed.emailSubject("Tim Elang"),
      "Tawaran kapten Tim Elang tidak berlaku",
    ],
    [
      "the sentence on the inbox",
      TEAM_NOTICE_WORDS.id.captainOfferReceived.answerInInbox,
      "Buka Kotak masuk untuk menerima atau menolak.",
    ],
    ["the title of a granted checkmark", checkmark.granted.title, "Institusi Anda terverifikasi"],
    [
      "the body of a checkmark turned down with no note",
      checkmark.turnedDown.bodyWithoutNote,
      "Periksa lagi syarat jalur yang Anda pilih lalu kirim lagi.",
    ],
    [
      "the body of a name proof not received",
      checkmark.revoked.bodyWithoutNameProof("Kampus Uji"),
      "Bukti nama Kampus Uji tidak kami terima dalam 28 hari. Lomba berbayar baru tidak dapat diterbitkan sampai centang didapat lagi.",
    ],
    [
      "the title of a name proof reminder",
      checkmark.nameProofReminder.title,
      "Sisa 7 hari untuk bukti nama",
    ],
    [
      "the line to the checkmark page",
      checkmark.emailPageLine("URL"),
      "Buka halaman centang di URL.",
    ],
    ["the title of a removed trust", trustRemoved.title, "Status tepercaya Anda dicabut"],
    [
      "the body of a trust raise with no draft",
      trustRaised.bodyWithoutDraft,
      "Anda sekarang dapat menerbitkan lomba dari dasbor penyelenggara.",
    ],
    [
      "the body of an approval with no competition",
      hostCheckApproved.bodyWithoutCompetition,
      "Akun Anda kini tepercaya. Lomba yang Anda terbitkan langsung tayang.",
    ],
    [
      "the title of a final takedown",
      repost.takedownFinal.title,
      "Penurunan repost Anda sekarang final",
    ],
    [
      "the body of new registrations",
      organizerActivity.body("Robot"),
      '"Robot". Buka halaman peserta untuk melihatnya.',
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
