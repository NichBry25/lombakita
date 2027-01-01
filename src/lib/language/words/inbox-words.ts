import {
  COMPETITIONS_CHANGING_RETRY_MESSAGE,
  INVITEE_HOLDS_PLACE_MESSAGE,
} from "@/lib/errors/error-copy";
import { teamNamePhrase } from "@/lib/teams/team-name-phrase";
import type { WordsByLanguage } from "../words";

type ConfirmWords = Record<"accept" | "decline", { title: string; body: string }>;

type AnswerSentences = Record<"accept" | "decline", string>;

// The inbox page, its buttons and the sentences of its refusals. The title and the text of a
// notification are written when it is sent, so they are not here.
type InboxWords = {
  page: {
    unreadCount: (count: number) => string;
    emptyTitle: string;
    emptyDescription: string;
    invitationsHeading: string;
    notificationsHeading: string;
    // A space leads it, because it follows the title of the notification.
    unreadName: string;
    expiresCaption: string;
    validUntilCaption: string;
    openUntilCloseHint: string;
    roleLine: (roleName: string) => string;
    competitionLine: (competitionTitle: string) => string;
    organizerSeesUsername: string;
  };
  captainOfferBody: (offer: {
    captainName: string;
    teamName: string;
    competitionTitle: string;
  }) => string;
  answer: {
    acceptButton: string;
    declineButton: string;
    cancelButton: string;
    invitationConfirm: ConfirmWords;
    registeredTeamAcceptBody: string;
    formingTeamAcceptBody: string;
    captainOfferConfirm: ConfirmWords;
    invitationDone: AnswerSentences;
    teamAcceptDone: Record<"registered" | "notRegistered", string>;
    captainOfferDone: AnswerSentences;
    failed: AnswerSentences;
  };
  notificationButtons: {
    markAllReadButton: string;
    markReadButton: string;
    deleteButtonName: string;
    markAllReadFailed: string;
    markReadFailed: string;
    deleteFailed: string;
  };
  refusals: {
    invitation_role_verification_required: string;
    invitation_already_member: string;
    member_holds_competition_place: string;
    invitation_accept_retry: string;
    invitation_inviter_trust_removed: string;
    invitation_inviter_not_owner: string;
    account_deactivated: string;
    team_not_forming: string;
    team_competition_registration_closed: string;
    team_competition_not_published: string;
    cabang_cancelled: string;
    team_at_capacity: string;
    team_member_already_registered: string;
    team_invite_candidate_required: string;
    forbidden: string;
    notification_not_found: string;
  };
};

export const INBOX_WORDS: WordsByLanguage<InboxWords> = {
  id: {
    page: {
      unreadCount: (count) => `${count} belum dibaca`,
      emptyTitle: "Kotak masuk masih tenang",
      emptyDescription: "Notifikasi, undangan institusi, dan undangan tim akan muncul di sini.",
      invitationsHeading: "Undangan",
      notificationsHeading: "Notifikasi",
      unreadName: " (belum dibaca)",
      expiresCaption: "Kedaluwarsa",
      validUntilCaption: "Berlaku hingga",
      openUntilCloseHint: "Undangan ini berlaku sampai pendaftaran ditutup.",
      roleLine: (roleName) => `Peran: ${roleName}`,
      competitionLine: (competitionTitle) => `Lomba: ${competitionTitle}`,
      organizerSeesUsername:
        "Penyelenggara dapat melihat username Anda selama undangan ini belum dijawab.",
    },
    captainOfferBody: ({ captainName, teamName, competitionTitle }) =>
      `${captainName} menawarkan peran kapten ${teamNamePhrase(teamName)} di ${competitionTitle}.`,
    answer: {
      acceptButton: "Terima",
      declineButton: "Tolak",
      cancelButton: "Batal",
      invitationConfirm: {
        accept: { title: "Terima undangan?", body: "Anda akan bergabung sesuai undangan ini." },
        decline: {
          title: "Tolak undangan?",
          body: "Undangan ini akan ditolak dan tidak dapat dibatalkan.",
        },
      },
      registeredTeamAcceptBody:
        "Tim ini sudah terdaftar. Jika Anda menerima undangan ini, Anda langsung terdaftar di lomba bersama tim. Penyelenggara menerima nama, username, dan email Anda, serta karya dan berkas yang Anda kirim.",
      formingTeamAcceptBody:
        "Anda akan bergabung sesuai undangan ini. Saat kapten mendaftarkan tim, penyelenggara menerima nama, username, dan email Anda, serta karya dan berkas yang Anda kirim. Jika Anda mengirim bukti transfer, penyelenggara juga menerima nama lengkap Anda.",
      captainOfferConfirm: {
        accept: {
          title: "Terima peran kapten?",
          body: "Anda akan menjadi kapten tim ini dan kapten sebelumnya menjadi anggota.",
        },
        decline: {
          title: "Tolak tawaran ini?",
          body: "Tawaran ini akan ditolak dan kapten tim tetap seperti semula.",
        },
      },
      invitationDone: { accept: "Undangan diterima.", decline: "Undangan ditolak." },
      teamAcceptDone: {
        registered: "Undangan diterima. Anda terdaftar di lomba bersama tim.",
        notRegistered: "Undangan diterima, tetapi tim ini belum terdaftar di lomba.",
      },
      captainOfferDone: { accept: "Peran kapten diterima.", decline: "Tawaran ditolak." },
      failed: {
        accept: "Gagal menerima undangan. Coba lagi.",
        decline: "Gagal menolak undangan. Coba lagi.",
      },
    },
    notificationButtons: {
      markAllReadButton: "Tandai semua dibaca",
      markReadButton: "Tandai dibaca",
      deleteButtonName: "Hapus notifikasi",
      markAllReadFailed: "Gagal menandai semua notifikasi sebagai dibaca. Coba lagi.",
      markReadFailed: "Gagal menandai notifikasi sebagai dibaca. Coba lagi.",
      deleteFailed: "Gagal menghapus notifikasi. Coba lagi.",
    },
    refusals: {
      invitation_role_verification_required:
        "Undangan ini hanya bisa diterima oleh akun penyelenggara yang sudah diverifikasi. Verifikasi akun penyelenggara Anda terlebih dahulu.",
      invitation_already_member: "Anda sudah menjadi anggota institusi ini.",
      member_holds_competition_place: INVITEE_HOLDS_PLACE_MESSAGE,
      invitation_accept_retry: COMPETITIONS_CHANGING_RETRY_MESSAGE,
      invitation_inviter_trust_removed:
        "Status tepercaya akun pengundang dicabut staf Lombakita, jadi undangan sebagai pemilik atau staf ini tidak dapat diterima. Minta pemilik lain di institusi itu mengirim undangan baru (undangan sebagai staf juga dapat dikirim staf lain), atau hubungi staf Lombakita lewat halaman Kontak.",
      invitation_inviter_not_owner:
        "Pengirim undangan ini bukan pemilik aktif institusi itu, jadi undangan sebagai pemilik ini tidak dapat diterima. Tolak undangan ini, lalu minta pemilik institusi itu mengirim undangan baru.",
      account_deactivated: "Data akun ini sudah dihapus. Tindakan ini tidak tersedia.",
      team_not_forming: "Tim ini sudah tidak menerima anggota baru.",
      team_competition_registration_closed:
        "Pendaftaran lomba ini sudah ditutup, jadi undangan tim ini tidak dapat diterima lagi.",
      team_competition_not_published:
        "Lomba ini sudah tidak membuka pendaftaran, jadi undangan tim ini tidak dapat diterima.",
      cabang_cancelled:
        "Cabang lomba ini sudah dibatalkan, jadi undangan tim ini tidak dapat diterima.",
      team_at_capacity: "Tim ini sudah penuh, jadi undangan ini tidak dapat diterima.",
      team_member_already_registered:
        "Anda sudah terdaftar di lomba ini, jadi tidak dapat bergabung dengan tim ini.",
      team_invite_candidate_required:
        "Undangan tim hanya bisa diterima oleh akun kandidat. Verifikasi akun kandidat Anda terlebih dahulu.",
      forbidden: "Akun ini tidak dapat menerima undangan.",
      notification_not_found: "Notifikasi ini sudah tidak ada. Muat ulang halaman.",
    },
  },
  en: {
    page: {
      unreadCount: (count) => `${count} unread`,
      emptyTitle: "Your inbox is quiet",
      emptyDescription:
        "Notifications, institution invitations and team invitations will appear here.",
      invitationsHeading: "Invitations",
      notificationsHeading: "Notifications",
      unreadName: " (unread)",
      expiresCaption: "Expires",
      validUntilCaption: "Valid until",
      openUntilCloseHint: "This invitation is valid until registration closes.",
      roleLine: (roleName) => `Role: ${roleName}`,
      competitionLine: (competitionTitle) => `Competition: ${competitionTitle}`,
      organizerSeesUsername:
        "The organizer can see your username while this invitation is unanswered.",
    },
    captainOfferBody: ({ captainName, teamName, competitionTitle }) =>
      `${captainName} offers you the role of captain of the team ${teamName} in ${competitionTitle}.`,
    answer: {
      acceptButton: "Accept",
      declineButton: "Decline",
      cancelButton: "Cancel",
      invitationConfirm: {
        accept: {
          title: "Accept the invitation?",
          body: "You will join as described in this invitation.",
        },
        decline: {
          title: "Decline the invitation?",
          body: "This invitation will be declined, and this cannot be undone.",
        },
      },
      registeredTeamAcceptBody:
        "This team is already registered. If you accept this invitation, you are registered for the competition with the team right away. The organizer receives your name, username and email, and the submission and files you send.",
      formingTeamAcceptBody:
        "You will join as described in this invitation. When the captain registers the team, the organizer receives your name, username and email, and the submission and files you send. If you send a proof of transfer, the organizer also receives your full name.",
      captainOfferConfirm: {
        accept: {
          title: "Accept the captain role?",
          body: "You will become the captain of this team, and the current captain will become a member.",
        },
        decline: {
          title: "Decline this offer?",
          body: "This offer will be declined, and the captain of the team stays the same.",
        },
      },
      invitationDone: { accept: "Invitation accepted.", decline: "Invitation declined." },
      teamAcceptDone: {
        registered: "Invitation accepted. You are registered for the competition with the team.",
        notRegistered:
          "Invitation accepted, but this team is not registered for the competition yet.",
      },
      captainOfferDone: { accept: "Captain role accepted.", decline: "Offer declined." },
      failed: {
        accept: "Could not accept the invitation. Try again.",
        decline: "Could not decline the invitation. Try again.",
      },
    },
    notificationButtons: {
      markAllReadButton: "Mark all as read",
      markReadButton: "Mark as read",
      deleteButtonName: "Delete notification",
      markAllReadFailed: "Could not mark all notifications as read. Try again.",
      markReadFailed: "Could not mark the notification as read. Try again.",
      deleteFailed: "Could not delete the notification. Try again.",
    },
    refusals: {
      invitation_role_verification_required:
        "Only a verified organizer account can accept this invitation. Verify your organizer account first.",
      invitation_already_member: "You are already a member of this institution.",
      member_holds_competition_place:
        "You are still registered for a competition of this institution that has not finished, so you cannot accept an invitation as an owner or staff member yet.",
      invitation_accept_retry:
        "Something else is being changed in the competitions of this institution. Try again.",
      invitation_inviter_trust_removed:
        "Lombakita staff removed the trusted status of the account that invited you, so this invitation as an owner or staff member cannot be accepted. Decline this invitation, then ask another owner of that institution to send a new one (for an invitation as a staff member, another staff member can also send it), or contact Lombakita staff through the Contact page.",
      invitation_inviter_not_owner:
        "The sender of this invitation is not an active owner of that institution, so this invitation as an owner cannot be accepted. Decline this invitation, then ask an owner of the institution to send a new one.",
      account_deactivated:
        "The data of this account has been deleted. This action is not available.",
      team_not_forming: "This team no longer takes new members.",
      team_competition_registration_closed:
        "Registration for this competition has closed, so this team invitation can no longer be accepted.",
      team_competition_not_published:
        "This competition is no longer open for registration, so this team invitation cannot be accepted.",
      cabang_cancelled:
        "This branch of the competition has been canceled, so this team invitation cannot be accepted.",
      team_at_capacity: "This team is full, so this invitation cannot be accepted.",
      team_member_already_registered:
        "You are already registered for this competition, so you cannot join this team.",
      team_invite_candidate_required:
        "Only a candidate account can accept a team invitation. Verify your candidate account first.",
      forbidden: "This account cannot accept invitations.",
      notification_not_found: "This notification no longer exists. Reload the page.",
    },
  },
};
