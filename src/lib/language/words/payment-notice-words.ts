import { TEAM_MAY_REGISTER_AGAIN_MESSAGE } from "@/lib/finance/registration-cancellation";
import type { PaymentOutcomePayload } from "@/server/async/contracts";
import type { WordsByLanguage } from "../words";
import { SERVICE_FEE_WORDS } from "./service-fee-words";

// The notices and emails about a proof of transfer, the outcome of a payment and a change of the
// service fee. An inbox title and the subject of its email read one entry.
type PaymentNoticeWords = {
  proofSubmitted: {
    title: (competitionTitle: string) => string;
    // The platform never sees the money, so no sentence says that it arrived. Each one says what the
    // sender claims and asks the organizer, whose account statement alone can settle it.
    inboxBody: (senderName: string, amount: string) => string;
    emailOpening: (senderName: string, amount: string, competitionTitle: string) => string;
    emailCompareStatement: string;
    emailReviewLine: (address: string) => string;
  };
  // Finance staff's notice of a payer who may not send a new proof.
  payerBarred: {
    title: (competitionTitle: string) => string;
    rejection: (payerName: string) => string;
    chanceBefore: (deadlineName: string) => string;
    // No time runs while the competition is frozen, so this one names none.
    chanceDuringCheck: string;
    inboxCheckLine: string;
    emailCheckLine: (address: string) => string;
  };
  outcomeTitles: Record<PaymentOutcomePayload["outcome"], (competitionTitle: string) => string>;
  verified: {
    inboxBody: (amount: string) => string;
    emailOpening: (amount: string, competitionTitle: string) => string;
    emailNothingToDo: string;
  };
  rejected: {
    inboxOpening: string;
    emailOpening: (competitionTitle: string) => string;
    uploadNewProof: string;
    inboxNoNewProof: string;
    emailNoNewProof: string;
  };
  // The next step after a rejection or a void, for a notice and for the payer's page. A time is in
  // WIB.
  byNewDeadline: {
    sendNewProofBefore: (deadlineName: string) => string;
    contactStaffBefore: (deadlineName: string) => string;
    sendNewProofAfterCheck: string;
    contactStaffDuringCheck: string;
    newProofTimePassed: string;
    noNewProofTimePassed: string;
  };
  // A void is the act of Lombakita staff and not of the organizer. Both are said, so that the payer
  // does not dispute it with the organizer, who decided nothing.
  voided: {
    inboxOpening: string;
    emailOpening: (competitionTitle: string) => string;
    // Read by a notice whose job holds no deadline field, also to a payer whom the organizer had
    // barred. Such a job cannot tell whether the registration has ended, so the sentence states the
    // condition.
    sendNewProof: string;
  };
  // An expiry has no actor: nobody rejected the payer. The deadline is named as the cause and the
  // organizer is denied, or the payer would appeal to someone who made no decision.
  expired: {
    inboxBody: string;
    emailOpening: (competitionTitle: string) => string;
    emailNobodyDecided: string;
  };
  teamMayRegisterAgain: string;
  feeChange: {
    scheduledTitle: (start: string) => string;
    currentTerms: (terms: string) => string;
    newTerms: (terms: string) => string;
    approveBefore: (start: string) => string;
    approvalScope: (institutionName: string) => string;
    affectedCompetitions: (competitionTitles: readonly string[]) => string;
    approveLinkLine: (competitionTitle: string, address: string) => string;
    canceledTitle: string;
    canceledBody: (start: string) => string;
    feeStays: (terms: string) => string;
    institutionPageLine: (address: string) => string;
  };
};

export const PAYMENT_NOTICE_WORDS: WordsByLanguage<PaymentNoticeWords> = {
  id: {
    proofSubmitted: {
      title: (competitionTitle) => `Bukti transfer baru untuk ${competitionTitle}`,
      inboxBody: (senderName, amount) =>
        `${senderName} mengirim bukti transfer sebesar ${amount}. Tinjau dan beri keputusan.`,
      emailOpening: (senderName, amount, competitionTitle) =>
        `${senderName} mengirim bukti transfer sebesar ${amount} untuk ${competitionTitle}.`,
      emailCompareStatement:
        "Cocokkan dengan mutasi rekening lembaga Anda sebelum memberi keputusan. Dana peserta masuk langsung ke rekening Anda, bukan ke Lombakita.",
      emailReviewLine: (address) => `Tinjau di ${address}.`,
    },
    payerBarred: {
      title: (competitionTitle) =>
        `Peserta tidak dapat mengirim bukti pembayaran baru untuk ${competitionTitle}`,
      rejection: (payerName) =>
        `Penyelenggara menolak bukti transfer ${payerName} dan tidak mengizinkan bukti baru.`,
      chanceBefore: (deadlineName) =>
        `Hanya tim Lombakita yang dapat memberi kesempatan lagi, sebelum ${deadlineName}.`,
      chanceDuringCheck:
        "Hanya tim Lombakita yang dapat memberi kesempatan lagi. Selama lomba dibekukan, batas waktu tidak berjalan.",
      inboxCheckLine: "Periksa di halaman Pembayaran tertahan.",
      emailCheckLine: (address) => `Periksa di halaman Pembayaran tertahan: ${address}`,
    },
    outcomeTitles: {
      verified: (competitionTitle) => `Pembayaran diverifikasi untuk ${competitionTitle}`,
      rejected: (competitionTitle) => `Bukti transfer ditolak untuk ${competitionTitle}`,
      voided: (competitionTitle) => `Bukti transfer dibatalkan untuk ${competitionTitle}`,
      expired: (competitionTitle) => `Pendaftaran dibatalkan otomatis untuk ${competitionTitle}`,
    },
    verified: {
      inboxBody: (amount) =>
        `Penyelenggara telah memverifikasi pembayaran sebesar ${amount}. Pendaftaran Anda aktif.`,
      emailOpening: (amount, competitionTitle) =>
        `Penyelenggara telah memverifikasi pembayaran sebesar ${amount} untuk ${competitionTitle}.`,
      emailNothingToDo: "Pendaftaran Anda aktif. Tidak ada tindakan lain yang diperlukan.",
    },
    rejected: {
      inboxOpening: "Penyelenggara menolak bukti transfer Anda.",
      emailOpening: (competitionTitle) =>
        `Bukti transfer Anda untuk ${competitionTitle} ditolak oleh penyelenggara.`,
      uploadNewProof: "Unggah bukti transfer yang baru sebelum batas waktu pembayaran.",
      inboxNoNewProof:
        "Anda tidak dapat mengirim bukti baru. Hubungi penyelenggara sebelum batas waktu.",
      emailNoNewProof:
        "Anda tidak dapat mengirim bukti baru. Hubungi penyelenggara sebelum batas waktu. Jika terlewat, pendaftaran dibatalkan secara otomatis.",
    },
    byNewDeadline: {
      sendNewProofBefore: (deadlineName) =>
        `Kirim bukti transfer baru sebelum ${deadlineName}. Jika terlewat, pendaftaran dibatalkan secara otomatis.`,
      contactStaffBefore: (deadlineName) =>
        `Anda tidak dapat mengirim bukti baru. Hanya tim Lombakita yang dapat memberi kesempatan lagi. Jika Anda sudah mentransfer, hubungi tim Lombakita lewat halaman Kontak sebelum ${deadlineName}. Jika terlewat, pendaftaran dibatalkan secara otomatis.`,
      sendNewProofAfterCheck:
        "Lomba ini sedang diperiksa staf Lombakita, sehingga bukti baru belum dapat dikirim. Disarankan untuk tidak transfer terlebih dahulu. Setelah pemeriksaan selesai, lihat batas waktunya di halaman pendaftaran Anda.",
      contactStaffDuringCheck:
        "Anda tidak dapat mengirim bukti baru. Hanya tim Lombakita yang dapat memberi kesempatan lagi. Jika Anda sudah mentransfer, hubungi tim Lombakita lewat halaman Kontak.",
      newProofTimePassed:
        "Batas waktu untuk mengirim bukti baru sudah lewat. Jika belum ada bukti baru, pendaftaran dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.",
      noNewProofTimePassed:
        "Anda tidak dapat mengirim bukti baru. Batas waktunya sudah lewat, sehingga pendaftaran dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.",
    },
    voided: {
      inboxOpening: "Tim Lombakita membatalkan bukti transfer Anda, bukan penyelenggara.",
      emailOpening: (competitionTitle) =>
        `Tim Lombakita membatalkan bukti transfer Anda untuk ${competitionTitle}. Pembatalan ini bukan keputusan penyelenggara.`,
      sendNewProof:
        "Selama pendaftaran Anda masih aktif, Anda punya waktu paling sedikit 24 jam untuk mengirim bukti transfer baru.",
    },
    expired: {
      inboxBody:
        "Batas waktu pembayaran telah lewat, sehingga pendaftaran Anda dibatalkan secara otomatis. Ini bukan keputusan penyelenggara. Jika Anda sudah melakukan transfer, hubungi penyelenggara.",
      emailOpening: (competitionTitle) =>
        `Batas waktu pembayaran untuk ${competitionTitle} telah lewat, sehingga pendaftaran Anda dibatalkan secara otomatis.`,
      emailNobodyDecided:
        "Pembatalan ini tidak dilakukan oleh penyelenggara dan bukan atas permintaan Anda. Jika Anda sudah melakukan transfer, hubungi penyelenggara.",
    },
    teamMayRegisterAgain: TEAM_MAY_REGISTER_AGAIN_MESSAGE,
    feeChange: {
      scheduledTitle: SERVICE_FEE_WORDS.id.banner.changesFrom,
      currentTerms: SERVICE_FEE_WORDS.id.banner.currentTerms,
      newTerms: SERVICE_FEE_WORDS.id.banner.newTerms,
      approveBefore: SERVICE_FEE_WORDS.id.banner.approveBefore,
      approvalScope: SERVICE_FEE_WORDS.id.banner.scope,
      affectedCompetitions: (competitionTitles) =>
        `Lomba yang terdampak: ${competitionTitles.join(", ")}.`,
      approveLinkLine: (competitionTitle, address) =>
        `Buka lomba ${competitionTitle} untuk menyetujui: ${address}`,
      canceledTitle: "Perubahan biaya layanan Lombakita dibatalkan",
      canceledBody: (start) => `Biaya baru yang dijadwalkan mulai ${start} tidak jadi berlaku.`,
      feeStays: (terms) => `Biaya tetap ${terms}.`,
      institutionPageLine: (address) => `Buka halaman lembaga di ${address}.`,
    },
  },
  en: {
    proofSubmitted: {
      title: (competitionTitle) => `New proof of transfer for ${competitionTitle}`,
      inboxBody: (senderName, amount) =>
        `${senderName} sent a proof of transfer of ${amount}. Review it, then verify or reject it.`,
      emailOpening: (senderName, amount, competitionTitle) =>
        `${senderName} sent a proof of transfer of ${amount} for ${competitionTitle}.`,
      emailCompareStatement:
        "Compare it with your institution's account statement before you decide. Participants' money goes straight into your institution's account, not to Lombakita.",
      emailReviewLine: (address) => `Review it at ${address}.`,
    },
    payerBarred: {
      title: (competitionTitle) =>
        `A participant cannot send a new proof of payment for ${competitionTitle}`,
      rejection: (payerName) =>
        `The organizer rejected ${payerName}'s proof of transfer and does not allow a new one.`,
      chanceBefore: (deadlineName) =>
        `Only Lombakita staff can give another chance, before ${deadlineName}.`,
      chanceDuringCheck:
        "Only Lombakita staff can give another chance. While the competition is frozen, the deadline does not run.",
      inboxCheckLine: "Check it on the Payments on hold page.",
      emailCheckLine: (address) => `Check it on the Payments on hold page: ${address}`,
    },
    outcomeTitles: {
      verified: (competitionTitle) => `Payment verified for ${competitionTitle}`,
      rejected: (competitionTitle) => `Proof of transfer rejected for ${competitionTitle}`,
      voided: (competitionTitle) => `Proof of transfer canceled for ${competitionTitle}`,
      expired: (competitionTitle) => `Registration canceled automatically for ${competitionTitle}`,
    },
    verified: {
      inboxBody: (amount) =>
        `The organizer has verified the payment of ${amount}. Your registration is active.`,
      emailOpening: (amount, competitionTitle) =>
        `The organizer has verified the payment of ${amount} for ${competitionTitle}.`,
      emailNothingToDo: "Your registration is active. You do not need to do anything else.",
    },
    rejected: {
      inboxOpening: "The organizer rejected the proof of transfer for your registration.",
      emailOpening: (competitionTitle) =>
        `The organizer rejected the proof of transfer for your registration in ${competitionTitle}.`,
      uploadNewProof: "Upload a new proof of transfer before the payment deadline.",
      inboxNoNewProof: "You cannot send a new proof. Contact the organizer before the deadline.",
      emailNoNewProof:
        "You cannot send a new proof. Contact the organizer before the deadline. If it passes, the registration is canceled automatically.",
    },
    byNewDeadline: {
      sendNewProofBefore: (deadlineName) =>
        `Send a new proof of transfer before ${deadlineName}. If this time passes, the registration is canceled automatically.`,
      contactStaffBefore: (deadlineName) =>
        `You cannot send a new proof. Only Lombakita staff can give you another chance. If you already made the transfer, contact Lombakita staff through the Contact page before ${deadlineName}. If this time passes, the registration is canceled automatically.`,
      sendNewProofAfterCheck:
        "Lombakita staff are checking this competition, so no new proof can be sent yet. We recommend that you do not transfer yet. When the check is finished, see the deadline on your registration page.",
      contactStaffDuringCheck:
        "You cannot send a new proof. Only Lombakita staff can give you another chance. If you already made the transfer, contact Lombakita staff through the Contact page.",
      newProofTimePassed:
        "The time to send a new proof has passed. If no new proof has been sent, the registration is canceled automatically. If you already made the transfer, contact the organizer.",
      noNewProofTimePassed:
        "You cannot send a new proof. The deadline has passed, so the registration is canceled automatically. If you already made the transfer, contact the organizer.",
    },
    voided: {
      inboxOpening:
        "Lombakita staff, not the organizer, canceled the proof of transfer for your registration.",
      emailOpening: (competitionTitle) =>
        `Lombakita staff canceled the proof of transfer for your registration in ${competitionTitle}. This was not a decision by the organizer.`,
      sendNewProof:
        "As long as your registration is active, you have at least 24 hours to send a new proof of transfer.",
    },
    expired: {
      inboxBody:
        "The payment deadline has passed, so your registration was canceled automatically. This is not a decision by the organizer. If you already made the transfer, contact the organizer.",
      emailOpening: (competitionTitle) =>
        `The payment deadline for ${competitionTitle} has passed, so your registration was canceled automatically.`,
      emailNobodyDecided:
        "The organizer did not cancel it, and it was not canceled at your request. If you already made the transfer, contact the organizer.",
    },
    teamMayRegisterAgain: "The team can register again while registration is still open.",
    feeChange: {
      scheduledTitle: SERVICE_FEE_WORDS.en.banner.changesFrom,
      currentTerms: SERVICE_FEE_WORDS.en.banner.currentTerms,
      newTerms: SERVICE_FEE_WORDS.en.banner.newTerms,
      approveBefore: SERVICE_FEE_WORDS.en.banner.approveBefore,
      approvalScope: SERVICE_FEE_WORDS.en.banner.scope,
      affectedCompetitions: (competitionTitles) => {
        const lead = competitionTitles.length === 1 ? "competition" : "competitions";
        return `Affected ${lead}: ${competitionTitles.join(", ")}.`;
      },
      approveLinkLine: (competitionTitle, address) =>
        `Open the competition ${competitionTitle} to approve the new fee: ${address}`,
      canceledTitle: "The change of the Lombakita service fee was canceled",
      canceledBody: (start) => `The new fee scheduled to start on ${start} will not take effect.`,
      feeStays: (terms) => `The fee stays at ${terms}.`,
      institutionPageLine: (address) => `Open the institution page at ${address}.`,
    },
  },
};
