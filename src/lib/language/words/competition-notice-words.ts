import type {
  RegistrantReminderKind,
  SavedListingDeadlineKind,
  SavedListingReminderKind,
} from "@/server/async/contracts";
import type { ChangeCategory } from "@/server/notifications/competition-change-summary";
import type { WordsByLanguage } from "../words";
import { CANDIDATE_DASHBOARD_WORDS } from "./candidate-dashboard-words";
import { COMPETITION_PARTICIPATION_WORDS } from "./competition-participation-words";
import { PUBLISH_WORDS } from "./publish-words";

// The notices and emails about a changed, moved, canceled or frozen competition and the reminders.
// An inbox row and an email read one entry when both say the same.
type CompetitionNoticeWords = {
  edited: {
    title: string;
    changeNames: Record<ChangeCategory, string>;
    listOfChanges: (names: readonly string[]) => string;
    unnamedChange: string;
    changedLine: (changeList: string) => string;
    inboxBody: (input: {
      competitionTitle: string;
      cabangTitle: string | null;
      changeList: string;
    }) => string;
    emailSubject: (competitionTitle: string) => string;
    emailOpening: (competitionTitle: string) => string;
    emailSomeDetails: string;
    emailCheckLine: (address: string) => string;
  };
  eventStartMoved: {
    title: string;
    body: (competitionTitle: string, start: string) => string;
    emailSubject: (competitionTitle: string) => string;
    emailCheckLine: (address: string) => string;
  };
  canceled: {
    title: string;
    emailSubject: (competitionTitle: string) => string;
    inboxByOrganizerWithReason: (competitionTitle: string, reasonLine: string) => string;
    inboxByOrganizer: (competitionTitle: string) => string;
    emailByOrganizer: (competitionTitle: string) => string;
    // DEC-0130: the transfer went to the organizer's account and Lombakita never held it, so a payer
    // is told who has the money and is promised no refund from the platform.
    payerOfOrganizerCancel: string;
    // Staff found the organizer to be a fraud, so the sentence names Lombakita and tells a payer what
    // Lombakita knows of the money. DEC-0130 points a payer at the organizer and is not used here.
    byLombakita: (competitionTitle: string) => string;
    payerOfFraudCancel: string;
    emailOtherCompetitionsLine: (address: string) => string;
  };
  branchCanceled: {
    title: string;
    emailSubject: (competitionTitle: string) => string;
    body: (categoryTitle: string, competitionTitle: string) => string;
    // DEC-0130: the transfer went to the organizer's account, so the sentence points a payer at the
    // organizer and promises nothing of the platform.
    payerRefund: string;
  };
  freeze: {
    checkFinishedTitle: string;
    organizerFrozen: {
      title: string;
      body: (input: {
        competitionTitle: string;
        guidelineText: string;
        staffNote: string;
        decisionDate: string;
      }) => string;
    };
    organizerFrozenWithSuspension: { title: string; body: (competitionTitle: string) => string };
    organizerLifted: {
      body: (competitionTitle: string, staffNote: string) => string;
      dateCheck: string;
    };
    organizerFraudCanceled: {
      title: string;
      body: (input: {
        competitionTitle: string;
        guidelineText: string;
        staffNote: string;
        otherFrozenTitles: readonly string[];
      }) => string;
    };
    participantsFrozen: { title: string; body: (competitionTitle: string) => string };
    participantsLifted: {
      body: (competitionTitle: string, nextSentence: string) => string;
      scheduleWillChange: string;
      registrationStaysSaved: string;
      paymentDeadlinePassed: string;
    };
    paymentDeadline: (deadline: string) => string;
    emailOpenCompetitionLine: (address: string) => string;
  };
  savedReminder: {
    titles: Record<
      SavedListingDeadlineKind,
      Record<SavedListingReminderKind, (listingTitle: string) => string>
    >;
    closesLine: (date: string) => string;
    branchLine: (branchTitles: readonly string[]) => string;
    organizerLinkLine: string;
  };
  registrantReminder: {
    titles: Record<RegistrantReminderKind, string>;
  };
};

export const COMPETITION_NOTICE_WORDS: WordsByLanguage<CompetitionNoticeWords> = {
  id: {
    edited: {
      title: "Lomba diperbarui",
      changeNames: {
        schedule: "jadwal",
        fee: "biaya",
        participantFormat: "format peserta",
        location: "lokasi",
        title: "judul",
        link: "tautan",
        cancellationPolicy: "kebijakan pembatalan",
        description: "deskripsi",
        minimumParticipants: "minimum peserta",
        prizes: "hadiah",
        city: "kota",
        resultDate: "tanggal hasil",
        groupLinks: "tautan grup",
        other: "lainnya",
      },
      listOfChanges: (names) => names.join(", "),
      unnamedChange: "detail",
      changedLine: (changeList) => `Bagian yang berubah: ${changeList}.`,
      inboxBody: ({ competitionTitle, cabangTitle, changeList }) => {
        const cabangPart = cabangTitle === null ? "" : ` · ${cabangTitle}`;
        const changedLine = COMPETITION_NOTICE_WORDS.id.edited.changedLine(changeList);
        return `"${competitionTitle}"${cabangPart} diperbarui oleh penyelenggara. ${changedLine}`;
      },
      emailSubject: (competitionTitle) => `Lomba diperbarui — ${competitionTitle}`,
      emailOpening: (competitionTitle) =>
        `Lomba "${competitionTitle}" yang Anda daftarkan diperbarui oleh penyelenggara.`,
      emailSomeDetails: "Beberapa detail lomba diperbarui.",
      emailCheckLine: (address) => `Cek perubahannya di ${address}.`,
    },
    eventStartMoved: {
      title: CANDIDATE_DASHBOARD_WORDS.id.activity.linkedNotices.competition_event_start_moved,
      body: (competitionTitle, start) => `Acara ${competitionTitle} sekarang dimulai ${start}.`,
      emailSubject: (competitionTitle) => `Jadwal acara berubah: ${competitionTitle}`,
      emailCheckLine: (address) => `Cek jadwalnya di ${address}.`,
    },
    canceled: {
      title: CANDIDATE_DASHBOARD_WORDS.id.activity.linkedNotices.competition_cancelled,
      emailSubject: (competitionTitle) => `Lomba dibatalkan — ${competitionTitle}`,
      inboxByOrganizerWithReason: (competitionTitle, reasonLine) =>
        `"${competitionTitle}" dibatalkan oleh penyelenggara. ${reasonLine}`,
      inboxByOrganizer: (competitionTitle) =>
        `"${competitionTitle}" yang Anda daftarkan telah dibatalkan oleh penyelenggara.`,
      emailByOrganizer: (competitionTitle) =>
        `Lomba "${competitionTitle}" yang Anda daftarkan telah dibatalkan oleh penyelenggara.`,
      payerOfOrganizerCancel:
        "Jika Anda sudah melakukan transfer, dana tersebut ada di rekening penyelenggara. Hubungi penyelenggara secara langsung untuk pengembaliannya. Ketentuan lengkapnya ada di Syarat & Ketentuan Lombakita.",
      byLombakita: (competitionTitle) =>
        `"${competitionTitle}" dibatalkan oleh Lombakita karena melanggar pedoman lomba.`,
      payerOfFraudCancel:
        "Uang yang Anda transfer masuk ke dalam rekening penyelenggara, tidak ditangani oleh Lombakita. Simpan bukti transfer dan laporkan transfer ini ke bank Anda. Jika Anda butuh bantuan, hubungi staf Lombakita lewat halaman Kontak.",
      emailOtherCompetitionsLine: (address) => `Lihat lomba lainnya di ${address}.`,
    },
    branchCanceled: {
      title: "Cabang lomba dibatalkan",
      emailSubject: (competitionTitle) => `Cabang lomba dibatalkan: ${competitionTitle}`,
      body: (categoryTitle, competitionTitle) =>
        `Cabang "${categoryTitle}" di "${competitionTitle}" dibatalkan oleh penyelenggara. Alasan: ${COMPETITION_PARTICIPATION_WORDS.id.cancellationReason.insufficientParticipants}`,
      payerRefund: "Hubungi penyelenggara untuk pengembalian dana.",
    },
    freeze: {
      checkFinishedTitle: "Pemeriksaan selesai",
      organizerFrozen: {
        title: "Lomba Anda sedang diperiksa",
        body: ({ competitionTitle, guidelineText, staffNote, decisionDate }) =>
          `"${competitionTitle}" dibekukan untuk diperiksa. ${PUBLISH_WORDS.id.guidelineLead} ${guidelineText} ${PUBLISH_WORDS.id.staffNoteLead} ${staffNote} ${PUBLISH_WORDS.id.staffDecidesBy} ${decisionDate}. Selama pemeriksaan Anda tetap dapat memverifikasi atau menolak bukti transfer.`,
      },
      organizerFrozenWithSuspension: {
        title: "Lomba Anda dibekukan",
        body: (competitionTitle) =>
          `"${competitionTitle}" dibekukan karena institusi Anda ditangguhkan. Transfer yang sudah masuk tetap bisa Anda terima atau tolak.`,
      },
      organizerLifted: {
        body: (competitionTitle, staffNote) =>
          `"${competitionTitle}" tidak lagi dibekukan. ${PUBLISH_WORDS.id.staffNoteLead} ${staffNote}`,
        dateCheck: `Batas pendaftaran terlewat selama pemeriksaan. Majukan batas pendaftaran, lalu tekan ${PUBLISH_WORDS.id.showAgainButton}.`,
      },
      organizerFraudCanceled: {
        title: "Lomba Anda dibatalkan",
        body: ({ competitionTitle, guidelineText, staffNote, otherFrozenTitles }) => {
          const quotedTitles = otherFrozenTitles.map((title) => `"${title}"`).join(", ");
          const otherCompetitionsSentence =
            otherFrozenTitles.length > 0
              ? ` Lomba Anda yang lain ikut dibekukan sampai staf memutuskan: ${quotedTitles}.`
              : "";
          return `"${competitionTitle}" dibatalkan oleh staf Lombakita karena penipuan. ${PUBLISH_WORDS.id.guidelineLead} ${guidelineText} ${PUBLISH_WORDS.id.staffNoteLead} ${staffNote} Institusi Anda ditangguhkan.${otherCompetitionsSentence} Jika keberatan, hubungi staf Lombakita lewat halaman kontak.`;
        },
      },
      participantsFrozen: {
        title: "Lomba sedang diperiksa",
        body: (competitionTitle) =>
          `"${competitionTitle}" sedang diperiksa staf Lombakita. Disarankan untuk tidak transfer terlebih dahulu. Pendaftaran Anda tetap tersimpan.`,
      },
      participantsLifted: {
        body: (competitionTitle, nextSentence) =>
          `"${competitionTitle}" selesai diperiksa. ${nextSentence}`,
        scheduleWillChange:
          "Penyelenggara akan memperbarui jadwalnya sebelum pendaftaran dibuka kembali.",
        registrationStaysSaved: "Pendaftaran Anda tetap tersimpan.",
        paymentDeadlinePassed:
          "Ada pembayaran yang batas waktunya sudah lewat, sehingga pendaftaran untuk pembayaran itu akan dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.",
      },
      paymentDeadline: (deadline) => `Anda bisa melanjutkan pembayaran sampai ${deadline} WIB.`,
      emailOpenCompetitionLine: (address) => `Buka lomba Anda di ${address}.`,
    },
    savedReminder: {
      titles: {
        registration_close: {
          three_days: (listingTitle) => `Pendaftaran ${listingTitle} ditutup dalam 3 hari`,
          one_day: (listingTitle) => `Pendaftaran ${listingTitle} ditutup besok`,
        },
        submission_deadline: {
          three_days: (listingTitle) => `Pengumpulan karya ${listingTitle} ditutup dalam 3 hari`,
          one_day: (listingTitle) => `Pengumpulan karya ${listingTitle} ditutup besok`,
        },
      },
      closesLine: (date) => `Ditutup ${date}.`,
      branchLine: (branchTitles) => `Cabang: ${branchTitles.join(", ")}.`,
      organizerLinkLine: "Daftar lewat tautan penyelenggara.",
    },
    registrantReminder: {
      titles: {
        submission_three_days: "Batas pengumpulan karya 3 hari lagi",
        submission_one_day: "Batas pengumpulan karya besok",
        event_start_one_day: "Lomba dimulai besok",
      },
    },
  },
  en: {
    edited: {
      title: "Competition updated",
      changeNames: {
        schedule: "schedule",
        fee: "fee",
        participantFormat: "participant format",
        location: "location",
        title: "title",
        link: "link",
        cancellationPolicy: "cancellation policy",
        description: "description",
        minimumParticipants: "minimum participants",
        prizes: "prizes",
        city: "city",
        resultDate: "result date",
        groupLinks: "group links",
        other: "other details",
      },
      listOfChanges: (names) => {
        if (names.length < 2) return names.join("");
        const leadingNames = names.slice(0, -1).join(", ");
        const lastName = names[names.length - 1];
        return `${leadingNames} and ${lastName}`;
      },
      unnamedChange: "details",
      changedLine: (changeList) => `What changed: ${changeList}.`,
      inboxBody: ({ competitionTitle, cabangTitle, changeList }) => {
        const cabangPart = cabangTitle === null ? "" : ` · ${cabangTitle}`;
        const changedLine = COMPETITION_NOTICE_WORDS.en.edited.changedLine(changeList);
        return `"${competitionTitle}"${cabangPart} was updated by the organizer. ${changedLine}`;
      },
      emailSubject: (competitionTitle) => `Competition updated — ${competitionTitle}`,
      emailOpening: (competitionTitle) =>
        `The competition "${competitionTitle}", which you registered for, was updated by the organizer.`,
      emailSomeDetails: "Some details of the competition were updated.",
      emailCheckLine: (address) => `Check the changes at ${address}.`,
    },
    eventStartMoved: {
      title: CANDIDATE_DASHBOARD_WORDS.en.activity.linkedNotices.competition_event_start_moved,
      body: (competitionTitle, start) => `${competitionTitle} now starts on ${start}.`,
      emailSubject: (competitionTitle) => `Event schedule changed: ${competitionTitle}`,
      emailCheckLine: (address) => `Check the schedule at ${address}.`,
    },
    canceled: {
      title: CANDIDATE_DASHBOARD_WORDS.en.activity.linkedNotices.competition_cancelled,
      emailSubject: (competitionTitle) => `Competition canceled — ${competitionTitle}`,
      inboxByOrganizerWithReason: (competitionTitle, reasonLine) =>
        `"${competitionTitle}" was canceled by the organizer. ${reasonLine}`,
      inboxByOrganizer: (competitionTitle) =>
        `"${competitionTitle}", which you registered for, was canceled by the organizer.`,
      emailByOrganizer: (competitionTitle) =>
        `The competition "${competitionTitle}", which you registered for, was canceled by the organizer.`,
      payerOfOrganizerCancel:
        "If you already made a transfer, the money is in the organizer's account. Contact the organizer directly to get it back. The full terms are in the Lombakita Terms and Conditions.",
      byLombakita: (competitionTitle) =>
        `"${competitionTitle}" was canceled by Lombakita for breaking the competition guidelines.`,
      payerOfFraudCancel:
        "If you transferred money, it went into the organizer's account and is not handled by Lombakita. Keep your proof of transfer and report the transfer to your bank. If you need help, contact Lombakita staff through the Contact page.",
      emailOtherCompetitionsLine: (address) => `See other competitions at ${address}.`,
    },
    branchCanceled: {
      title: "Competition branch canceled",
      emailSubject: (competitionTitle) => `Competition branch canceled: ${competitionTitle}`,
      body: (categoryTitle, competitionTitle) =>
        `The branch "${categoryTitle}" of "${competitionTitle}" was canceled by the organizer. Reason: ${COMPETITION_PARTICIPATION_WORDS.en.cancellationReason.insufficientParticipants}`,
      payerRefund: "If you already made a transfer, contact the organizer for a refund.",
    },
    freeze: {
      checkFinishedTitle: "Check finished",
      organizerFrozen: {
        title: "Your competition is being checked",
        body: ({ competitionTitle, guidelineText, staffNote, decisionDate }) =>
          `"${competitionTitle}" was frozen for a check. ${PUBLISH_WORDS.en.guidelineLead} ${guidelineText} ${PUBLISH_WORDS.en.staffNoteLead} ${staffNote} ${PUBLISH_WORDS.en.staffDecidesBy} ${decisionDate}. If the competition is paid, you can still verify or reject proofs of transfer during the check.`,
      },
      organizerFrozenWithSuspension: {
        title: "Your competition is frozen",
        body: (competitionTitle) =>
          `"${competitionTitle}" is frozen because your institution is suspended. You can still accept or reject transfers already sent.`,
      },
      organizerLifted: {
        body: (competitionTitle, staffNote) =>
          `"${competitionTitle}" is no longer frozen. ${PUBLISH_WORDS.en.staffNoteLead} ${staffNote}`,
        dateCheck: `The registration deadline passed during the check. Move the registration deadline later, then press “${PUBLISH_WORDS.en.showAgainButton}”.`,
      },
      organizerFraudCanceled: {
        title: "Your competition was canceled",
        body: ({ competitionTitle, guidelineText, staffNote, otherFrozenTitles }) => {
          const quotedTitles = otherFrozenTitles.map((title) => `"${title}"`).join(", ");
          const others = otherFrozenTitles.length === 1 ? "competition is" : "competitions are";
          const otherCompetitionsSentence =
            otherFrozenTitles.length > 0
              ? ` Your other ${others} also frozen until staff decide: ${quotedTitles}.`
              : "";
          return `"${competitionTitle}" was canceled by Lombakita staff because of fraud. ${PUBLISH_WORDS.en.guidelineLead} ${guidelineText} ${PUBLISH_WORDS.en.staffNoteLead} ${staffNote} Your institution is suspended.${otherCompetitionsSentence} If you disagree, contact Lombakita staff through the Contact page.`;
        },
      },
      participantsFrozen: {
        title: "Competition being checked",
        body: (competitionTitle) =>
          `"${competitionTitle}" is being checked by Lombakita staff. If you still have a payment to make, we recommend that you do not transfer yet. Your registration or team stays saved.`,
      },
      participantsLifted: {
        body: (competitionTitle, nextSentence) =>
          `The check of "${competitionTitle}" is finished. ${nextSentence}`,
        scheduleWillChange:
          "The organizer will update the schedule before registration opens again.",
        registrationStaysSaved: "Your registration or team stays saved.",
        paymentDeadlinePassed:
          "The deadline of a payment has passed, so the registration for that payment will be canceled automatically. If you already made the transfer, contact the organizer.",
      },
      paymentDeadline: (deadline) => `You can continue your payment until ${deadline} WIB.`,
      emailOpenCompetitionLine: (address) => `Open your competition at ${address}.`,
    },
    savedReminder: {
      titles: {
        registration_close: {
          three_days: (listingTitle) => `Registration for ${listingTitle} closes in 3 days`,
          one_day: (listingTitle) => `Registration for ${listingTitle} closes tomorrow`,
        },
        submission_deadline: {
          three_days: (listingTitle) => `Submissions for ${listingTitle} close in 3 days`,
          one_day: (listingTitle) => `Submissions for ${listingTitle} close tomorrow`,
        },
      },
      closesLine: (date) => `Closes on ${date}.`,
      branchLine: (branchTitles) => {
        const lead = branchTitles.length === 1 ? "Branch" : "Branches";
        return `${lead}: ${branchTitles.join(", ")}.`;
      },
      organizerLinkLine: "Register through the organizer's link.",
    },
    registrantReminder: {
      titles: {
        submission_three_days: "Submission deadline in 3 days",
        submission_one_day: "Submission deadline tomorrow",
        event_start_one_day: "Competition starts tomorrow",
      },
    },
  },
};
