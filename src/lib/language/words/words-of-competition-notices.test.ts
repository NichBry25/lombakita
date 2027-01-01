import { describe, expect, it } from "vitest";
import { COMPETITION_NOTICE_WORDS } from "./competition-notice-words";
import { EMAIL_WORDS } from "./email-words";

const emails = EMAIL_WORDS.id;
const { edited, eventStartMoved, canceled, branchCanceled, freeze } = COMPETITION_NOTICE_WORDS.id;
const { savedReminder, registrantReminder } = COMPETITION_NOTICE_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the line to the competition", emails.seeCompetitionLine("URL"), "Lihat lombanya di URL."],
    [
      "the line to the status",
      emails.seeCompetitionStatusLine("URL"),
      "Lihat status lomba di URL.",
    ],
    ["the title of a change", edited.title, "Lomba diperbarui"],
    ["the name of a changed link", edited.changeNames.groupLinks, "tautan grup"],
    ["the line of no listed change", edited.emailSomeDetails, "Beberapa detail lomba diperbarui."],
    ["the title of a moved start", eventStartMoved.title, "Jadwal acara berubah"],
    ["the line to the schedule", eventStartMoved.emailCheckLine("URL"), "Cek jadwalnya di URL."],
    ["the title of a cancellation", canceled.title, "Lomba dibatalkan"],
    ["the subject of a cancellation", canceled.emailSubject("Robot"), "Lomba dibatalkan — Robot"],
    [
      "the sentence to a payer",
      canceled.payerOfOrganizerCancel,
      "Jika Anda sudah melakukan transfer, dana tersebut ada di rekening penyelenggara. Hubungi penyelenggara secara langsung untuk pengembaliannya. Ketentuan lengkapnya ada di Syarat & Ketentuan Lombakita.",
    ],
    ["the title of a canceled branch", branchCanceled.title, "Cabang lomba dibatalkan"],
    [
      "the refund sentence of a branch",
      branchCanceled.payerRefund,
      "Hubungi penyelenggara untuk pengembalian dana.",
    ],
    ["the title of a freeze", freeze.organizerFrozen.title, "Lomba Anda sedang diperiksa"],
    ["the title of a finished check", freeze.checkFinishedTitle, "Pemeriksaan selesai"],
    [
      "the sentence of a new deadline",
      freeze.paymentDeadline("BESOK"),
      "Anda bisa melanjutkan pembayaran sampai BESOK WIB.",
    ],
    [
      "the sentence of a passed deadline",
      freeze.participantsLifted.paymentDeadlinePassed,
      "Ada pembayaran yang batas waktunya sudah lewat, sehingga pendaftaran untuk pembayaran itu akan dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.",
    ],
    ["the line of a close", savedReminder.closesLine("BESOK"), "Ditutup BESOK."],
    ["the line of two branches", savedReminder.branchLine(["A", "B"]), "Cabang: A, B."],
    ["the line of a repost", savedReminder.organizerLinkLine, "Daftar lewat tautan penyelenggara."],
    [
      "the reminder of three days",
      registrantReminder.titles.submission_three_days,
      "Batas pengumpulan karya 3 hari lagi",
    ],
    [
      "the reminder of a start",
      registrantReminder.titles.event_start_one_day,
      "Lomba dimulai besok",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});

describe("the notice to participants at a freeze", () => {
  it.each([
    [
      "id",
      '"Robot" sedang diperiksa staf Lombakita. Disarankan untuk tidak transfer terlebih dahulu. Pendaftaran Anda tetap tersimpan.',
    ],
    [
      "en",
      '"Robot" is being checked by Lombakita staff. If you still have a payment to make, we recommend that you do not transfer yet. Your registration or team stays saved.',
    ],
  ] as const)("recommends not to transfer in %s", (language, sentence) => {
    const { participantsFrozen } = COMPETITION_NOTICE_WORDS[language].freeze;

    expect(participantsFrozen.body("Robot")).toBe(sentence);
  });
});
