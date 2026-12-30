import type { ParticipantRemovalErrorCode } from "@/server/participants/participant-removal-core";
import type { WordsByLanguage } from "../words";
import { HOST_IS_ENTRANT_WORDS } from "./host-is-entrant-words";
import { ORGANIZER_DOCUMENT_WORDS } from "./organizer-document-words";
import { RESULT_FORM_WORDS } from "./result-form-words";

// The removal of a participant by the organizer, and the undo of one.
export type ParticipantRemovalWords = {
  refusals: Record<ParticipantRemovalErrorCode, string>;
  // What a refusal with one of those codes reads. The server writes its sentence in Indonesian only.
  refusalSentence: (pageSentence: string, serverSentence: string | undefined) => string;
  cardHeading: string;
  cardIntro: string;
  removeButton: string;
  removeTeamButton: string;
  dialogTitle: string;
  keepButton: string;
  explanation: (participantName: string) => string;
  scopeLabel: string;
  scopes: Record<"member" | "team", string>;
  // The team name follows in an element of its own.
  teamLead: string;
  teamWarning: string;
  switchedToTeam: string;
  captainLabel: string;
  captainMissing: string;
  reasonLabel: string;
  reasonHelp: string;
  reasonInvalid: string;
  removed: string;
  removeFailed: string;
  connectionFailed: string;
  removedHeading: string;
  // The reason follows.
  removedReasonLead: string;
  undoButton: string;
  undoDialog: { title: string; body: string };
  undone: string;
  undoFailed: string;
};

const REMOVE_TEAM_ID = "Hapus seluruh tim";
const REMOVE_TEAM_EN = "Remove the whole team";

const WHOLE_TEAM_ID = "Seluruh tim";
const WHOLE_TEAM_EN = "Whole team";

const REASON_INVALID_ID = "Tulis alasan penghapusan, paling banyak 1000 karakter.";
const REASON_INVALID_EN = "Write the reason for the removal, up to 1,000 characters.";

const CAPTAIN_MISSING_ID = "Pilih kapten baru dari anggota tim yang tersisa.";
const CAPTAIN_MISSING_EN = "Choose a new captain from the remaining team members.";

export const PARTICIPANT_REMOVAL_WORDS: WordsByLanguage<ParticipantRemovalWords> = {
  id: {
    refusals: {
      participant_removal_invalid_payload: "Permintaan penghapusan peserta tidak valid.",
      participant_removal_reason_invalid: REASON_INVALID_ID,
      participant_removal_not_found: "Peserta tidak ditemukan.",
      participant_removal_closed: "Peserta tidak dapat dihapus setelah acara dimulai.",
      participant_removal_unavailable:
        "Penghapusan peserta tidak tersedia untuk lomba ini saat ini.",
      participant_removal_host_participant:
        "Anda terdaftar sebagai peserta di lomba ini, jadi tidak dapat menghapus peserta.",
      participant_removal_conflict:
        "Data peserta baru saja berubah. Muat ulang halaman lalu coba lagi.",
      participant_removal_undo_unavailable: "Penghapusan ini tidak dapat dibatalkan lagi.",
      payment_transfer_awaiting_review:
        "Periksa bukti transfer peserta ini terlebih dahulu sebelum menghapusnya.",
      team_removal_needs_whole_team:
        "Tim akan kurang dari jumlah minimum anggota. Konfirmasi untuk menghapus seluruh tim.",
      team_removal_captain_payment_open:
        "Selesaikan pembayaran tim terlebih dahulu, atau hapus seluruh tim.",
      team_removal_new_captain_required: CAPTAIN_MISSING_ID,
      team_removal_new_captain_invalid: "Kapten baru harus anggota aktif tim ini.",
      team_removal_new_captain_with_whole_team:
        "Kapten baru tidak dipilih saat seluruh tim dihapus.",
      host_is_entrant: HOST_IS_ENTRANT_WORDS.id.notice,
    },
    refusalSentence: (pageSentence, serverSentence) => serverSentence || pageSentence,
    cardHeading: "Hapus peserta",
    cardIntro:
      "Peserta diberi tahu beserta alasan Anda dan tidak dapat mendaftar lagi. Anda dapat membatalkan penghapusan dalam 24 jam, selama pendaftaran belum ditutup.",
    removeButton: "Hapus",
    removeTeamButton: REMOVE_TEAM_ID,
    dialogTitle: "Hapus peserta ini?",
    keepButton: "Batal",
    explanation: (participantName) =>
      `${participantName} dihapus dari lomba ini dan diberi tahu beserta alasannya. Orang ini tidak dapat mendaftar lagi.`,
    scopeLabel: "Yang dihapus",
    scopes: { member: "Hanya anggota ini", team: WHOLE_TEAM_ID },
    teamLead: RESULT_FORM_WORDS.id.teamLead,
    teamWarning: `Tim ini dibatalkan seluruhnya bila Anda memilih ${WHOLE_TEAM_ID}.`,
    switchedToTeam: `Tombol di bawah sekarang berbunyi ${REMOVE_TEAM_ID}. Tekan sekali lagi untuk menghapus seluruh tim.`,
    captainLabel: "Kapten baru",
    captainMissing: CAPTAIN_MISSING_ID,
    reasonLabel: "Alasan",
    reasonHelp: "Alasan ini dikirim kepada peserta apa adanya dan dicatat di log.",
    reasonInvalid: REASON_INVALID_ID,
    removed: "Peserta dihapus.",
    removeFailed: "Peserta gagal dihapus. Muat ulang halaman lalu coba lagi.",
    connectionFailed: ORGANIZER_DOCUMENT_WORDS.id.panel.actionConnectionFailed,
    removedHeading: "Dihapus oleh penyelenggara",
    removedReasonLead: ". Alasan: ",
    undoButton: "Batalkan penghapusan",
    undoDialog: {
      title: "Batalkan penghapusan?",
      body: "Peserta kembali ke lomba ini dan diberi tahu. Seluruh tim kembali bila tim ikut dihapus.",
    },
    undone: "Penghapusan dibatalkan.",
    undoFailed: "Penghapusan gagal dibatalkan. Muat ulang halaman lalu coba lagi.",
  },
  en: {
    refusals: {
      participant_removal_invalid_payload: "The request to remove a participant is not valid.",
      participant_removal_reason_invalid: REASON_INVALID_EN,
      participant_removal_not_found: "The participant was not found.",
      participant_removal_closed: "Participants cannot be removed after the event has started.",
      participant_removal_unavailable:
        "Removing participants is not available for this competition right now.",
      participant_removal_host_participant:
        "You are registered for this competition as a participant, so you cannot remove participants.",
      participant_removal_conflict:
        "The participant's data has just changed. Reload the page, then try again.",
      participant_removal_undo_unavailable: "This removal can no longer be undone.",
      payment_transfer_awaiting_review:
        "Check this participant's proof of transfer before you remove them.",
      team_removal_needs_whole_team:
        "The team would have fewer members than the minimum. Confirm to remove the whole team.",
      team_removal_captain_payment_open:
        "The team's payment must be verified before you can remove this participant. Or remove the whole team, which removes every member.",
      team_removal_new_captain_required: CAPTAIN_MISSING_EN,
      team_removal_new_captain_invalid: "The new captain must be an active member of this team.",
      team_removal_new_captain_with_whole_team:
        "No new captain is chosen when the whole team is removed.",
      host_is_entrant: HOST_IS_ENTRANT_WORDS.en.notice,
    },
    refusalSentence: (pageSentence) => pageSentence,
    cardHeading: "Remove participant",
    cardIntro:
      "The participant is told, with your reason, and cannot register again. In most cases you can undo the removal within 24 hours, as long as registration has not closed.",
    removeButton: "Remove",
    removeTeamButton: REMOVE_TEAM_EN,
    dialogTitle: "Remove this participant?",
    keepButton: "Go back",
    explanation: (participantName) =>
      `${participantName} is removed from this competition and is told, with the reason. This person cannot register again.`,
    scopeLabel: "What is removed",
    scopes: { member: "Only this member", team: WHOLE_TEAM_EN },
    teamLead: RESULT_FORM_WORDS.en.teamLead,
    teamWarning: `This team is canceled entirely if you choose "${WHOLE_TEAM_EN}".`,
    switchedToTeam: `The button below now says "${REMOVE_TEAM_EN}". Press it once more to remove the whole team.`,
    captainLabel: "New captain",
    captainMissing: CAPTAIN_MISSING_EN,
    reasonLabel: "Reason",
    reasonHelp: "This reason is sent to the participant as written and is recorded in the log.",
    reasonInvalid: REASON_INVALID_EN,
    removed: "Participant removed.",
    removeFailed: "Could not remove the participant. Reload the page, then try again.",
    connectionFailed: ORGANIZER_DOCUMENT_WORDS.en.panel.actionConnectionFailed,
    removedHeading: "Removed by the organizer",
    removedReasonLead: ". Reason: ",
    undoButton: "Undo the removal",
    undoDialog: {
      title: "Undo the removal?",
      body: "The participant returns to this competition and is told. The whole team returns if the team was removed too.",
    },
    undone: "Removal undone.",
    undoFailed: "Could not undo the removal. Reload the page, then try again.",
  },
};
