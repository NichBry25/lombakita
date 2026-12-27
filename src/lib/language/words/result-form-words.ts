import { REVIEW_STATUS_LABELS } from "@/app/institution/[institutionSlug]/(workspace)/competitions/[competitionSlug]/participants/review-status-labels";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { ENTRANT_RESULT_MESSAGE, OWN_RESULT_MESSAGE } from "@/lib/errors/error-copy";
import type { CompetitionRegistrationReviewStatus } from "@/server/db/schema";
import type { ResultErrorCode } from "@/server/participants/result-service";
import type { ReviewErrorCode } from "@/server/participants/review-service";
import type { WordsByLanguage } from "../words";
import { AUDIT_LOG_WORDS } from "./audit-log-words";
import { DOCUMENT_REQUEST_WORDS } from "./document-request-words";
import { HOST_IS_ENTRANT_WORDS } from "./host-is-entrant-words";
import { PUBLISH_WORDS } from "./publish-words";
import { SUBMISSION_WORDS } from "./submission-words";

type ResultRefusalCode = Extract<
  ResultErrorCode,
  | "result_registration_not_found"
  | "result_registration_cancelled"
  | "result_competition_cancelled"
  | "result_already_published"
  | "result_label_required"
  | "result_own_place"
  | "result_actor_is_entrant"
  | "competition_frozen"
>;

type ReviewRefusalCode = Extract<
  ReviewErrorCode,
  | "review_registration_not_found"
  | "review_invalid_payload"
  | "competition_frozen"
  | "host_is_entrant"
>;

// The result, the internal notes and the submission on the page of one participant.
type ResultFormWords = {
  // The team name follows in an element of its own.
  teamLead: string;
  saveButton: string;
  saveFailed: string;
  saveConnectionFailed: string;
  reviewStatuses: Record<CompetitionRegistrationReviewStatus, string>;
  result: {
    heading: string;
    publishedStatus: string;
    draftStatus: string;
    labelName: string;
    notesName: string;
    memberCount: (count: number) => string;
    publishUpdatesTeam: string;
    unpublishButton: string;
    shownAsWinner: string;
    labelPlaceholder: string;
    labelHint: string;
    winnerCheckbox: string;
    winnerHelp: string;
    publishButton: string;
    savedAsDraft: string;
    published: string;
    publishFailed: string;
    publishConnectionFailed: string;
    unpublished: string;
    unpublishFailed: string;
    unpublishConnectionFailed: string;
    refusals: Record<ResultRefusalCode, string>;
  };
  review: {
    heading: string;
    activeMemberCount: (count: number) => string;
    statusLabel: string;
    internalNotesLabel: string;
    saved: string;
    refusals: Record<ReviewRefusalCode, string>;
  };
  submission: {
    heading: string;
    uploadedStatus: string;
    none: string;
    viewButton: string;
    viewFileName: (fileName: string) => string;
    downloadButton: string;
    downloadFileName: (fileName: string) => string;
    // The time of the upload follows in an element of its own.
    versionUploadedLead: (version: number) => string;
    descriptionHeading: string;
    openFailed: string;
    openConnectionFailed: string;
  };
};

export const RESULT_FORM_WORDS: WordsByLanguage<ResultFormWords> = {
  id: {
    teamLead: "Tim: ",
    saveButton: "Simpan",
    saveFailed: "Gagal menyimpan. Coba lagi.",
    saveConnectionFailed: "Gagal menyimpan: kesalahan jaringan",
    reviewStatuses: REVIEW_STATUS_LABELS,
    result: {
      heading: "Hasil lomba",
      publishedStatus: "Dipublikasikan",
      draftStatus: "Draf",
      labelName: "Label hasil",
      notesName: "Catatan hasil",
      memberCount: (count) => `(${count} anggota)`,
      publishUpdatesTeam: "Menerbitkan akan memperbarui semua anggota tim.",
      unpublishButton: "Batalkan",
      shownAsWinner: "Tampil sebagai pemenang di halaman publik.",
      labelPlaceholder: "cth. Juara 1, Finalis, Winner",
      labelHint: "Wajib diisi sebelum publikasi.",
      winnerCheckbox: "Tampilkan sebagai pemenang di halaman publik",
      winnerHelp: "Label hasil dan nama pemenang akan tampil untuk umum.",
      publishButton: "Terbitkan",
      savedAsDraft: "Tersimpan sebagai draf.",
      published: "Hasil dipublikasikan.",
      publishFailed: "Gagal mempublikasikan. Coba lagi.",
      publishConnectionFailed: "Gagal mempublikasikan: kesalahan jaringan",
      unpublished: "Publikasi dibatalkan. Hasil kembali ke draf.",
      unpublishFailed: "Gagal membatalkan publikasi. Coba lagi.",
      unpublishConnectionFailed: "Gagal membatalkan publikasi: kesalahan jaringan",
      refusals: {
        result_registration_not_found: "Pendaftaran tidak ditemukan.",
        result_registration_cancelled:
          "Pendaftaran ini dibatalkan, jadi hasilnya tidak dapat diterbitkan.",
        result_competition_cancelled:
          "Lomba ini dibatalkan, jadi hasilnya tidak dapat disimpan atau diterbitkan.",
        result_already_published:
          "Hasil sudah diterbitkan. Batalkan publikasi sebelum mengubahnya.",
        result_label_required: "Simpan label hasil sebagai draf sebelum menerbitkan.",
        result_own_place: OWN_RESULT_MESSAGE,
        result_actor_is_entrant: ENTRANT_RESULT_MESSAGE,
        competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
      },
    },
    review: {
      heading: "Catatan",
      activeMemberCount: (count) => `(${count} anggota aktif)`,
      statusLabel: "Status catatan",
      internalNotesLabel: "Catatan internal",
      saved: "Tersimpan.",
      refusals: {
        review_registration_not_found: "Pendaftaran tidak ditemukan.",
        review_invalid_payload:
          "Catatan tidak dapat disimpan. Catatan internal paling banyak 5.000 karakter.",
        competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
        host_is_entrant: HOST_IS_ENTRANT_WORDS.id.notice,
      },
    },
    submission: {
      heading: "Karya peserta",
      uploadedStatus: "Diunggah",
      none: "Peserta ini belum mengunggah karya. Berkasnya akan muncul di sini begitu diunggah.",
      viewButton: DOCUMENT_REQUEST_WORDS.id.viewFile,
      viewFileName: SUBMISSION_WORDS.id.viewFileName,
      downloadButton: "Unduh",
      downloadFileName: (fileName) => `Unduh berkas ${fileName}`,
      versionUploadedLead: (version) => `${SUBMISSION_WORDS.id.versionTerm} ${version} · Diunggah`,
      descriptionHeading: "Deskripsi dari peserta",
      openFailed: DOCUMENT_REQUEST_WORDS.id.openFileFailed,
      openConnectionFailed: DOCUMENT_REQUEST_WORDS.id.openFileConnectionFailed,
    },
  },
  en: {
    teamLead: "Team: ",
    saveButton: "Save",
    saveFailed: "Could not save. Try again.",
    saveConnectionFailed: "Could not save because of a connection problem.",
    reviewStatuses: AUDIT_LOG_WORDS.en.reviewStatuses,
    result: {
      heading: "Competition result",
      publishedStatus: "Published",
      draftStatus: "Draft",
      labelName: "Result label",
      notesName: "Result notes",
      memberCount: (count) => (count === 1 ? "(1 member)" : `(${count} members)`),
      publishUpdatesTeam: "Publishing updates every team member.",
      unpublishButton: "Unpublish",
      shownAsWinner: "Shown as a winner on the public page.",
      labelPlaceholder: "e.g. First place, Finalist, Winner",
      labelHint: "Required before publishing.",
      winnerCheckbox: "Show as a winner on the public page",
      winnerHelp: "The result label and the winner's name will be visible to the public.",
      publishButton: "Publish",
      savedAsDraft: "Saved as a draft.",
      published: "Result published.",
      publishFailed: "Could not publish. Try again.",
      publishConnectionFailed: "Could not publish because of a connection problem.",
      unpublished: "Result unpublished. It is a draft again.",
      unpublishFailed: "Could not unpublish. Try again.",
      unpublishConnectionFailed: "Could not unpublish because of a connection problem.",
      refusals: {
        result_registration_not_found: "The registration was not found.",
        result_registration_cancelled:
          "This registration was canceled, so its result cannot be published.",
        result_competition_cancelled:
          "This competition was canceled, so its result cannot be saved or published.",
        result_already_published: "The result is already published. Unpublish it to change it.",
        result_label_required: "Save the result label as a draft before you publish.",
        result_own_place:
          "You cannot change or publish the result of your own registration. Ask another owner or staff member to do it.",
        result_actor_is_entrant:
          "You are registered for this competition, so you cannot change or publish the results of other participants. Ask another owner or staff member to do it.",
        competition_frozen: PUBLISH_WORDS.en.frozenMessage,
      },
    },
    review: {
      heading: "Notes",
      activeMemberCount: (count) =>
        count === 1 ? "(1 active member)" : `(${count} active members)`,
      statusLabel: "Note status",
      internalNotesLabel: "Internal notes",
      saved: "Saved.",
      refusals: {
        review_registration_not_found: "The registration was not found.",
        review_invalid_payload:
          "The notes cannot be saved. Internal notes can have up to 5,000 characters.",
        competition_frozen: PUBLISH_WORDS.en.frozenMessage,
        host_is_entrant: HOST_IS_ENTRANT_WORDS.en.notice,
      },
    },
    submission: {
      heading: "Participant's submission",
      uploadedStatus: "Uploaded",
      none: "This participant has not uploaded a submission yet. The file will appear here once it is uploaded.",
      viewButton: DOCUMENT_REQUEST_WORDS.en.viewFile,
      viewFileName: SUBMISSION_WORDS.en.viewFileName,
      downloadButton: "Download",
      downloadFileName: (fileName) => `Download file ${fileName}`,
      versionUploadedLead: (version) => `${SUBMISSION_WORDS.en.versionTerm} ${version} · Uploaded`,
      descriptionHeading: "Description from the participant",
      openFailed: DOCUMENT_REQUEST_WORDS.en.openFileFailed,
      openConnectionFailed: DOCUMENT_REQUEST_WORDS.en.openFileConnectionFailed,
    },
  },
};
