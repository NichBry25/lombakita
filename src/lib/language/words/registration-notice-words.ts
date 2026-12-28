import type {
  RegistrationCancelledPayload,
  RegistrationDocumentReviewedPayload,
} from "@/server/async/contracts";
import type { WordsByLanguage } from "../words";
import { CANDIDATE_DASHBOARD_WORDS } from "./candidate-dashboard-words";
import { DOCUMENT_REQUEST_WORDS } from "./document-request-words";
import { EMAIL_WORDS } from "./email-words";
import { ORGANIZER_DOCUMENT_WORDS } from "./organizer-document-words";

type RegistrationKind = RegistrationCancelledPayload["registrationType"];
type DocumentVerdict = RegistrationDocumentReviewedPayload["outcome"];

type Notice = { title: string; body: (competitionTitle: string) => string };

// The notices about a registration. An email reads its title or a sentence from `inbox` when both
// say the same, and `email` holds what only an email says.
type RegistrationNoticeWords = {
  inbox: {
    confirmed: Notice & {
      bodyWithGroupLinks: (body: string, groupLinks: string) => string;
    };
    canceled: Notice;
    submissionReceived: {
      title: string;
      individualBody: (fileName: string, competitionTitle: string) => string;
      teamBody: (input: {
        teamName: string;
        fileName: string;
        uploaderName: string;
        competitionTitle: string;
      }) => string;
    };
    resultAnnounced: Notice;
    resultUpdated: Notice;
    documentRequest: {
      title: (competitionTitle: string, documentCount: number) => string;
      body: (input: { institutionName: string; documentTitle: string; due: string }) => string;
      listBody: (input: {
        institutionName: string;
        titleList: string;
        documentCount: number;
        due: string;
      }) => string;
    };
    documentVerdict: {
      titles: Record<DocumentVerdict, (competitionTitle: string) => string>;
      acceptedBody: (documentTitle: string) => string;
      notAcceptedBody: (input: {
        documentTitle: string;
        reviewNote: string | null;
        mayUploadAgain: boolean;
      }) => string;
    };
    participantRemoved: {
      title: string;
      emailSubject: (competitionTitle: string) => string;
      reasonParagraph: (competitionTitle: string, reason: string) => string;
      payerRefund: string;
    };
    removalUndone: {
      title: string;
      emailSubject: (competitionTitle: string) => string;
      body: (competitionTitle: string) => string;
    };
  };
  email: {
    confirmed: {
      subject: (competitionTitle: string) => string;
      opening: (competitionTitle: string) => string;
      kindLine: (kind: RegistrationKind) => string;
      dateLine: (date: string) => string;
      followLine: (address: string) => string;
    };
    canceled: {
      subject: (competitionTitle: string) => string;
      opening: (kind: RegistrationKind, competitionTitle: string) => string;
      otherCompetitionsLine: (address: string) => string;
    };
    submissionReceived: { subject: (competitionTitle: string) => string };
    resultPublished: {
      subject: (competitionTitle: string) => string;
      checkLine: (address: string) => string;
    };
    documentRequest: {
      opening: (institutionName: string, competitionTitle: string) => string;
      documentLine: (documentTitle: string) => string;
      deadlineLine: (deadline: string) => string;
      staysActive: string;
    };
    documentList: {
      opening: (institutionName: string, competitionTitle: string, documentCount: number) => string;
      documentsLead: (documentCount: number) => string;
      uploadDeadlineLine: (deadline: string) => string;
    };
    documentVerdict: {
      uploadAgainOpening: (documentTitle: string) => string;
      newDeadlineLine: (deadline: string) => string;
      rejectedOpening: (documentTitle: string) => string;
    };
  };
};

export const REGISTRATION_NOTICE_WORDS: WordsByLanguage<RegistrationNoticeWords> = {
  id: {
    inbox: {
      confirmed: {
        title: CANDIDATE_DASHBOARD_WORDS.id.activity.registrationConfirmed,
        body: (competitionTitle) =>
          `Pendaftaran Anda untuk lomba "${competitionTitle}" telah dikonfirmasi.`,
        bodyWithGroupLinks: (body, groupLinks) =>
          `${body} ${EMAIL_WORDS.id.groupLinksLead} ${groupLinks}`,
      },
      canceled: {
        title: CANDIDATE_DASHBOARD_WORDS.id.activity.registrationCanceled,
        body: (competitionTitle) =>
          `Pendaftaran Anda untuk lomba "${competitionTitle}" telah dibatalkan.`,
      },
      submissionReceived: {
        title: "Karya diterima",
        individualBody: (fileName, competitionTitle) =>
          `Karya Anda diterima: ${fileName} untuk lomba "${competitionTitle}".`,
        teamBody: ({ teamName, fileName, uploaderName, competitionTitle }) =>
          `Karya ${teamName} diterima: ${fileName} (diunggah ${uploaderName}) untuk lomba "${competitionTitle}".`,
      },
      resultAnnounced: {
        title: "Hasil diumumkan",
        body: (competitionTitle) => `Hasil lomba "${competitionTitle}" telah diumumkan.`,
      },
      resultUpdated: {
        title: "Hasil diperbarui",
        body: (competitionTitle) => `Hasil lomba "${competitionTitle}" diperbarui.`,
      },
      documentRequest: {
        title: (competitionTitle) => `Dokumen diminta untuk ${competitionTitle}`,
        body: ({ institutionName, documentTitle, due }) =>
          `${institutionName} meminta "${documentTitle}" paling lambat ${due}. Pendaftaran Anda tetap aktif.`,
        listBody: ({ institutionName, titleList, due }) =>
          `${institutionName} meminta dokumen berikut: ${titleList}. Batas unggah: ${due}.`,
      },
      documentVerdict: {
        titles: {
          accepted: (competitionTitle) => `Dokumen diterima untuk ${competitionTitle}`,
          revision_requested: (competitionTitle) =>
            `Dokumen perlu diunggah ulang untuk ${competitionTitle}`,
          rejected: (competitionTitle) => `Dokumen ditolak untuk ${competitionTitle}`,
        },
        acceptedBody: (documentTitle) => `Dokumen "${documentTitle}" Anda telah diterima.`,
        notAcceptedBody: ({ documentTitle, reviewNote, mayUploadAgain }) => {
          const opening = `Dokumen "${documentTitle}" belum diterima.`;
          const reason = reviewNote ? ` ${EMAIL_WORDS.id.reasonLine(reviewNote)}` : "";
          const uploadAgain = mayUploadAgain ? " Anda dapat mengunggah ulang." : "";
          return `${opening}${reason}${uploadAgain}`;
        },
      },
      participantRemoved: {
        title: "Anda dihapus dari lomba",
        emailSubject: (competitionTitle) => `Anda dihapus dari ${competitionTitle}`,
        reasonParagraph: (competitionTitle, reason) =>
          `Penyelenggara menghapus Anda dari ${competitionTitle}. Alasan: ${reason}`,
        payerRefund:
          "Pembayaran Anda ada pada penyelenggara, bukan pada Lombakita. Hubungi penyelenggara untuk pengembalian dana.",
      },
      removalUndone: {
        title: CANDIDATE_DASHBOARD_WORDS.id.activity.linkedNotices.participant_removal_undone,
        emailSubject: (competitionTitle) => `Penghapusan Anda dari ${competitionTitle} dibatalkan`,
        body: (competitionTitle) =>
          `Penghapusan Anda dari ${competitionTitle} dibatalkan oleh penyelenggara.`,
      },
    },
    email: {
      confirmed: {
        subject: (competitionTitle) => `Pendaftaran Anda berhasil — ${competitionTitle}`,
        opening: (competitionTitle) =>
          `Pendaftaran Anda untuk lomba "${competitionTitle}" telah berhasil.`,
        kindLine: (kind) =>
          `${CANDIDATE_DASHBOARD_WORDS.id.table.kindFilterName}: ${CANDIDATE_DASHBOARD_WORDS.id.table.kindNames[kind]}`,
        dateLine: (date) => `Tanggal daftar: ${date}`,
        followLine: (address) => `Pantau perkembangan lomba Anda di ${address}.`,
      },
      canceled: {
        subject: (competitionTitle) => `Pendaftaran Anda dibatalkan — ${competitionTitle}`,
        opening: (kind, competitionTitle) => {
          const kindName = kind === "team" ? "tim" : "individu";
          return `Pendaftaran ${kindName} Anda untuk lomba "${competitionTitle}" telah dibatalkan.`;
        },
        otherCompetitionsLine: (address) => `Kunjungi ${address} untuk melihat lomba lainnya.`,
      },
      submissionReceived: {
        subject: (competitionTitle) => `Karya diterima - ${competitionTitle}`,
      },
      resultPublished: {
        subject: (competitionTitle) => `Hasil lomba telah diumumkan — ${competitionTitle}`,
        checkLine: (address) => `Cek hasil Anda di ${address}.`,
      },
      documentRequest: {
        opening: (institutionName, competitionTitle) =>
          `${institutionName} meminta dokumen untuk pendaftaran Anda di ${competitionTitle}.`,
        documentLine: (documentTitle) =>
          `${ORGANIZER_DOCUMENT_WORDS.id.titleLabel}: ${documentTitle}`,
        deadlineLine: (deadline) => `${DOCUMENT_REQUEST_WORDS.id.deadlineColumn}: ${deadline}`,
        staysActive: "Pendaftaran Anda tetap aktif selama proses ini.",
      },
      documentList: {
        opening: (institutionName, competitionTitle) =>
          `${institutionName} meminta dokumen untuk pendaftaran Anda di ${competitionTitle}.`,
        documentsLead: () => "Dokumen yang diminta:",
        uploadDeadlineLine: (deadline) => `Batas unggah: ${deadline}`,
      },
      documentVerdict: {
        uploadAgainOpening: (documentTitle) =>
          `Dokumen "${documentTitle}" Anda belum dapat diterima dan perlu diunggah ulang.`,
        newDeadlineLine: (deadline) => `Batas waktu baru: ${deadline}`,
        rejectedOpening: (documentTitle) => `Dokumen "${documentTitle}" Anda ditolak.`,
      },
    },
  },
  en: {
    inbox: {
      confirmed: {
        title: CANDIDATE_DASHBOARD_WORDS.en.activity.registrationConfirmed,
        body: (competitionTitle) =>
          `Your registration for the competition "${competitionTitle}" has been confirmed.`,
        bodyWithGroupLinks: (body, groupLinks) =>
          `${body} ${EMAIL_WORDS.en.groupLinksLead} ${groupLinks}`,
      },
      canceled: {
        title: CANDIDATE_DASHBOARD_WORDS.en.activity.registrationCanceled,
        body: (competitionTitle) =>
          `Your registration for the competition "${competitionTitle}" has been canceled.`,
      },
      submissionReceived: {
        title: "Submission received",
        individualBody: (fileName, competitionTitle) =>
          `Your submission was received: ${fileName} for the competition "${competitionTitle}".`,
        teamBody: ({ teamName, fileName, uploaderName, competitionTitle }) =>
          `The submission of the team ${teamName} was received: ${fileName} (uploaded by ${uploaderName}) for the competition "${competitionTitle}".`,
      },
      resultAnnounced: {
        title: "Results announced",
        body: (competitionTitle) =>
          `The results of the competition "${competitionTitle}" have been announced.`,
      },
      resultUpdated: {
        title: "Results updated",
        body: (competitionTitle) =>
          `The results of the competition "${competitionTitle}" have been updated.`,
      },
      documentRequest: {
        title: (competitionTitle, documentCount) =>
          documentCount === 1
            ? `Document requested for ${competitionTitle}`
            : `Documents requested for ${competitionTitle}`,
        body: ({ institutionName, documentTitle, due }) =>
          `${institutionName} asks for "${documentTitle}" by ${due}. Your registration stays active.`,
        listBody: ({ institutionName, titleList, documentCount, due }) => {
          const asked = documentCount === 1 ? "this document" : "these documents";
          return `${institutionName} asks for ${asked}: ${titleList}. Upload deadline: ${due}.`;
        },
      },
      documentVerdict: {
        titles: {
          accepted: (competitionTitle) => `Document accepted for ${competitionTitle}`,
          revision_requested: (competitionTitle) =>
            `Upload your document again for ${competitionTitle}`,
          rejected: (competitionTitle) => `Document rejected for ${competitionTitle}`,
        },
        acceptedBody: (documentTitle) => `Your document "${documentTitle}" has been accepted.`,
        notAcceptedBody: ({ documentTitle, reviewNote, mayUploadAgain }) => {
          const opening = `Your document "${documentTitle}" has not been accepted.`;
          const reason = reviewNote ? ` ${EMAIL_WORDS.en.reasonLine(reviewNote)}` : "";
          const uploadAgain = mayUploadAgain ? " You can upload it again." : "";
          return `${opening}${reason}${uploadAgain}`;
        },
      },
      participantRemoved: {
        title: "You were removed from the competition",
        emailSubject: (competitionTitle) => `You were removed from ${competitionTitle}`,
        reasonParagraph: (competitionTitle, reason) =>
          `The organizer removed you from ${competitionTitle}. Reason: ${reason}`,
        payerRefund:
          "If you transferred money, it is with the organizer, not with Lombakita, so contact the organizer for a refund.",
      },
      removalUndone: {
        title: CANDIDATE_DASHBOARD_WORDS.en.activity.linkedNotices.participant_removal_undone,
        emailSubject: (competitionTitle) => `Your removal from ${competitionTitle} was undone`,
        body: (competitionTitle) => `The organizer undid your removal from ${competitionTitle}.`,
      },
    },
    email: {
      confirmed: {
        subject: (competitionTitle) => `Your registration was successful — ${competitionTitle}`,
        opening: (competitionTitle) =>
          `Your registration for the competition "${competitionTitle}" was successful.`,
        kindLine: (kind) =>
          `${CANDIDATE_DASHBOARD_WORDS.en.table.kindFilterName}: ${CANDIDATE_DASHBOARD_WORDS.en.table.kindNames[kind]}`,
        dateLine: (date) => `Registration date: ${date}`,
        followLine: (address) => `Sign in at ${address} to follow the competition.`,
      },
      canceled: {
        subject: (competitionTitle) => `Your registration was canceled — ${competitionTitle}`,
        opening: (kind, competitionTitle) => {
          const kindName = kind === "team" ? "team" : "individual";
          return `Your ${kindName} registration for the competition "${competitionTitle}" has been canceled.`;
        },
        otherCompetitionsLine: (address) => `Visit ${address} to see other competitions.`,
      },
      submissionReceived: {
        subject: (competitionTitle) => `Submission received - ${competitionTitle}`,
      },
      resultPublished: {
        subject: (competitionTitle) => `Competition results announced — ${competitionTitle}`,
        checkLine: (address) => `Check your results at ${address}.`,
      },
      documentRequest: {
        opening: (institutionName, competitionTitle) =>
          `${institutionName} asks for a document for your registration in ${competitionTitle}.`,
        documentLine: (documentTitle) =>
          `${ORGANIZER_DOCUMENT_WORDS.en.titleLabel}: ${documentTitle}`,
        deadlineLine: (deadline) => `${DOCUMENT_REQUEST_WORDS.en.deadlineColumn}: ${deadline}`,
        staysActive: "Your registration stays active during this process.",
      },
      documentList: {
        opening: (institutionName, competitionTitle, documentCount) => {
          const asked = documentCount === 1 ? "a document" : "documents";
          return `${institutionName} asks for ${asked} for your registration in ${competitionTitle}.`;
        },
        documentsLead: (documentCount) =>
          documentCount === 1 ? "Requested document:" : "Requested documents:",
        uploadDeadlineLine: (deadline) => `Upload deadline: ${deadline}`,
      },
      documentVerdict: {
        uploadAgainOpening: (documentTitle) =>
          `Your document "${documentTitle}" cannot be accepted yet and needs to be uploaded again.`,
        newDeadlineLine: (deadline) => `New deadline: ${deadline}`,
        rejectedOpening: (documentTitle) => `Your document "${documentTitle}" was rejected.`,
      },
    },
  },
};
