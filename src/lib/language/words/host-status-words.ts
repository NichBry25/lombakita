import type { WordsByLanguage } from "../words";
import { ORGANIZATION_EMAIL_WORDS } from "./organization-email-words";
import { ROLE_STEP_WORDS } from "./role-step-words";

type HostStatusWords = {
  heading: string;
  quietLineLead: string;
  trustGuideLinkName: string;
  trusted: string;
  pendingWithoutTitle: string;
  pendingWithTitle: (competitionTitle: string) => string;
  trustRemoved: string;
  notTrusted: string;
  trustedWorkspaceStatus: string;
  trustedWorkspace: string;
  organizationEmailConfirmed: string;
};

const WAIT_ID = "Perkiraan 1x24 jam pada hari kerja.";
const WAIT_EN = "Estimated time: 24 hours on working days.";

// The sentences show the same example address as the organization email field beside them.
const EXAMPLE_ADDRESS_ID = ORGANIZATION_EMAIL_WORDS.id.placeholder;
const EXAMPLE_ADDRESS_EN = ORGANIZATION_EMAIL_WORDS.en.placeholder;

const TRUSTED_WORKSPACE_STATUS_ID = `Lomba yang Anda terbitkan di institusi dengan pemilik tepercaya langsung tayang. Di institusi lain, lomba pertama Anda diperiksa staf sebelum tayang. ${WAIT_ID}`;
const TRUSTED_WORKSPACE_STATUS_EN = `The competitions you publish in an institution with a trusted owner go live right away. In other institutions, your first competition is checked by staff before it goes live. ${WAIT_EN}`;

export const HOST_STATUS_WORDS: WordsByLanguage<HostStatusWords> = {
  id: {
    heading: "Status penyelenggara",
    quietLineLead: "Status penyelenggara:",
    trustGuideLinkName: ORGANIZATION_EMAIL_WORDS.id.trustGuideLinkName,
    trusted: ROLE_STEP_WORDS.id.trustedAccountNotice,
    pendingWithoutTitle: `Lomba Anda sedang diperiksa staf Lombakita. ${WAIT_ID}`,
    pendingWithTitle: (competitionTitle) =>
      `Lomba "${competitionTitle}" sedang diperiksa staf Lombakita. ${WAIT_ID}`,
    trustRemoved:
      "Status tepercaya akun Anda dicabut staf. Lomba berikutnya diperiksa staf sebelum tayang.",
    notTrusted: `Lomba pertama Anda diperiksa staf sebelum tayang. ${WAIT_ID} Agar lebih cepat, gunakan email organisasi agar langsung tayang, misalnya ${EXAMPLE_ADDRESS_ID}. Begitu kodenya cocok, lomba Anda langsung tayang tanpa pemeriksaan staf.`,
    trustedWorkspaceStatus: TRUSTED_WORKSPACE_STATUS_ID,
    trustedWorkspace: `${TRUSTED_WORKSPACE_STATUS_ID} Konfirmasi email organisasi agar langsung tayang di semua institusi, misalnya ${EXAMPLE_ADDRESS_ID}. Begitu kodenya cocok, lomba Anda langsung tayang tanpa pemeriksaan staf.`,
    organizationEmailConfirmed: `Email organisasi Anda sudah terkonfirmasi. Lomba pertama Anda tetap diperiksa staf sebelum tayang. ${WAIT_ID}`,
  },
  en: {
    heading: "Organizer status",
    quietLineLead: "Organizer status:",
    trustGuideLinkName: ORGANIZATION_EMAIL_WORDS.en.trustGuideLinkName,
    trusted: ROLE_STEP_WORDS.en.trustedAccountNotice,
    pendingWithoutTitle: `Your competition is being checked by Lombakita staff. ${WAIT_EN}`,
    pendingWithTitle: (competitionTitle) =>
      `The competition "${competitionTitle}" is being checked by Lombakita staff. ${WAIT_EN}`,
    trustRemoved:
      "Staff removed the trusted status of your account. Your next competition is checked by staff before it goes live.",
    notTrusted: `Your first competition is checked by staff before it goes live. ${WAIT_EN} To go faster, use an organization email, for example ${EXAMPLE_ADDRESS_EN}, so that it goes live right away. Once the code matches, your competitions go live right away without a staff check.`,
    trustedWorkspaceStatus: TRUSTED_WORKSPACE_STATUS_EN,
    trustedWorkspace: `${TRUSTED_WORKSPACE_STATUS_EN} Confirm an organization email, for example ${EXAMPLE_ADDRESS_EN}, so that your competitions go live right away in all institutions. Once the code matches, your competitions go live right away without a staff check.`,
    organizationEmailConfirmed: `Your organization email is confirmed. Your first competition is still checked by staff before it goes live. ${WAIT_EN}`,
  },
};
