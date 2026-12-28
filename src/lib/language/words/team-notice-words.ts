import { teamNamePhrase } from "@/lib/teams/team-name-phrase";
import type { WordsByLanguage } from "../words";

type CaptainAnswerNames = { memberName: string; teamName: string };

// The notices and emails about a team and its captain. An inbox row and an email read one entry
// when both say the same.
type TeamNoticeWords = {
  joinReminder: {
    title: (competitionTitle: string, hoursLeft: number) => string;
    closeSentence: (closesAt: string) => string;
    pendingSentence: (inviteeNames: readonly string[]) => string;
    invitationsExpire: string;
    membersStillNeeded: (missingMemberCount: number, minTeamSize: number) => string;
    canceledIfStillShort: string;
    canReplaceInvitees: string;
    canStillInvite: string;
  };
  canceledBelowMinimum: {
    title: (competitionTitle: string) => string;
    tooFewMembers: (memberCount: number, minTeamSize: number) => string;
    canceledAutomatically: string;
    teamStays: string;
    // Nobody decided this cancellation, so the notice names the close as the cause and says the
    // organizer did not do it, as the payment expiry notice does.
    notByTheOrganizer: string;
  };
  captainChanged: {
    title: string;
    emailSubject: (teamName: string) => string;
    newCaptainBody: (teamName: string, competitionTitle: string) => string;
    memberBody: (teamName: string, newCaptainName: string) => string;
  };
  captainOfferReceived: {
    title: string;
    emailSubject: (teamName: string) => string;
    answerInInbox: string;
  };
  captainOfferAccepted: {
    title: string;
    emailSubject: (names: CaptainAnswerNames) => string;
    body: (names: CaptainAnswerNames) => string;
  };
  captainOfferDeclined: {
    title: string;
    emailSubject: (names: CaptainAnswerNames) => string;
    body: (names: CaptainAnswerNames) => string;
  };
  captainOfferLapsed: {
    title: string;
    emailSubject: (teamName: string) => string;
    body: (memberName: string) => string;
  };
};

const englishMembers = (count: number): string => (count === 1 ? "1 member" : `${count} members`);

export const TEAM_NOTICE_WORDS: WordsByLanguage<TeamNoticeWords> = {
  id: {
    joinReminder: {
      title: (competitionTitle, hoursLeft) =>
        `Pendaftaran ${competitionTitle} ditutup dalam ${hoursLeft} jam`,
      closeSentence: (closesAt) => `Pendaftaran ditutup pada ${closesAt} WIB.`,
      pendingSentence: (inviteeNames) =>
        `Undangan untuk ${inviteeNames.join(", ")} belum diterima.`,
      invitationsExpire: "Undangan yang belum diterima sampai saat itu tidak dapat diterima lagi.",
      membersStillNeeded: (missingMemberCount, minTeamSize) =>
        `Tim Anda masih membutuhkan ${missingMemberCount} anggota lagi untuk mencapai jumlah minimal ${minTeamSize} anggota.`,
      canceledIfStillShort:
        "Jika sampai saat itu jumlah anggota masih kurang, pendaftaran tim dibatalkan secara otomatis.",
      canReplaceInvitees:
        "Anda masih dapat membatalkan undangan dan mengundang orang lain sebelum pendaftaran ditutup.",
      canStillInvite: "Anda masih dapat mengundang anggota baru sebelum pendaftaran ditutup.",
    },
    canceledBelowMinimum: {
      title: (competitionTitle) => `Pendaftaran tim dibatalkan otomatis untuk ${competitionTitle}`,
      tooFewMembers: (memberCount, minTeamSize) =>
        `Saat pendaftaran ditutup, tim Anda baru memiliki ${memberCount} anggota, kurang dari jumlah minimal ${minTeamSize} anggota.`,
      canceledAutomatically: "Karena itu pendaftaran tim dibatalkan secara otomatis.",
      teamStays: "Tim Anda tetap ada bersama anggota yang sudah bergabung.",
      notByTheOrganizer:
        "Pembatalan ini tidak dilakukan oleh penyelenggara dan bukan atas permintaan Anda.",
    },
    captainChanged: {
      title: "Kapten tim berganti",
      emailSubject: (teamName) => `Kapten ${teamNamePhrase(teamName)} berganti`,
      newCaptainBody: (teamName, competitionTitle) =>
        `Anda sekarang kapten ${teamNamePhrase(teamName)} di ${competitionTitle}.`,
      memberBody: (teamName, newCaptainName) =>
        `Kapten ${teamNamePhrase(teamName)} sekarang ${newCaptainName}.`,
    },
    captainOfferReceived: {
      title: "Tawaran kapten",
      emailSubject: (teamName) => `Tawaran menjadi kapten ${teamNamePhrase(teamName)}`,
      answerInInbox: "Buka Kotak masuk untuk menerima atau menolak.",
    },
    captainOfferAccepted: {
      title: "Tawaran diterima",
      emailSubject: ({ memberName, teamName }) =>
        `${memberName} menerima peran kapten ${teamNamePhrase(teamName)}`,
      body: ({ memberName, teamName }) =>
        `${memberName} sekarang kapten ${teamNamePhrase(teamName)}.`,
    },
    captainOfferDeclined: {
      title: "Tawaran ditolak",
      emailSubject: ({ memberName, teamName }) =>
        `${memberName} menolak peran kapten ${teamNamePhrase(teamName)}`,
      body: ({ memberName, teamName }) =>
        `${memberName} menolak tawaran menjadi kapten ${teamNamePhrase(teamName)}. Anda tetap kapten.`,
    },
    captainOfferLapsed: {
      title: "Tawaran kapten tidak berlaku",
      emailSubject: (teamName) => `Tawaran kapten ${teamNamePhrase(teamName)} tidak berlaku`,
      body: (memberName) =>
        `Tawaran kapten untuk ${memberName} tidak berlaku lagi karena ${memberName} tidak lagi menjadi anggota aktif tim. Anda tetap kapten.`,
    },
  },
  en: {
    joinReminder: {
      title: (competitionTitle, hoursLeft) =>
        `Registration for ${competitionTitle} closes within ${hoursLeft === 1 ? "1 hour" : `${hoursLeft} hours`}`,
      closeSentence: (closesAt) => `Registration closes on ${closesAt} WIB.`,
      pendingSentence: (inviteeNames) =>
        inviteeNames.length === 1
          ? `The invitation for ${inviteeNames[0]} has not been accepted yet.`
          : `The invitations for ${inviteeNames.join(", ")} have not been accepted yet.`,
      invitationsExpire: "Invitations not accepted by then can no longer be accepted.",
      membersStillNeeded: (missingMemberCount, minTeamSize) =>
        `Your team still needs ${missingMemberCount} more ${missingMemberCount === 1 ? "member" : "members"} to reach the minimum of ${englishMembers(minTeamSize)}.`,
      canceledIfStillShort:
        "If the team still has too few members by then, the team registration is canceled automatically.",
      canReplaceInvitees:
        "You can still cancel invitations and invite other people before registration closes.",
      canStillInvite: "You can still invite new members before registration closes.",
    },
    canceledBelowMinimum: {
      title: (competitionTitle) =>
        `Team registration canceled automatically for ${competitionTitle}`,
      tooFewMembers: (memberCount, minTeamSize) =>
        `When registration closed, your team had only ${englishMembers(memberCount)}, fewer than the minimum of ${englishMembers(minTeamSize)}.`,
      canceledAutomatically: "So the team registration was canceled automatically.",
      teamStays: "Your team stays, with the members who have joined.",
      notByTheOrganizer:
        "The organizer did not cancel it, and it was not canceled at your request.",
    },
    captainChanged: {
      title: "Team captain changed",
      emailSubject: (teamName) => `The captain of the team ${teamName} changed`,
      newCaptainBody: (teamName, competitionTitle) =>
        `You are now the captain of the team ${teamName} in ${competitionTitle}.`,
      memberBody: (teamName, newCaptainName) =>
        `The captain of the team ${teamName} is now ${newCaptainName}.`,
    },
    captainOfferReceived: {
      title: "Captain offer",
      emailSubject: (teamName) => `Offer to be captain of the team ${teamName}`,
      answerInInbox: "Open the Inbox to accept or decline.",
    },
    captainOfferAccepted: {
      title: "Offer accepted",
      emailSubject: ({ memberName, teamName }) =>
        `${memberName} accepted the captain role of the team ${teamName}`,
      body: ({ memberName, teamName }) =>
        `${memberName} is now the captain of the team ${teamName}.`,
    },
    captainOfferDeclined: {
      title: "Offer declined",
      emailSubject: ({ memberName, teamName }) =>
        `${memberName} declined the captain role of the team ${teamName}`,
      body: ({ memberName, teamName }) =>
        `${memberName} declined the offer to be captain of the team ${teamName}. You are still the captain.`,
    },
    captainOfferLapsed: {
      title: "Captain offer no longer valid",
      emailSubject: (teamName) => `The captain offer of the team ${teamName} is no longer valid`,
      body: (memberName) =>
        `The captain offer for ${memberName} is no longer valid because ${memberName} is no longer an active member of the team. You are still the captain.`,
    },
  },
};
