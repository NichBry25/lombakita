import {
  COMPETITION_UNDER_REVIEW_LIST_LABEL,
  DATE_CHECK_BANNER_BODY,
  DATE_CHECK_BANNER_TITLE,
  ORGANIZER_COMPETITION_FROZEN_MESSAGE,
  ORGANIZER_FREEZE_BANNER_BODY,
  ORGANIZER_FREEZE_BANNER_TITLE,
} from "@/lib/competitions/competition-freeze-copy";
import type { CompetitionPublishBlockerCode } from "@/server/competitions/competition-publish-readiness";
import type { WordsByLanguage } from "../words";
import { COMPETITION_ACTION_WORDS } from "./competition-action-words";
import { COMPETITION_PAGE_WORDS } from "./competition-page-words";
import { SERVICE_FEE_WORDS } from "./service-fee-words";

type UnpublishRefusalCode =
  | "competition_not_found"
  | "forbidden"
  | "competition_invalid_transition"
  | "competition_already_cancelled"
  | "competition_frozen"
  | "competition_unpublish_blocked_after_registration_close"
  | "competition_unpublish_blocked_payment_in_flight"
  | "competition_unpublish_blocked_after_start"
  | "competition_unpublish_blocked_trust_removed";

type ShowAgainRefusalCode =
  | "competition_dates_still_passed"
  | "competition_not_waiting_for_date_check";

// Where the parts that changed are read from the last step: on the page itself, behind its links,
// or both.
export type ChangedPartsPlace = "this_page" | "linked_parts" | "both";

type PublishWords = {
  reasons: Record<CompetitionPublishBlockerCode, string>;
  reasonLinks: { contacts: string; audience: string; verification: string };
  refusalFallback: string;
  publishButton: string;
  sendForCheckButton: string;
  beingCheckedButton: string;
  neededFirstNote: string;
  neededTrustRemovedNote: string;
  pendingNote: string;
  // The title is absent when the server did not name the other competition.
  otherDraftPending: (competitionTitle: string | undefined) => string;
  turnedDownNote: (guidelineText: string, staffNote: string) => string;
  hostCheckSent: string;
  hostCheckSentWithoutConsent: string;
  feeTermsChanged: string;
  // The names are absent when the server named no changed part.
  changedSinceSeen: (partNames: string | null, whereToRead: ChangedPartsPlace) => string;
  validationFailed: string;
  competitionNotFound: string;
  statusChanged: string;
  contactMissing: string;
  published: string;
  unpublished: string;
  unpublishDialog: {
    title: string;
    body: (competitionTitle: string) => string;
    confirm: string;
  };
  unpublishRefusals: Record<UnpublishRefusalCode, string>;
  unpublishFailed: string;
  closedBlocksUnpublish: string;
  startedBlocksUnpublish: string;
  frozenMessage: string;
  freezeBannerTitle: string;
  freezeBannerBody: string;
  staffDecidesBy: string;
  guidelineLead: string;
  staffNoteLead: string;
  duringCheckLink: string;
  underReviewListLabel: string;
  dateCheckTitle: string;
  dateCheckBody: string;
  showAgainButton: string;
  shownAgain: string;
  showAgainRefusals: Record<ShowAgainRefusalCode, string>;
  showAgainFailed: string;
  resultsWait: string;
  resultsWaitUntil: (eventEndText: string) => string;
};

const HOST_CHECK_WAIT_ID = "Perkiraan 1x24 jam pada hari kerja.";
const HOST_CHECK_WAIT_EN = "This takes about 24 hours on a working day.";

const SEND_FOR_CHECK_ID = "Kirim untuk diperiksa";
const SEND_FOR_CHECK_EN = "Send for a check";

const SHOW_AGAIN_EN = "Show again";

const AFTER_CHANGE_ID: Record<ChangedPartsPlace, string> = {
  this_page: "Periksa isi terbaru di halaman ini, lalu tekan tombolnya lagi.",
  linked_parts:
    "Buka bagian itu di “Bagian lain yang ikut tayang”, lalu kembali ke halaman ini untuk menerbitkan.",
  both: "Periksa isi terbaru di halaman ini dan di “Bagian lain yang ikut tayang”, lalu tekan tombolnya lagi.",
};
const AFTER_CHANGE_EN: Record<ChangedPartsPlace, string> = {
  this_page: "Check the latest content on this page, then press the button again.",
  linked_parts:
    "Open that part under “Other parts that go live too”, then come back to this page to publish.",
  both: "Check the latest content on this page and under “Other parts that go live too”, then press the button again.",
};

export const PUBLISH_WORDS: WordsByLanguage<PublishWords> = {
  id: {
    reasons: {
      forbidden: "Hanya pemilik dan staf institusi yang dapat menerbitkan lomba.",
      competition_invalid_transition: "Hanya lomba berstatus draf yang dapat diterbitkan.",
      institution_suspended:
        "Institusi ini sedang ditangguhkan oleh tim Lombakita. Lomba tidak dapat diterbitkan.",
      competition_publish_validation_failed: "Data lomba belum lengkap atau belum valid.",
      competition_organizer_contact_missing:
        "Tambahkan minimal satu kontak panitia sebelum menerbitkan.",
      competition_audience_missing:
        "Untuk siapa lomba ini belum diisi. Pilih minimal satu pilihan Untuk di bagian Kelayakan.",
      competition_institution_not_verified:
        "Lomba berbayar hanya dapat diterbitkan oleh institusi yang sudah terverifikasi.",
      competition_institution_name_check_pending: `Nama institusi sedang diperiksa staf sebelum lomba berbayar pertama tayang. ${HOST_CHECK_WAIT_ID}`,
      fee_rule_not_in_force: SERVICE_FEE_WORDS.id.publish.noRate,
    },
    reasonLinks: {
      contacts: "Isi kontak panitia",
      audience: "Isi Untuk",
      verification: "Ajukan verifikasi",
    },
    refusalFallback: "Lomba gagal diterbitkan. Coba lagi atau hubungi dukungan Lombakita.",
    publishButton: "Terbitkan",
    sendForCheckButton: SEND_FOR_CHECK_ID,
    beingCheckedButton: COMPETITION_PAGE_WORDS.id.underReviewTitle,
    neededFirstNote: `Lomba pertama Anda diperiksa staf sebelum tayang. ${HOST_CHECK_WAIT_ID}`,
    neededTrustRemovedNote: `Lomba Anda diperiksa staf dulu sebelum tayang. ${HOST_CHECK_WAIT_ID}`,
    pendingNote: `Staf Lombakita sedang memeriksa lomba ini. ${HOST_CHECK_WAIT_ID}`,
    otherDraftPending: (competitionTitle) =>
      competitionTitle === undefined
        ? "Lomba lain Anda masih diperiksa staf. Tunggu hasilnya sebelum mengirim lomba lain."
        : `Lomba "${competitionTitle}" masih diperiksa staf. Tunggu hasilnya sebelum mengirim lomba lain.`,
    turnedDownNote: (guidelineText, staffNote) =>
      `Belum dapat tayang. Pedoman: ${guidelineText} Catatan staf: ${staffNote} Perbaiki draf, lalu kirim lagi di langkah Tinjau dan terbitkan.`,
    hostCheckSent: `Lomba dikirim untuk diperiksa. ${HOST_CHECK_WAIT_ID}`,
    hostCheckSentWithoutConsent:
      "Persetujuan biaya belum ikut tersimpan karena pemeriksaan sudah dibuka sebelumnya. Setelah pemeriksaan disetujui, terbitkan lomba ini sekali lagi.",
    feeTermsChanged:
      "Biaya pendaftaran atau tarif layanan berubah. Muat ulang halaman, periksa rinciannya, lalu setujui lagi.",
    validationFailed: "Data lomba belum lengkap",
    competitionNotFound: COMPETITION_ACTION_WORDS.id.save.competitionNotFound,
    changedSinceSeen: (partNames, whereToRead) =>
      `${partNames === null ? "Isi lomba" : partNames} berubah setelah Anda membuka halaman ini. Lomba masih berupa draf. ${AFTER_CHANGE_ID[whereToRead]}`,
    statusChanged: "Status lomba sudah berubah. Muat ulang halaman lalu coba lagi.",
    contactMissing: "Lengkapi nama dan nomor ponsel di profil Anda sebelum mengirim lomba.",
    published: "Lomba diterbitkan.",
    unpublished: "Lomba ditarik ke draft dan semua pendaftaran dibatalkan.",
    unpublishDialog: {
      title: "Tarik publikasi lomba?",
      body: (competitionTitle) =>
        `Tarik mengembalikan lomba ini ke draf dan menghapusnya dari daftar publik. Semua pendaftaran peserta untuk “${competitionTitle}” dibatalkan, semua tim dibubarkan, dan setiap peserta diberi tahu. Jika lomba diterbitkan lagi, pendaftaran yang sudah dibatalkan tidak kembali.`,
      confirm: "Tarik",
    },
    unpublishRefusals: {
      competition_not_found: COMPETITION_ACTION_WORDS.id.save.competitionNotFound,
      forbidden: "Hanya pemilik dan staf institusi yang dapat menarik lomba.",
      competition_invalid_transition:
        "Status lomba sudah berubah. Muat ulang halaman lalu coba lagi.",
      competition_already_cancelled: "Lomba ini sudah dibatalkan.",
      competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
      competition_unpublish_blocked_after_registration_close:
        "Lomba tidak dapat ditarik setelah pendaftaran ditutup.",
      competition_unpublish_blocked_payment_in_flight:
        "Lomba tidak dapat ditarik selama masih ada bukti transfer yang menunggu verifikasi atau sudah diverifikasi. Verifikasi atau tolak dulu setiap bukti yang menunggu. Lomba dengan transfer yang sudah diverifikasi tidak dapat ditarik.",
      competition_unpublish_blocked_after_start:
        "Lomba yang sudah dimulai dan masih memiliki peserta tidak dapat ditarik. Ubah data lomba sebagai gantinya.",
      competition_unpublish_blocked_trust_removed:
        "Status tepercaya akun Anda dicabut staf, jadi lomba yang sudah terbit tidak dapat Anda tarik. Minta pemilik atau staf lain di institusi ini menariknya, atau hubungi staf Lombakita lewat halaman Kontak.",
    },
    unpublishFailed: "Lomba gagal ditarik. Coba lagi atau hubungi dukungan Lombakita.",
    closedBlocksUnpublish:
      "Pendaftaran sudah ditutup. Lomba tidak dapat ditarik lagi; gunakan keputusan minimum peserta yang tersedia.",
    startedBlocksUnpublish:
      "Lomba sudah dimulai dan pesertanya sudah terdaftar. Menarik publikasi akan membatalkan pendaftaran mereka semua, jadi tombol ini terkunci. Untuk memperbaiki informasi yang keliru, ubah lewat halaman edit. Semua peserta akan diberi tahu.",
    frozenMessage: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
    freezeBannerTitle: ORGANIZER_FREEZE_BANNER_TITLE,
    freezeBannerBody: ORGANIZER_FREEZE_BANNER_BODY,
    staffDecidesBy: "Staf memutuskan paling lambat",
    guidelineLead: "Pedoman:",
    staffNoteLead: "Catatan staf:",
    duringCheckLink: COMPETITION_PAGE_WORDS.id.underReviewHelpLink,
    underReviewListLabel: COMPETITION_UNDER_REVIEW_LIST_LABEL,
    dateCheckTitle: DATE_CHECK_BANNER_TITLE,
    dateCheckBody: DATE_CHECK_BANNER_BODY,
    showAgainButton: "Tampilkan lagi",
    shownAgain: "Lomba tampil lagi di daftar.",
    showAgainRefusals: {
      competition_dates_still_passed:
        "Batas pendaftaran masih terlewat. Majukan dulu batas pendaftaran.",
      competition_not_waiting_for_date_check:
        "Lomba ini tidak sedang menunggu untuk ditampilkan lagi.",
    },
    showAgainFailed: "Lomba gagal ditampilkan lagi. Coba lagi.",
    resultsWait: "Semua hasil dapat diterbitkan sekaligus setelah acara berakhir.",
    resultsWaitUntil: (eventEndText) =>
      `Semua hasil dapat diterbitkan sekaligus setelah acara berakhir pada ${eventEndText}.`,
  },
  en: {
    reasons: {
      forbidden: "Only an owner or staff member of the institution can publish competitions.",
      competition_invalid_transition: "Only a draft competition can be published.",
      institution_suspended:
        "This institution is suspended by Lombakita staff. The competition cannot be published.",
      competition_publish_validation_failed: "The competition details are incomplete or not valid.",
      competition_organizer_contact_missing:
        "Add at least one committee contact before you publish.",
      competition_audience_missing:
        "Who this competition is for is not filled in yet. Choose at least one option under “For” in the “Eligibility” section.",
      competition_institution_not_verified:
        "Only a verified institution can publish a paid competition.",
      competition_institution_name_check_pending: `Staff are checking the institution name before its first paid competition goes live. ${HOST_CHECK_WAIT_EN}`,
      fee_rule_not_in_force: SERVICE_FEE_WORDS.en.publish.noRate,
    },
    reasonLinks: {
      contacts: "Add committee contacts",
      audience: "Fill in “For”",
      verification: "Request verification",
    },
    refusalFallback: "Could not publish the competition. Try again or contact Lombakita support.",
    publishButton: "Publish",
    sendForCheckButton: SEND_FOR_CHECK_EN,
    beingCheckedButton: COMPETITION_PAGE_WORDS.en.underReviewTitle,
    neededFirstNote: `Staff check your first competition before it goes live. ${HOST_CHECK_WAIT_EN}`,
    neededTrustRemovedNote: `Staff check your competition before it goes live. ${HOST_CHECK_WAIT_EN}`,
    pendingNote: `Lombakita staff are checking this competition. ${HOST_CHECK_WAIT_EN}`,
    otherDraftPending: (competitionTitle) =>
      competitionTitle === undefined
        ? "Staff are still checking another competition of yours. Wait for the result before you send another competition."
        : `Staff are still checking the competition "${competitionTitle}". Wait for the result before you send another competition.`,
    turnedDownNote: (guidelineText, staffNote) =>
      `Cannot go live yet. Guideline: ${guidelineText} Staff note: ${staffNote} Fix the draft, then send it again in the step “Review and publish”.`,
    hostCheckSent: `Competition sent for a check. ${HOST_CHECK_WAIT_EN}`,
    hostCheckSentWithoutConsent:
      "The fee approval was not saved, because the check was already open. After the check is approved, publish this competition once more.",
    feeTermsChanged:
      "The registration fee or the service fee rate has changed. Reload the page, check the details, then approve again.",
    validationFailed: "The competition details are incomplete",
    competitionNotFound: COMPETITION_ACTION_WORDS.en.save.competitionNotFound,
    changedSinceSeen: (partNames, whereToRead) =>
      `${partNames === null ? "The competition details" : partNames} changed after you opened this page. The competition is still a draft. ${AFTER_CHANGE_EN[whereToRead]}`,
    statusChanged: "The competition status has changed. Reload the page, then try again.",
    contactMissing:
      "Add your name and mobile number to your profile before you send the competition.",
    published: "Competition published.",
    unpublished: "The competition is a draft again and all registrations are canceled.",
    unpublishDialog: {
      title: "Unpublish this competition?",
      body: (competitionTitle) =>
        `Unpublishing turns this competition back into a draft and removes it from the public list. All registrations for “${competitionTitle}” are canceled, all teams are disbanded and every participant is notified. If the competition is published again, the canceled registrations do not come back.`,
      confirm: "Unpublish",
    },
    unpublishRefusals: {
      competition_not_found: COMPETITION_ACTION_WORDS.en.save.competitionNotFound,
      forbidden: "Only an owner or staff member of the institution can unpublish the competition.",
      competition_invalid_transition:
        "The competition status has changed. Reload the page, then try again.",
      competition_already_cancelled: "This competition is already canceled.",
      competition_frozen:
        "Staff are checking this competition. Changes can be made after the check is finished.",
      competition_unpublish_blocked_after_registration_close:
        "A competition cannot be unpublished after registration closes.",
      competition_unpublish_blocked_payment_in_flight:
        "The competition cannot be unpublished while a proof of transfer is waiting for verification or is already verified. First verify or reject every proof that is waiting. A competition with a verified transfer cannot be unpublished.",
      competition_unpublish_blocked_after_start:
        "A competition that has started and still has participants cannot be unpublished. Change the competition details instead.",
      competition_unpublish_blocked_trust_removed:
        "Staff removed the trusted status of your account, so you cannot unpublish a published competition. Ask another owner or staff member of this institution to unpublish it, or contact Lombakita staff through the Contact page.",
    },
    unpublishFailed: "Could not unpublish the competition. Try again or contact Lombakita support.",
    closedBlocksUnpublish:
      "A registration deadline has passed. The competition can no longer be unpublished. If a decision about the minimum number of participants is still open, make that decision instead.",
    startedBlocksUnpublish:
      "The competition has started and its participants are registered. Unpublishing would cancel all their registrations, so this button is locked. To correct wrong information, change it on the edit page. Participants are notified of most changes, such as a new schedule, location or description.",
    frozenMessage:
      "Staff are checking this competition. Changes can be made after the check is finished.",
    freezeBannerTitle: "Staff are checking this competition",
    freezeBannerBody:
      "Lombakita staff froze this competition. During the check you can only view the data and verify or reject proofs of transfer.",
    staffDecidesBy: "Staff will decide by",
    guidelineLead: "Guideline:",
    staffNoteLead: "Staff note:",
    duringCheckLink: COMPETITION_PAGE_WORDS.en.underReviewHelpLink,
    underReviewListLabel: COMPETITION_PAGE_WORDS.en.underReviewTitle,
    dateCheckTitle: "Update the schedule, then show it again",
    dateCheckBody: `The check is finished, but the registration deadline passed during the check. Move the registration deadline later, then press “${SHOW_AGAIN_EN}” so the competition appears in the list and takes registrations.`,
    showAgainButton: SHOW_AGAIN_EN,
    shownAgain: "The competition is listed again.",
    showAgainRefusals: {
      competition_dates_still_passed:
        "The registration deadline is still in the past. Move the registration deadline later first.",
      competition_not_waiting_for_date_check: "This competition is not waiting to be shown again.",
    },
    showAgainFailed: "Could not show the competition again. Try again.",
    resultsWait: "All results can be published at once after the event ends.",
    resultsWaitUntil: (eventEndText) =>
      `All results can be published at once after the event ends on ${eventEndText}.`,
  },
};
