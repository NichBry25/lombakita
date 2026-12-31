import type { OrganizerActivityKind } from "@/server/async/contracts";
import type { WordsByLanguage } from "../words";
import { EMAIL_WORDS } from "./email-words";
import { PUBLISH_WORDS } from "./publish-words";

type NameProofWords = { name: string; date: string };

// The notices and emails to the people who run an institution or post a repost: the checkmark, the
// trusted status, a checked competition, a repost, a claim and new entries. An inbox row and an
// email read one entry when both say the same. A decision of staff is the act of Lombakita and
// never of an organizer.
type InstitutionNoticeWords = {
  checkmark: {
    granted: { title: string; body: (institutionName: string) => string };
    turnedDown: {
      title: string;
      bodyWithNote: (staffNote: string) => string;
      bodyWithoutNote: string;
    };
    revoked: {
      title: string;
      bodyWithReason: (reason: string) => string;
      bodyWithoutNameProof: (institutionName: string) => string;
    };
    nameChecked: { title: string; body: (institutionName: string) => string };
    nameProofRequested: {
      title: string;
      body: (input: NameProofWords & { staffNote: string }) => string;
    };
    nameProofReminder: { title: string; body: (input: NameProofWords) => string };
    renamedByStaff: {
      title: string;
      body: (input: { name: string; address: string; reason: string }) => string;
    };
    emailPageLine: (address: string) => string;
  };
  trustRemoved: { title: string; body: (reason: string) => string };
  trustRaised: {
    title: string;
    bodyWithoutDraft: string;
    bodyWithDraft: (draftTitle: string) => string;
  };
  hostCheckApproved: {
    title: string;
    publishedBody: (competitionTitle: string) => string;
    paidDraftBody: (competitionTitle: string) => string;
    freeDraftBody: (competitionTitle: string) => string;
    bodyWithoutCompetition: string;
  };
  hostCheckTurnedDown: {
    title: string;
    body: (input: { guidelineText: string; staffNote: string }) => string;
  };
  requestRejected: {
    title: string;
    body: (reason: string, resubmissionAllowed: boolean) => string;
    emailOpening: string;
    emailNextStep: (resubmissionAllowed: boolean) => string;
  };
  repost: {
    takenDown: { title: string; body: (competitionTitle: string, reason: string) => string };
    takedownFinal: { title: string; body: (competitionTitle: string, reason: string) => string };
    takenOver: { title: string; body: (competitionTitle: string) => string };
    claimApprovedTitle: string;
    claimApprovedMoved: (competitionTitle: string) => string;
    claimApprovedTakenDown: (competitionTitle: string) => string;
    claimRefused: {
      title: string;
      body: (competitionTitle: string) => string;
      noteSentence: (staffNote: string) => string;
    };
    claimDisputed: { title: string; body: (competitionTitle: string) => string };
    claimOverturned: { title: string; body: (competitionTitle: string) => string };
    emailPosterLine: (address: string) => string;
    emailClaimantLine: (address: string) => string;
  };
  organizerActivity: {
    newItems: Record<OrganizerActivityKind, (count: number) => string>;
    body: (competitionTitle: string) => string;
  };
};

const ID_PAID_PUBLISH_BLOCKED =
  "Lomba berbayar baru tidak dapat diterbitkan sampai centang didapat lagi.";
const EN_PAID_PUBLISH_BLOCKED =
  "New paid competitions cannot be published until the checkmark is earned again.";

const englishCount = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

export const INSTITUTION_NOTICE_WORDS: WordsByLanguage<InstitutionNoticeWords> = {
  id: {
    checkmark: {
      granted: {
        title: "Institusi Anda terverifikasi",
        body: (institutionName) => `${institutionName} kini memiliki centang terverifikasi.`,
      },
      turnedDown: {
        title: "Permintaan centang belum disetujui",
        bodyWithNote: (staffNote) =>
          `${PUBLISH_WORDS.id.staffNoteLead} ${staffNote} Perbaiki lalu kirim lagi.`,
        bodyWithoutNote: "Periksa lagi syarat jalur yang Anda pilih lalu kirim lagi.",
      },
      revoked: {
        title: "Centang institusi dicabut",
        bodyWithReason: (reason) =>
          `${EMAIL_WORDS.id.reasonLine(reason)} ${ID_PAID_PUBLISH_BLOCKED}`,
        bodyWithoutNameProof: (institutionName) =>
          `Bukti nama ${institutionName} tidak kami terima dalam 28 hari. ${ID_PAID_PUBLISH_BLOCKED}`,
      },
      nameChecked: {
        title: "Nama institusi sudah diperiksa",
        body: (institutionName) =>
          `Lomba berbayar ${institutionName} kini dapat diterbitkan. Buka drafnya, lanjutkan ke langkah terakhir, lalu tekan Terbitkan.`,
      },
      nameProofRequested: {
        title: "Buktikan nama institusi Anda",
        body: ({ name, date, staffNote }) =>
          `Staf meminta bukti bahwa ${name} berhak memakai nama ini. ${PUBLISH_WORDS.id.staffNoteLead} ${staffNote} Kirim dokumen sebagai bukti sebelum ${date}. Tanpa bukti, centang dicabut otomatis.`,
      },
      nameProofReminder: {
        title: "Sisa 7 hari untuk bukti nama",
        body: ({ name, date }) =>
          `Kirim dokumen sebagai bukti nama ${name} sebelum ${date}. Tanpa bukti, centang dicabut otomatis.`,
      },
      renamedByStaff: {
        title: "Nama institusi diubah staf",
        body: ({ name, address, reason }) =>
          `Nama: ${name}. Alamat: ${address}. ${EMAIL_WORDS.id.reasonLine(reason)}`,
      },
      emailPageLine: (address) => `Buka halaman centang di ${address}.`,
    },
    trustRemoved: {
      title: "Status tepercaya Anda dicabut",
      body: (reason) =>
        `${EMAIL_WORDS.id.reasonLine(reason)} Lomba yang sudah tayang tetap tayang. Lomba berikutnya diperiksa staf sebelum tayang.`,
    },
    trustRaised: {
      title: "Akun Anda kini penyelenggara tepercaya",
      bodyWithoutDraft: "Anda sekarang dapat menerbitkan lomba dari dasbor penyelenggara.",
      bodyWithDraft: (draftTitle) =>
        `Anda sekarang dapat menerbitkan lomba. Buka draf "${draftTitle}" lalu tekan Terbitkan.`,
    },
    hostCheckApproved: {
      title: "Lomba Anda lolos pemeriksaan",
      publishedBody: (competitionTitle) =>
        `Akun Anda kini tepercaya dan "${competitionTitle}" sudah tayang.`,
      paidDraftBody: (competitionTitle) =>
        `Akun Anda kini tepercaya. Biaya pendaftaran perlu Anda setujui lagi. Buka draf "${competitionTitle}", periksa rincian biayanya, lalu tekan Terbitkan.`,
      freeDraftBody: (competitionTitle) =>
        `Akun Anda kini tepercaya. Buka draf "${competitionTitle}" lalu tekan Terbitkan.`,
      bodyWithoutCompetition:
        "Akun Anda kini tepercaya. Lomba yang Anda terbitkan langsung tayang.",
    },
    hostCheckTurnedDown: {
      title: "Lomba Anda belum dapat tayang",
      body: ({ guidelineText, staffNote }) =>
        `${PUBLISH_WORDS.id.guidelineLead} ${guidelineText} ${PUBLISH_WORDS.id.staffNoteLead} ${staffNote} Perbaiki draf, lalu kirim lagi di langkah Tinjau dan terbitkan.`,
    },
    requestRejected: {
      title: "Permohonan penyelenggara terverifikasi ditolak",
      body: (reason, resubmissionAllowed) => {
        const nextStep = resubmissionAllowed
          ? "Perbarui data dan dokumen Anda, lalu ajukan ulang."
          : "Akun Anda tidak dapat mengirim permohonan baru.";
        return `${EMAIL_WORDS.id.reasonLine(reason)} ${nextStep}`;
      },
      emailOpening: "Permohonan Anda untuk menjadi penyelenggara terverifikasi ditolak.",
      emailNextStep: (resubmissionAllowed) =>
        resubmissionAllowed
          ? "Perbarui data dan dokumen Anda di dasbor penyelenggara, lalu ajukan ulang."
          : "Akun Anda tidak dapat mengirim permohonan baru. Hubungi tim dukungan jika Anda merasa keputusan ini keliru.",
    },
    repost: {
      takenDown: {
        title: "Repost Anda sudah diturunkan",
        body: (competitionTitle, reason) =>
          `${competitionTitle} tidak lagi tampil di Lombakita. ${EMAIL_WORDS.id.reasonLine(reason)}`,
      },
      takedownFinal: {
        title: "Penurunan repost Anda sekarang final",
        body: (competitionTitle, reason) =>
          `${competitionTitle} sudah diturunkan sebelumnya. Penyelenggaranya meminta info ini diturunkan, jadi repost ini tidak bisa dipulihkan. ${EMAIL_WORDS.id.reasonLine(reason)}`,
      },
      takenOver: {
        title: "Repost Anda sudah diambil alih penyelenggara",
        body: (competitionTitle) =>
          `${competitionTitle} sekarang dikelola penyelenggaranya. Anda tidak bisa mengubahnya lagi.`,
      },
      claimApprovedTitle: "Klaim lomba Anda disetujui",
      claimApprovedMoved: (competitionTitle) =>
        `${competitionTitle} sekarang ada di institusi Anda.`,
      claimApprovedTakenDown: (competitionTitle) =>
        `${competitionTitle} sudah diturunkan dari Lombakita.`,
      claimRefused: {
        title: "Klaim lomba Anda ditolak",
        body: (competitionTitle) => `Staf menolak klaim atas ${competitionTitle}.`,
        noteSentence: (staffNote) => `${PUBLISH_WORDS.id.staffNoteLead} ${staffNote}`,
      },
      claimDisputed: {
        title: "Klaim lomba Anda sedang diperiksa",
        body: (competitionTitle) =>
          `${competitionTitle} juga diklaim pihak lain. Staf akan memeriksa klaim Anda.`,
      },
      claimOverturned: {
        title: "Klaim lomba Anda dibatalkan",
        body: (competitionTitle) => `Staf memutuskan ${competitionTitle} milik pihak lain.`,
      },
      emailPosterLine: (address) => `Lihat repost Anda di ${address}.`,
      emailClaimantLine: (address) => `Lihat pemberitahuan Anda di ${address}.`,
    },
    organizerActivity: {
      newItems: {
        registration: (count) => `${count} pendaftar baru`,
        document: (count) => `${count} dokumen baru`,
        submission: (count) => `${count} karya baru`,
      },
      body: (competitionTitle) => `"${competitionTitle}". Buka halaman peserta untuk melihatnya.`,
    },
  },
  en: {
    checkmark: {
      granted: {
        title: "Your institution is verified",
        body: (institutionName) => `${institutionName} now has the verified checkmark.`,
      },
      turnedDown: {
        title: "Checkmark request not approved yet",
        bodyWithNote: (staffNote) =>
          `${PUBLISH_WORDS.en.staffNoteLead} ${staffNote} Fix your request, then send it again.`,
        bodyWithoutNote: "Check the requirements of the route you chose, then send it again.",
      },
      revoked: {
        title: "Institution checkmark removed",
        bodyWithReason: (reason) =>
          `${EMAIL_WORDS.en.reasonLine(reason)} ${EN_PAID_PUBLISH_BLOCKED}`,
        bodyWithoutNameProof: (institutionName) =>
          `We did not receive a name proof for ${institutionName} within 28 days. ${EN_PAID_PUBLISH_BLOCKED}`,
      },
      nameChecked: {
        title: "Institution name checked",
        body: (institutionName) =>
          `Paid competitions of ${institutionName} can now be published. If you have a paid draft, open it, go to the last step, then press Publish.`,
      },
      nameProofRequested: {
        title: "Prove the name of your institution",
        body: ({ name, date, staffNote }) =>
          `Lombakita staff asked for proof that ${name} has the right to use this name. ${PUBLISH_WORDS.en.staffNoteLead} ${staffNote} Send documents as proof before ${date}. Without proof, the checkmark is removed automatically.`,
      },
      nameProofReminder: {
        title: "7 days left for the name proof",
        body: ({ name, date }) =>
          `Send documents as proof of the name ${name} before ${date}. Without proof, the checkmark is removed automatically.`,
      },
      renamedByStaff: {
        title: "Institution name changed by Lombakita staff",
        body: ({ name, address, reason }) =>
          `Name: ${name}. Address: ${address}. ${EMAIL_WORDS.en.reasonLine(reason)}`,
      },
      emailPageLine: (address) => `Open the checkmark page at ${address}.`,
    },
    trustRemoved: {
      title: "Your trusted status was removed",
      body: (reason) =>
        `${EMAIL_WORDS.en.reasonLine(reason)} Competitions that are live stay live. Lombakita staff check your next competition before it goes live.`,
    },
    trustRaised: {
      title: "Your account is now a trusted organizer",
      bodyWithoutDraft: "You can now publish competitions from the Organizer Dashboard.",
      bodyWithDraft: (draftTitle) =>
        `You can now publish competitions. Open the draft "${draftTitle}", then press Publish.`,
    },
    hostCheckApproved: {
      title: "Your competition passed the check",
      publishedBody: (competitionTitle) =>
        `Your account is now trusted and "${competitionTitle}" is live.`,
      paidDraftBody: (competitionTitle) =>
        `Your account is now trusted. You need to approve the Lombakita service fee again. Open the draft "${competitionTitle}", check the fee details, then press Publish.`,
      freeDraftBody: (competitionTitle) =>
        `Your account is now trusted. Open the draft "${competitionTitle}", then press Publish.`,
      bodyWithoutCompetition:
        "Your account is now trusted. The competitions you publish go live right away.",
    },
    hostCheckTurnedDown: {
      title: "Your competition cannot go live yet",
      body: ({ guidelineText, staffNote }) =>
        `${PUBLISH_WORDS.en.guidelineLead} ${guidelineText} ${PUBLISH_WORDS.en.staffNoteLead} ${staffNote} Fix the draft, then send it again in the step “Review and publish”.`,
    },
    requestRejected: {
      title: "Verified organizer request rejected",
      body: (reason, resubmissionAllowed) => {
        const nextStep = resubmissionAllowed
          ? "Update your details and documents, then send a new request."
          : "Your account cannot send a new request.";
        return `${EMAIL_WORDS.en.reasonLine(reason)} ${nextStep}`;
      },
      emailOpening: "Your request to become a verified organizer was rejected.",
      emailNextStep: (resubmissionAllowed) =>
        resubmissionAllowed
          ? "Update your details and documents in the Organizer Dashboard, then send a new request."
          : "Your account cannot send a new request. Contact Lombakita staff through the Contact page if you think this decision is a mistake.",
    },
    repost: {
      takenDown: {
        title: "Your repost has been taken down",
        body: (competitionTitle, reason) =>
          `${competitionTitle} is no longer shown on Lombakita. ${EMAIL_WORDS.en.reasonLine(reason)}`,
      },
      takedownFinal: {
        title: "The takedown of your repost is now final",
        body: (competitionTitle, reason) =>
          `Lombakita staff took down ${competitionTitle} earlier. Its organizer has now also asked for the takedown, so this repost cannot be restored. ${EMAIL_WORDS.en.reasonLine(reason)}`,
      },
      takenOver: {
        title: "The organizer has taken over your repost",
        body: (competitionTitle) =>
          `${competitionTitle} is now managed by its organizer. You can no longer change it.`,
      },
      claimApprovedTitle: "Your competition claim was approved",
      claimApprovedMoved: (competitionTitle) => `${competitionTitle} is now in your institution.`,
      claimApprovedTakenDown: (competitionTitle) =>
        `${competitionTitle} has been taken down from Lombakita.`,
      claimRefused: {
        title: "Your competition claim was rejected",
        body: (competitionTitle) => `Lombakita staff rejected your claim to ${competitionTitle}.`,
        noteSentence: (staffNote) => `${PUBLISH_WORDS.en.staffNoteLead} ${staffNote}`,
      },
      claimDisputed: {
        title: "Your competition claim is being checked",
        body: (competitionTitle) =>
          `${competitionTitle} is also claimed by another party. Lombakita staff will check your claim.`,
      },
      claimOverturned: {
        title: "Your competition claim was canceled",
        body: (competitionTitle) =>
          `Lombakita staff decided that ${competitionTitle} belongs to another party.`,
      },
      emailPosterLine: (address) => `See your reposts at ${address}.`,
      emailClaimantLine: (address) => `See your notices at ${address}.`,
    },
    organizerActivity: {
      newItems: {
        registration: (count) =>
          englishCount(count, "new registered participant", "new registered participants"),
        document: (count) => englishCount(count, "new document", "new documents"),
        submission: (count) => englishCount(count, "new submission", "new submissions"),
      },
      body: (competitionTitle) =>
        `"${competitionTitle}". Open the participants page to take a look.`,
    },
  },
};
