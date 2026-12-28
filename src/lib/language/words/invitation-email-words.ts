import type { InstitutionMembershipRole } from "@/server/db/schema";
import type { WordsByLanguage } from "../words";

// The emails that invite a person to an institution or to a team. A value handed to an HTML entry is
// already escaped and marked up by the caller.
type InvitationEmailWords = {
  claimButton: string;
  inboxButton: string;
  notExpectedLine: string;
  institution: {
    // Keyed by the role enum, so a role with no wording here does not compile. An email names the
    // institution, which the shorter role labels of the app do not. Every entry reads after "as",
    // so it carries the article where a language needs one.
    roleAfterAs: Record<InstitutionMembershipRole, string>;
    subject: (institutionName: string) => string;
    heading: string;
    textInvitedSentence: (institutionName: string, role: string) => string;
    htmlInvitedLines: (institutionName: string, role: string) => [string, string];
    claimLead: (role: string) => string;
    inboxLead: (role: string) => string;
    expiryLine: (expiryDate: string) => string;
  };
  team: {
    unnamedInviter: string;
    subject: (teamName: string, competitionTitle: string) => string;
    heading: string;
    textInvitedLines: (inviterName: string, competitionTitle: string) => [string, string];
    htmlInvitedSentence: (inviterName: string, competitionTitle: string) => string;
    teamLine: (teamName: string) => string;
    registeredTeamLine: string;
    claimLead: string;
    inboxLead: string;
    expiryLine: (registrationClosesAt: string) => string;
  };
};

export const INVITATION_EMAIL_WORDS: WordsByLanguage<InvitationEmailWords> = {
  id: {
    claimButton: "Daftar untuk menerima",
    inboxButton: "Buka kotak masuk",
    notExpectedLine: "Jika Anda tidak merasa diundang, abaikan email ini.",
    institution: {
      roleAfterAs: {
        institution_owner: "Pemilik institusi",
        institution_staff: "Staf institusi",
        institution_member: "Anggota institusi",
      },
      subject: (institutionName) => `Undangan bergabung ke ${institutionName} di Lombakita`,
      heading: "Undangan Lombakita",
      textInvitedSentence: (institutionName, role) =>
        `Anda diundang untuk bergabung ke ${institutionName} sebagai ${role} di Lombakita.`,
      htmlInvitedLines: (institutionName, role) => [
        `Anda diundang untuk bergabung ke ${institutionName}`,
        `sebagai ${role}.`,
      ],
      claimLead: (role) =>
        `Buat akun Lombakita dengan email ini untuk menerima undangan sebagai ${role}.`,
      inboxLead: (role) =>
        `Buka kotak masuk Anda di Lombakita untuk menerima atau menolak undangan sebagai ${role}.`,
      expiryLine: (expiryDate) => `Undangan ini berlaku hingga ${expiryDate}.`,
    },
    team: {
      unnamedInviter: "Kapten tim",
      subject: (teamName, competitionTitle) =>
        `Undangan tim: ${teamName} untuk ${competitionTitle}`,
      heading: "Undangan tim Lombakita",
      textInvitedLines: (inviterName, competitionTitle) => [
        `${inviterName} mengundang Anda untuk bergabung dengan sebuah tim`,
        `pada lomba ${competitionTitle} di Lombakita.`,
      ],
      htmlInvitedSentence: (inviterName, competitionTitle) =>
        `${inviterName} mengundang Anda untuk bergabung dengan sebuah tim pada lomba ${competitionTitle}.`,
      teamLine: (teamName) => `tim: ${teamName}`,
      registeredTeamLine:
        "Tim ini sudah terdaftar. Jika Anda menerima undangan ini sebelum pendaftaran ditutup, Anda langsung terdaftar bersama tim.",
      claimLead: "Buat akun Lombakita dengan email ini untuk menerima atau menolak undangan.",
      inboxLead: "Buka kotak masuk Anda di Lombakita untuk menerima atau menolak undangan.",
      expiryLine: (registrationClosesAt) =>
        `Undangan ini berlaku hingga pendaftaran ditutup pada ${registrationClosesAt} WIB.`,
    },
  },
  en: {
    claimButton: "Sign up to accept",
    inboxButton: "Open inbox",
    notExpectedLine: "If you did not expect this invitation, ignore this email.",
    institution: {
      roleAfterAs: {
        institution_owner: "an institution owner",
        institution_staff: "an institution staff member",
        institution_member: "an institution member",
      },
      subject: (institutionName) => `Invitation to join ${institutionName} on Lombakita`,
      heading: "Lombakita invitation",
      textInvitedSentence: (institutionName, role) =>
        `You are invited to join ${institutionName} as ${role} on Lombakita.`,
      htmlInvitedLines: (institutionName, role) => [
        `You are invited to join ${institutionName}`,
        `as ${role}.`,
      ],
      claimLead: (role) =>
        `Create a Lombakita account with this email to accept the invitation as ${role}.`,
      inboxLead: (role) =>
        `Open your inbox on Lombakita to accept or decline the invitation as ${role}.`,
      expiryLine: (expiryDate) => `This invitation is valid until ${expiryDate}.`,
    },
    team: {
      unnamedInviter: "The team captain",
      subject: (teamName, competitionTitle) =>
        `Team invitation: ${teamName} for ${competitionTitle}`,
      heading: "Team invitation on Lombakita",
      textInvitedLines: (inviterName, competitionTitle) => [
        `${inviterName} invites you to join a team`,
        `for the competition ${competitionTitle} on Lombakita.`,
      ],
      htmlInvitedSentence: (inviterName, competitionTitle) =>
        `${inviterName} invites you to join a team for the competition ${competitionTitle}.`,
      teamLine: (teamName) => `Team: ${teamName}`,
      registeredTeamLine:
        "This team is already registered. If you accept this invitation before registration closes, you are registered with the team right away.",
      claimLead: "Create a Lombakita account with this email to accept or decline the invitation.",
      inboxLead: "Open your inbox on Lombakita to accept or decline the invitation.",
      expiryLine: (registrationClosesAt) =>
        `This invitation is valid until registration closes on ${registrationClosesAt} WIB.`,
    },
  },
};
