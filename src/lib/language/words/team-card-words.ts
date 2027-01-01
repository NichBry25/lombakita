import { DELETED_ACCOUNT_LABEL } from "@/lib/teams/deleted-account-copy";
import type { WordsByLanguage } from "../words";

type TeamRefusalCode =
  | "forbidden"
  | "team_invalid_name"
  | "team_invalid_identifier"
  | "team_invite_recipient_not_found"
  | "team_competition_mode_not_allowed"
  | "team_registration_not_allowed"
  | "registration_not_yet_open"
  | "team_not_found"
  | "team_not_captain"
  | "team_not_forming"
  | "team_name_taken"
  | "team_candidate_already_member"
  | "team_member_host_of_competition"
  | "team_at_capacity"
  | "team_invite_already_pending"
  | "team_invite_not_found"
  | "team_invite_not_actionable"
  | "team_membership_not_found"
  | "team_member_not_in_team"
  | "team_captain_cannot_leave"
  | "team_forbidden"
  | "team_member_already_registered"
  | "team_state_conflict"
  | "team_not_submitted"
  | "team_register_again_closed_by_payment_proof"
  | "team_member_removed_by_host"
  | "team_invitee_removed_by_host";

type TeamFailedAction =
  | "create"
  | "invite"
  | "cancelInvitation"
  | "offerCaptain"
  | "withdrawOffer"
  | "removeMember"
  | "disband"
  | "leave"
  | "register"
  | "cancelRegistration";

export type TeamCardWords = {
  cardHeading: string;
  creationWithheld: string;
  createTeam: string;
  captainAfterCreating: string;
  teamNamePlaceholder: string;
  statuses: Record<"forming" | "submitted" | "cancelled", string>;
  seatsUsed: (count: number, maximum: number | null) => string;
  seatRange: (minimum: number | null, maximum: number | null) => string;
  // The note of a registered free team stands around the date on which registration closes.
  registeredNoteBeforeDate: string;
  registeredNoteAfterDate: string;
  registeredNoteForCaptain: string;
  waitingForCaptainAnswer: (name: string) => string;
  takeBackOffer: string;
  membersHeading: string;
  handOverCaptain: string;
  handOverCaptainTo: (name: string) => string;
  removeFromTeam: (name: string) => string;
  // Stands where the name of a member whose account is deleted would be.
  deletedAccount: string;
  removeDeletedAccount: string;
  leave: string;
  sentHeading: string;
  // Stands where a member who is not the captain would read whom an invitation is for.
  invitationSent: string;
  cancelInvitation: string;
  invite: string;
  inviteePlaceholder: string;
  inviteeAlreadyMember: string;
  invitedNamesShown: string;
  cancelClosedByProof: string;
  disbandTeam: string;
  registerTeam: string;
  cancelTeamRegistration: string;
  onlyCaptainRegisters: string;
  // The reasons why the register button is off.
  statusAlready: (statusLabel: string) => string;
  registrationNotOpen: string;
  belowMinimumWithInvites: (minimum: number) => string;
  belowMinimumJoined: (minimum: number) => string;
  aboveMaximumWithInvites: (maximum: number) => string;
  aboveMaximumJoined: (maximum: number) => string;
  disbandDialogTitle: string;
  disbandDialogBody: string;
  leaveDialogTitle: string;
  leaveDialogBody: string;
  // The leave pop-up's body for a person who has no way back onto the team.
  leaveForGoodDialogBody: string;
  keepTeam: string;
  cancelDialogTitle: string;
  cancelDialogBody: string;
  canceledMessage: string;
  failures: Record<TeamFailedAction, string>;
  refusals: Record<TeamRefusalCode, string>;
};

const englishPeople = (count: number): string => (count === 1 ? "1 person" : `${count} people`);

const englishActiveMembers = (count: number): string =>
  count === 1 ? "1 active member" : `${count} active members`;

export const TEAM_CARD_WORDS: WordsByLanguage<TeamCardWords> = {
  id: {
    cardHeading: "Tim",
    creationWithheld:
      "Pembuatan tim belum dapat dibuka selama penyelenggara belum bisa menerima pembayaran.",
    createTeam: "Buat tim",
    captainAfterCreating: "Anda akan menjadi kapten setelah membuat tim.",
    teamNamePlaceholder: "Nama tim",
    statuses: {
      forming: "Pembentukan",
      submitted: "Terdaftar",
      cancelled: "Dibatalkan",
    },
    seatsUsed: (count, maximum) =>
      `${count}${maximum !== null ? ` / ${maximum}` : ""} kursi terpakai`,
    seatRange: (minimum, maximum) => ` (rentang: ${minimum ?? "—"} – ${maximum ?? "—"})`,
    registeredNoteBeforeDate:
      "Tim sudah terdaftar. Undangan yang belum dijawab berlaku sampai pendaftaran ditutup pada",
    registeredNoteAfterDate:
      ". Siapa pun yang menerima sebelum itu langsung terdaftar bersama tim.",
    registeredNoteForCaptain:
      " Sampai saat itu, Anda masih dapat membatalkan undangan dan mengundang orang lain.",
    waitingForCaptainAnswer: (name) => `Menunggu ${name} menerima peran kapten.`,
    takeBackOffer: "Tarik tawaran",
    membersHeading: "Anggota",
    handOverCaptain: "Serahkan peran kapten",
    handOverCaptainTo: (name) => `Serahkan peran kapten kepada ${name}`,
    removeFromTeam: (name) => `Keluarkan ${name} dari tim`,
    deletedAccount: DELETED_ACCOUNT_LABEL,
    removeDeletedAccount: "Keluarkan akun yang sudah dihapus dari tim",
    leave: "Tinggalkan",
    sentHeading: "Terkirim",
    invitationSent: "Undangan terkirim",
    cancelInvitation: "Batalkan",
    invite: "Undang",
    inviteePlaceholder: "Username atau Email",
    inviteeAlreadyMember: "Orang ini sudah ada di tim.",
    invitedNamesShown:
      "Setelah tim terdaftar, penyelenggara melihat username orang yang Anda undang selama undangannya belum dijawab.",
    cancelClosedByProof:
      "Pendaftaran tim tidak dapat dibatalkan sendiri setelah bukti transfer dikirim. Hubungi penyelenggara jika ada kekeliruan.",
    disbandTeam: "Bubarkan tim",
    registerTeam: "Daftarkan",
    cancelTeamRegistration: "Batalkan pendaftaran tim",
    onlyCaptainRegisters: "Hanya kapten yang dapat mendaftarkan atau membubarkan tim.",
    statusAlready: (statusLabel) => `Tim sudah berstatus '${statusLabel}'`,
    registrationNotOpen: "Pendaftaran lomba belum dibuka atau sudah ditutup",
    belowMinimumWithInvites: (minimum) =>
      `Tim membutuhkan minimal ${minimum} orang, dihitung dari anggota dan undangan yang masih berlaku`,
    belowMinimumJoined: (minimum) => `Tim membutuhkan minimal ${minimum} anggota aktif`,
    aboveMaximumWithInvites: (maximum) =>
      `Tim melebihi maksimum ${maximum} orang, dihitung dari anggota dan undangan yang masih berlaku`,
    aboveMaximumJoined: (maximum) => `Tim melebihi maksimum ${maximum} anggota aktif`,
    disbandDialogTitle: "Bubarkan tim ini?",
    disbandDialogBody: "Tindakan ini tidak dapat dibatalkan.",
    leaveDialogTitle: "Tinggalkan tim ini?",
    leaveDialogBody: "Untuk bergabung lagi, Anda perlu undangan baru dari kapten tim.",
    leaveForGoodDialogBody: "Anda tidak bisa bergabung lagi ke tim ini.",
    keepTeam: "Batal",
    cancelDialogTitle: "Batalkan pendaftaran tim?",
    cancelDialogBody: "Tim akan kembali ke tahap pembentukan dan semua pendaftaran tim dibatalkan.",
    canceledMessage: "Pendaftaran tim dibatalkan.",
    failures: {
      create: "Gagal membuat tim. Coba lagi.",
      invite: "Gagal mengirim undangan.",
      cancelInvitation: "Gagal membatalkan undangan.",
      offerCaptain: "Gagal menyerahkan peran kapten.",
      withdrawOffer: "Gagal menarik tawaran.",
      removeMember: "Gagal menghapus anggota.",
      disband: "Gagal membubarkan tim.",
      leave: "Gagal meninggalkan tim.",
      register: "Gagal mendaftarkan tim.",
      cancelRegistration: "Gagal membatalkan pendaftaran tim. Coba lagi.",
    },
    refusals: {
      forbidden: "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk melanjutkan.",
      team_invalid_name: "Nama tim harus 2 sampai 80 karakter.",
      team_invalid_identifier: "Masukkan username atau alamat email yang valid.",
      team_invite_recipient_not_found: "Tidak ada akun dengan username tersebut.",
      team_competition_mode_not_allowed: "Lomba ini hanya menerima pendaftaran individu.",
      team_registration_not_allowed: "Lomba ini hanya menerima pendaftaran individu.",
      registration_not_yet_open: "Pendaftaran lomba ini belum dibuka.",
      team_not_found: "Tim ini sudah tidak ada. Muat ulang halaman.",
      team_not_captain: "Hanya kapten tim yang dapat melakukan tindakan ini.",
      team_not_forming: "Tim ini sudah tidak dalam tahap pembentukan. Muat ulang halaman.",
      team_name_taken: "Nama tim ini sudah dipakai di lomba ini. Pilih nama lain.",
      team_candidate_already_member: "Anda sudah tergabung dalam tim untuk lomba ini.",
      team_member_host_of_competition:
        "Tim ini memiliki anggota yang merupakan pemilik atau staf penyelenggara lomba ini, jadi tim belum dapat didaftarkan. Keluarkan anggota tersebut, lalu daftarkan tim lagi.",
      team_at_capacity: "Tim telah mencapai kapasitas maksimum.",
      team_invite_already_pending: "Undangan untuk orang ini masih menunggu jawaban.",
      team_invite_not_found: "Undangan tidak ditemukan. Muat ulang halaman.",
      team_invite_not_actionable: "Undangan ini sudah tidak berlaku.",
      team_membership_not_found: "Anggota ini sudah tidak ada di tim. Muat ulang halaman.",
      team_member_not_in_team: "Anggota ini sudah tidak ada di tim. Muat ulang halaman.",
      team_captain_cannot_leave:
        "Kapten tidak dapat meninggalkan tim. Bubarkan tim jika ingin berhenti.",
      team_forbidden: "Hanya kapten atau anggota itu sendiri yang dapat mengeluarkan anggota.",
      team_member_already_registered: "Satu atau lebih anggota tim sudah terdaftar di lomba ini.",
      team_state_conflict: "Status tim baru saja berubah. Muat ulang halaman lalu coba lagi.",
      team_not_submitted:
        "Tim ini belum didaftarkan, jadi tidak ada pendaftaran yang bisa dibatalkan.",
      team_register_again_closed_by_payment_proof:
        "Pendaftaran ulang tim tidak tersedia karena bukti transfer sudah dikirim untuk pendaftaran tim ini.",
      team_member_removed_by_host:
        "Salah satu anggota tim ini telah dihapus dari lomba oleh penyelenggara dan tidak dapat didaftarkan.",
      team_invitee_removed_by_host:
        "Orang ini telah dihapus dari lomba oleh penyelenggara dan tidak dapat diundang.",
    },
  },
  en: {
    cardHeading: "Team",
    creationWithheld: "Teams cannot be created until the organizer can receive payments.",
    createTeam: "Create team",
    captainAfterCreating: "You become the captain after you create the team.",
    teamNamePlaceholder: "Team name",
    statuses: {
      forming: "Forming",
      submitted: "Registered",
      cancelled: "Canceled",
    },
    seatsUsed: (count, maximum) => {
      if (maximum !== null) return `${count} / ${maximum} seats used`;
      return count === 1 ? "1 seat used" : `${count} seats used`;
    },
    seatRange: (minimum, maximum) => {
      if (minimum === null && maximum !== null) return ` (up to ${maximum})`;
      if (maximum === null && minimum !== null) return ` (at least ${minimum})`;
      return ` (range: ${minimum ?? "—"} to ${maximum ?? "—"})`;
    },
    registeredNoteBeforeDate:
      "The team is registered. Unanswered invitations are valid until registration closes on",
    registeredNoteAfterDate:
      ". Anyone who accepts before then is registered with the team right away.",
    registeredNoteForCaptain:
      " Until then, you can still cancel invitations and invite other people.",
    waitingForCaptainAnswer: (name) => `Waiting for ${name} to accept the captain role.`,
    takeBackOffer: "Take back offer",
    membersHeading: "Members",
    handOverCaptain: "Hand over the captain role",
    handOverCaptainTo: (name) => `Hand over the captain role to ${name}`,
    removeFromTeam: (name) => `Remove ${name} from the team`,
    deletedAccount: "This account has been deleted.",
    removeDeletedAccount: "Remove the deleted account from the team",
    leave: "Leave",
    sentHeading: "Invitations sent",
    invitationSent: "Invitation sent",
    cancelInvitation: "Cancel invitation",
    invite: "Invite",
    inviteePlaceholder: "Username or email",
    inviteeAlreadyMember: "This person is already on the team.",
    invitedNamesShown:
      "After the team is registered, the organizer sees the username of each person you invite while the invitation is unanswered.",
    cancelClosedByProof:
      "You cannot cancel a team registration yourself after the proof of transfer is sent. Contact the organizer if something is wrong.",
    disbandTeam: "Disband team",
    registerTeam: "Register team",
    cancelTeamRegistration: "Cancel team registration",
    onlyCaptainRegisters: "Only the captain can register or disband the team.",
    statusAlready: (statusLabel) => `The team's status is already '${statusLabel}'`,
    registrationNotOpen: "Registration for this competition has not opened yet or has closed",
    belowMinimumWithInvites: (minimum) =>
      `The team needs at least ${englishPeople(minimum)}, counting members and invitations that are still valid`,
    belowMinimumJoined: (minimum) => `The team needs at least ${englishActiveMembers(minimum)}`,
    aboveMaximumWithInvites: (maximum) =>
      `The team is over the maximum of ${englishPeople(maximum)}, counting members and invitations that are still valid`,
    aboveMaximumJoined: (maximum) =>
      `The team is over the maximum of ${englishActiveMembers(maximum)}`,
    disbandDialogTitle: "Disband this team?",
    disbandDialogBody: "This cannot be undone.",
    leaveDialogTitle: "Leave this team?",
    leaveDialogBody: "To join again, you need a new invitation from the team captain.",
    leaveForGoodDialogBody: "You cannot join this team again.",
    keepTeam: "Go back",
    cancelDialogTitle: "Cancel the team registration?",
    cancelDialogBody:
      "The team will go back to the forming stage, and the registration of every member will be canceled.",
    canceledMessage: "Team registration canceled.",
    failures: {
      create: "Could not create the team. Try again.",
      invite: "Could not send the invitation.",
      cancelInvitation: "Could not cancel the invitation.",
      offerCaptain: "Could not hand over the captain role.",
      withdrawOffer: "Could not take the offer back.",
      removeMember: "Could not remove the member.",
      disband: "Could not disband the team.",
      leave: "Could not leave the team.",
      register: "Could not register the team.",
      cancelRegistration: "Could not cancel the team registration. Try again.",
    },
    refusals: {
      forbidden:
        "Your account is not a candidate account. Sign in with a candidate account to continue.",
      team_invalid_name: "A team name must have 2 to 80 characters.",
      team_invalid_identifier: "Enter a valid username or email address.",
      team_invite_recipient_not_found: "There is no account with that username.",
      team_competition_mode_not_allowed: "This competition only accepts individual registrations.",
      team_registration_not_allowed: "This competition only accepts individual registrations.",
      registration_not_yet_open: "Registration for this competition has not opened yet.",
      team_not_found: "This team no longer exists. Reload the page.",
      team_not_captain: "Only the team captain can do this.",
      team_not_forming: "This team is no longer being formed. Reload the page.",
      team_name_taken: "This team name is already used in this competition. Choose another name.",
      team_candidate_already_member: "You are already on a team for this competition.",
      team_member_host_of_competition:
        "This team has a member who is the owner or a staff member of this competition's organizer, so the team cannot be registered yet. Remove that member, then register the team again.",
      team_at_capacity: "The team has reached its maximum size.",
      team_invite_already_pending: "The invitation for this person is still waiting for an answer.",
      team_invite_not_found: "The invitation was not found. Reload the page.",
      team_invite_not_actionable: "This invitation is no longer valid.",
      team_membership_not_found: "This member is no longer on the team. Reload the page.",
      team_member_not_in_team: "This member is no longer on the team. Reload the page.",
      team_captain_cannot_leave:
        "The captain cannot leave the team. Disband the team if you want to stop.",
      team_forbidden:
        "Only the captain, or the members themselves, can take a member off the team.",
      team_member_already_registered:
        "One or more team members are already registered for this competition.",
      team_state_conflict: "The team's status has just changed. Reload the page, then try again.",
      team_not_submitted: "This team is not registered yet, so there is no registration to cancel.",
      team_register_again_closed_by_payment_proof:
        "This team cannot register again because a proof of transfer was already sent for its registration.",
      team_member_removed_by_host:
        "The organizer removed a member of this team from the competition, so that member cannot be registered.",
      team_invitee_removed_by_host:
        "The organizer removed this person from the competition, so they cannot be invited.",
    },
  },
};
