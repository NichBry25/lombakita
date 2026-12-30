import {
  COMPETITIONS_CHANGING_RETRY_MESSAGE,
  MEMBER_HOLDS_PLACE_MESSAGE,
  MEMBER_LAST_ACTING_OWNER_MESSAGE,
  MEMBER_OWNER_PROTECTED_MESSAGE,
} from "@/lib/errors/error-copy";
import type { WordsByLanguage } from "../words";
import { INBOX_WORDS } from "./inbox-words";
import { TEAM_CARD_WORDS } from "./team-card-words";

type MemberRefusalCode =
  | "forbidden"
  | "member_invalid_payload"
  | "invitation_invalid_payload"
  | "member_invalid_role"
  | "member_not_found"
  | "member_self_action"
  | "role_escalation_forbidden"
  | "member_owner_protected"
  | "member_last_acting_owner"
  | "member_holds_competition_place"
  | "member_role_retry"
  | "invitation_invalid_identifier"
  | "invitation_invalid_role"
  | "invitation_recipient_not_found"
  | "invitation_already_member"
  | "invitation_already_pending"
  | "invitation_not_found"
  | "invitation_not_actionable"
  | "member_owner_action_forbidden"
  | "invitation_owner_role_forbidden"
  | "invitation_blocked_trust_removed"
  | "member_role_blocked_trust_removed";

type InstitutionMembersWords = {
  title: string;
  columns: {
    name: string;
    email: string;
    role: string;
    joined: string;
    expires: string;
    actions: string;
  };
  accessListName: string;
  membersLoadingName: string;
  noMembersTitle: string;
  noMembersDescription: string;
  membersFailedTitle: string;
  membersFailedDescription: string;
  membersReloadButton: string;
  memberPagingName: string;
  selfMarker: string;
  connectedApp: (appName: string) => string;
  connectedAppsNote: string;
  changeRoleName: (memberName: string) => string;
  changeRoleTooltip: string;
  makeRole: (lowercasedRoleName: string) => string;
  removeMemberName: (memberName: string) => string;
  roleUpdated: string;
  memberRemoved: string;
  stepDown: {
    title: string;
    body: string;
    keepButton: string;
    stepDownButton: string;
  };
  removeDialog: {
    title: string;
    body: (memberName: string) => string;
    keepButton: string;
    removeButton: string;
  };
  inviteHeading: string;
  identifierLabel: string;
  roleLabel: string;
  inviteButton: string;
  invitationSent: string;
  invitationsHeading: string;
  invitationsLoadingName: string;
  noInvitationsTitle: string;
  noInvitationsDescription: string;
  invitationPagingName: string;
  cancelInvitationName: (email: string) => string;
  cancelDialog: {
    // The address stands between the two parts of the question.
    titleBeforeEmail: string;
    titleAfterEmail: string;
    body: string;
    keepButton: string;
    cancelInvitationButton: string;
  };
  invitationCanceled: string;
  refusals: Record<MemberRefusalCode, string>;
  // What a refusal without a sentence of its own says, by the action that was refused.
  fallbacks: Record<"role" | "remove" | "invite" | "cancel", string>;
};

const INVALID_PAYLOAD_ID = "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.";
const INVALID_PAYLOAD_EN = "The request cannot be processed. Reload the page, then try again.";

export const INSTITUTION_MEMBERS_WORDS: WordsByLanguage<InstitutionMembersWords> = {
  id: {
    title: "Anggota institusi",
    columns: {
      name: "Nama",
      email: "Email",
      role: "Peran",
      joined: "Bergabung",
      expires: "Kedaluwarsa",
      actions: "Tindakan",
    },
    accessListName: "Daftar akses institusi",
    membersLoadingName: "Memuat anggota",
    noMembersTitle: "Belum ada anggota aktif",
    noMembersDescription: "Undang pengelola pada formulir di bawah untuk menambah anggota.",
    membersFailedTitle: "Daftar anggota belum dapat dimuat",
    membersFailedDescription: "Muat ulang untuk mencoba lagi.",
    membersReloadButton: "Muat ulang",
    memberPagingName: "Halaman anggota",
    selfMarker: " (Anda)",
    connectedApp: (appName) => `${appName} terhubung`,
    connectedAppsNote:
      "Aplikasi yang terhubung dapat membaca lomba institusi ini dan nama pesertanya, dan dengan izin orangnya juga membuat dan mengubah draf, selama orangnya menjadi pemilik atau staf di sini.",
    changeRoleName: (memberName) => `Ubah peran ${memberName}`,
    changeRoleTooltip: "Ubah peran",
    makeRole: (lowercasedRoleName) => `Jadikan ${lowercasedRoleName}`,
    removeMemberName: (memberName) => `Hapus anggota ${memberName}`,
    roleUpdated: "Peran berhasil diperbarui.",
    memberRemoved: "Anggota berhasil dihapus.",
    stepDown: {
      title: "Mundur sebagai pemilik?",
      body: "Anda menjadi staf institusi ini. Pemilik lain dapat mengubah peran Anda atau mengeluarkan Anda setelah itu.",
      keepButton: "Batal",
      stepDownButton: "Mundur sebagai pemilik",
    },
    removeDialog: {
      title: "Hapus anggota ini?",
      body: (memberName) =>
        `${memberName} akan dihapus dari institusi. Tindakan ini tidak dapat dibatalkan.`,
      keepButton: "Batal",
      removeButton: "Hapus anggota",
    },
    inviteHeading: "Tambah pengelola",
    identifierLabel: TEAM_CARD_WORDS.id.inviteePlaceholder,
    roleLabel: "Peran",
    inviteButton: TEAM_CARD_WORDS.id.invite,
    invitationSent: "Undangan berhasil dikirim.",
    invitationsHeading: "Undangan terkirim",
    invitationsLoadingName: "Memuat undangan",
    noInvitationsTitle: "Tidak ada undangan tertunda",
    noInvitationsDescription:
      "Undangan yang dikirim akan muncul di sini sampai dijawab atau dibatalkan.",
    invitationPagingName: "Halaman undangan",
    cancelInvitationName: (email) => `Batalkan undangan untuk ${email}`,
    cancelDialog: {
      titleBeforeEmail: "Batalkan undangan untuk ",
      titleAfterEmail: "?",
      body: "Undangan ini tidak berlaku lagi. Anda bisa mengirim undangan baru kapan saja.",
      keepButton: "Batal",
      cancelInvitationButton: "Batalkan undangan",
    },
    invitationCanceled: "Undangan dibatalkan.",
    refusals: {
      forbidden: "Hanya pemilik atau staf institusi yang dapat mengelola anggota.",
      member_invalid_payload: INVALID_PAYLOAD_ID,
      invitation_invalid_payload: INVALID_PAYLOAD_ID,
      member_invalid_role: "Peran yang dipilih tidak valid. Muat ulang halaman lalu coba lagi.",
      member_not_found: "Anggota tidak ditemukan. Muat ulang halaman lalu coba lagi.",
      member_self_action: "Anda tidak dapat mengubah peran atau menghapus akun Anda sendiri.",
      role_escalation_forbidden:
        "Akun ini harus menyelesaikan verifikasi penyelenggara sebelum dapat menjadi pemilik atau staf.",
      member_owner_protected: MEMBER_OWNER_PROTECTED_MESSAGE,
      member_last_acting_owner: MEMBER_LAST_ACTING_OWNER_MESSAGE,
      member_holds_competition_place: MEMBER_HOLDS_PLACE_MESSAGE,
      member_role_retry: COMPETITIONS_CHANGING_RETRY_MESSAGE,
      invitation_invalid_identifier: "Masukkan username atau alamat email yang valid.",
      invitation_invalid_role: "Peran undangan tidak valid. Muat ulang halaman lalu coba lagi.",
      invitation_recipient_not_found: "Tidak ada akun dengan username ini.",
      invitation_already_member: "Orang ini sudah menjadi anggota institusi.",
      invitation_already_pending: "Undangan untuk orang ini masih menunggu jawaban.",
      invitation_not_found: "Undangan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
      invitation_not_actionable: "Undangan ini sudah tidak aktif, jadi tidak dapat dibatalkan.",
      member_owner_action_forbidden:
        "Hanya pemilik institusi yang dapat menambah, mengubah, atau menghapus pemilik.",
      invitation_owner_role_forbidden: "Hanya pemilik institusi yang dapat mengundang pemilik.",
      invitation_blocked_trust_removed:
        "Status tepercaya akun Anda dicabut staf, jadi Anda tidak dapat mengundang pemilik atau staf. Minta pemilik lain di institusi ini mengirim undangannya (undangan sebagai staf juga dapat dikirim staf lain), atau hubungi staf Lombakita lewat halaman Kontak.",
      member_role_blocked_trust_removed:
        "Status tepercaya akun Anda dicabut staf, jadi Anda tidak dapat menjadikan siapa pun pemilik atau staf. Minta pemilik lain di institusi ini mengubah perannya (peran staf juga dapat diberikan staf lain), atau hubungi staf Lombakita lewat halaman Kontak.",
    },
    fallbacks: {
      role: "Peran gagal diperbarui. Coba lagi.",
      remove: "Anggota gagal dihapus. Coba lagi.",
      invite: "Undangan gagal dikirim. Coba lagi.",
      cancel: "Undangan gagal dibatalkan. Coba lagi.",
    },
  },
  en: {
    title: "Institution members",
    columns: {
      name: "Name",
      email: "Email",
      role: "Role",
      joined: "Joined",
      expires: "Expires",
      actions: "Actions",
    },
    accessListName: "Institution access list",
    membersLoadingName: "Loading members",
    noMembersTitle: "No active members yet",
    noMembersDescription: "Invite a manager in the form below to add a member.",
    membersFailedTitle: "The member list cannot be loaded yet",
    membersFailedDescription: "Reload to try again.",
    membersReloadButton: "Reload",
    memberPagingName: "Member pages",
    selfMarker: " (You)",
    connectedApp: (appName) => `${appName} connected`,
    connectedAppsNote:
      "A connected app can read this institution's competitions and the names of their participants, and with its person's permission also make and change drafts, for as long as its person is an owner or staff member here.",
    changeRoleName: (memberName) => `Change role of ${memberName}`,
    changeRoleTooltip: "Change role",
    makeRole: (lowercasedRoleName) => `Change to ${lowercasedRoleName}`,
    removeMemberName: (memberName) => `Remove member ${memberName}`,
    roleUpdated: "Role updated.",
    memberRemoved: "Member removed.",
    stepDown: {
      title: "Step down as owner?",
      body: "You become a staff member of this institution. After that, owners and other staff members can change your role or remove you.",
      keepButton: "Go back",
      stepDownButton: "Step down as owner",
    },
    removeDialog: {
      title: "Remove this member?",
      body: (memberName) =>
        `${memberName} will be removed from the institution. This cannot be undone.`,
      keepButton: "Go back",
      removeButton: "Remove member",
    },
    inviteHeading: "Add a manager",
    identifierLabel: TEAM_CARD_WORDS.en.inviteePlaceholder,
    roleLabel: "Role",
    inviteButton: TEAM_CARD_WORDS.en.invite,
    invitationSent: "Invitation sent.",
    invitationsHeading: "Sent invitations",
    invitationsLoadingName: "Loading invitations",
    noInvitationsTitle: "No pending invitations",
    noInvitationsDescription:
      "Invitations that are sent appear here until they are answered or canceled.",
    invitationPagingName: "Invitation pages",
    cancelInvitationName: (email) => `Cancel the invitation for ${email}`,
    cancelDialog: {
      titleBeforeEmail: "Cancel the invitation for ",
      titleAfterEmail: "?",
      body: "This invitation will no longer be valid. You can send a new invitation at any time.",
      keepButton: "Go back",
      cancelInvitationButton: "Cancel invitation",
    },
    invitationCanceled: "Invitation canceled.",
    refusals: {
      forbidden: "Only an owner or a staff member of the institution can manage members.",
      member_invalid_payload: INVALID_PAYLOAD_EN,
      invitation_invalid_payload: INVALID_PAYLOAD_EN,
      member_invalid_role: "The chosen role is not valid. Reload the page, then try again.",
      member_not_found: "The member was not found. Reload the page, then try again.",
      member_self_action: "You cannot change your own role or remove your own account.",
      role_escalation_forbidden:
        "This account must complete organizer verification before it can become an owner or a staff member.",
      member_owner_protected:
        "An owner cannot change the role of another owner or remove them. That owner can step down on their own.",
      member_last_acting_owner:
        "Make someone else an owner first. If that is not possible, contact Lombakita staff.",
      member_holds_competition_place:
        "This member is still registered for a competition of this institution that has not finished, so this member cannot be made an owner or a staff member yet.",
      member_role_retry: INBOX_WORDS.en.refusals.invitation_accept_retry,
      invitation_invalid_identifier: "Enter a valid username or email address.",
      invitation_invalid_role: "The invitation role is not valid. Reload the page, then try again.",
      invitation_recipient_not_found: "There is no account with this username.",
      invitation_already_member: "This person is already a member of the institution.",
      invitation_already_pending: TEAM_CARD_WORDS.en.refusals.team_invite_already_pending,
      invitation_not_found: "The invitation was not found. Reload the page, then try again.",
      invitation_not_actionable: "This invitation is no longer active, so it cannot be canceled.",
      member_owner_action_forbidden:
        "Only an owner of the institution can add, change or remove an owner.",
      invitation_owner_role_forbidden: "Only an owner of the institution can invite an owner.",
      invitation_blocked_trust_removed:
        "Staff removed the trusted status of your account, so you cannot invite an owner or a staff member. Ask another owner of this institution to send the invitation (another staff member can also send an invitation as staff), or contact Lombakita staff through the Contact page.",
      member_role_blocked_trust_removed:
        "Staff removed the trusted status of your account, so you cannot make anyone an owner or a staff member. Ask another owner of this institution to change the role (another staff member can also give the staff role), or contact Lombakita staff through the Contact page.",
    },
    fallbacks: {
      role: "Could not update the role. Try again.",
      remove: "Could not remove the member. Try again.",
      invite: "Could not send the invitation. Try again.",
      cancel: "Could not cancel the invitation. Try again.",
    },
  },
};
