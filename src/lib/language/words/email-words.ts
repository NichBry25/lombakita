import type { WordsByLanguage } from "../words";

// The lines that several emails share. Inbox notices read the group link lead and the reason line
// here too.
type EmailWords = {
  greeting: (recipientName: string | null) => string;
  groupLinksLead: string;
  reasonLine: (reason: string) => string;
  openRegistrationsLine: (address: string) => string;
  seeRegistrationsLine: (address: string) => string;
  uploadDocumentsLine: (address: string, documentCount: number) => string;
  seeCompetitionLine: (address: string) => string;
  seeCompetitionStatusLine: (address: string) => string;
};

export const EMAIL_WORDS: WordsByLanguage<EmailWords> = {
  id: {
    greeting: (recipientName) => (recipientName ? `Hai ${recipientName},` : "Hai,"),
    groupLinksLead: "Gabung grup peserta:",
    reasonLine: (reason) => `Alasan: ${reason}`,
    openRegistrationsLine: (address) => `Buka pendaftaran Anda di ${address}.`,
    seeRegistrationsLine: (address) => `Lihat pendaftaran Anda di ${address}.`,
    uploadDocumentsLine: (address) => `Unggah dokumen Anda di ${address}.`,
    seeCompetitionLine: (address) => `Lihat lombanya di ${address}.`,
    seeCompetitionStatusLine: (address) => `Lihat status lomba di ${address}.`,
  },
  en: {
    greeting: (recipientName) => (recipientName ? `Hi ${recipientName},` : "Hi,"),
    groupLinksLead: "Join the participant group:",
    reasonLine: (reason) => `Reason: ${reason}`,
    openRegistrationsLine: (address) => `Open your registrations at ${address}.`,
    seeRegistrationsLine: (address) => `See your registrations at ${address}.`,
    uploadDocumentsLine: (address, documentCount) =>
      documentCount === 1
        ? `Upload your document at ${address}.`
        : `Upload your documents at ${address}.`,
    seeCompetitionLine: (address) => `See the competition at ${address}.`,
    seeCompetitionStatusLine: (address) => `See the status of the competition at ${address}.`,
  },
};
