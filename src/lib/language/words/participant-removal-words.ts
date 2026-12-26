import type { WordsByLanguage } from "../words";
import { ORGANIZER_DOCUMENT_WORDS } from "./organizer-document-words";
import { RESULT_FORM_WORDS } from "./result-form-words";

// The removal of a participant by the organizer, and the undo of one.
type ParticipantRemovalWords = {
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

export const PARTICIPANT_REMOVAL_WORDS: WordsByLanguage<ParticipantRemovalWords> = {
  id: {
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
    captainMissing: "Pilih kapten baru dari anggota tim yang tersisa.",
    reasonLabel: "Alasan",
    reasonHelp: "Alasan ini dikirim kepada peserta apa adanya dan dicatat di log.",
    reasonInvalid: "Tulis alasan penghapusan, paling banyak 1000 karakter.",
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
    captainMissing: "Choose a new captain from the remaining team members.",
    reasonLabel: "Reason",
    reasonHelp: "This reason is sent to the participant as written and is recorded in the log.",
    reasonInvalid: "Write the reason for the removal, up to 1,000 characters.",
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
