import {
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FEE_WAVE_FIELD_LABELS,
  REPOST_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import type { WordsByLanguage } from "../words";

type CompetitionFieldKey =
  | "title"
  | "slug"
  | "description"
  | "topics"
  | "mode"
  | "location"
  | "locationCity"
  | "minTeamSize"
  | "maxTeamSize"
  | "registrationStartAt"
  | "registrationEndAt"
  | "eventStartAt"
  | "eventEndAt"
  | "resultAnnouncementAt"
  | "minimumParticipantEntries"
  | "feeAmount"
  | "feeCurrency"
  | "allowCancellation"
  | "cancellationCutoffDays";

type CompetitionFieldWords = {
  competition: Record<CompetitionFieldKey, string>;
  branch: Record<keyof typeof REPOST_CATEGORY_FIELD_LABELS, string>;
  repost: Record<keyof typeof REPOST_FIELD_LABELS, string>;
  feeWave: Record<keyof typeof REPOST_FEE_WAVE_FIELD_LABELS, string>;
  // A field of one branch among several, named by the branch's number and the field's label.
  ofBranch: (branchNumber: number, label: string) => string;
  groupLinks: {
    addName: string;
    linkLabel: (number: number) => string;
    noteLabel: (number: number) => string;
    notePlaceholder: string;
    removeName: (number: number) => string;
  };
};

export const COMPETITION_FIELD_WORDS: WordsByLanguage<CompetitionFieldWords> = {
  id: {
    competition: {
      title: "Judul",
      slug: "Slug",
      description: "Deskripsi",
      topics: "Topik",
      mode: "Format peserta (mode)",
      location: "Lokasi",
      locationCity: "Kota",
      minTeamSize: "Minimum anggota tim",
      maxTeamSize: "Maksimum anggota tim",
      registrationStartAt: "Pendaftaran mulai",
      registrationEndAt: "Pendaftaran berakhir",
      eventStartAt: "Acara mulai",
      eventEndAt: "Acara berakhir",
      resultAnnouncementAt: "Pengumuman hasil",
      minimumParticipantEntries: "Minimum peserta",
      feeAmount: "Biaya",
      feeCurrency: "Mata uang biaya",
      allowCancellation: "Pembatalan oleh peserta",
      cancellationCutoffDays: "Batas pembatalan",
    },
    branch: REPOST_CATEGORY_FIELD_LABELS,
    repost: REPOST_FIELD_LABELS,
    feeWave: REPOST_FEE_WAVE_FIELD_LABELS,
    ofBranch: (branchNumber, label) => `Cabang ${branchNumber}: ${label}`,
    groupLinks: {
      addName: "Tambah tautan grup",
      linkLabel: (number) => `Tautan grup ${number}`,
      noteLabel: (number) => `Keterangan ${number}`,
      notePlaceholder: "Contoh: Grup WhatsApp peserta",
      removeName: (number) => `Hapus tautan grup ${number}`,
    },
  },
  en: {
    competition: {
      title: "Title",
      slug: "Slug",
      description: "Description",
      topics: "Topics",
      mode: "Participant format (mode)",
      location: "Location",
      locationCity: "City",
      minTeamSize: "Minimum team members",
      maxTeamSize: "Maximum team members",
      registrationStartAt: "Registration opens",
      registrationEndAt: "Registration closes",
      eventStartAt: "Event start",
      eventEndAt: "Event end",
      resultAnnouncementAt: "Results announcement",
      minimumParticipantEntries: "Minimum participants",
      feeAmount: "Fee",
      feeCurrency: "Fee currency",
      allowCancellation: "Cancellation by participants",
      cancellationCutoffDays: "Cancellation deadline",
    },
    branch: {
      title: "Branch name",
      registrationEnd: "Registration closes",
      submissionDeadline: "Submission deadline",
      audience: "Audience",
      mode: "Individual or team",
      minTeamSize: "Minimum team members",
      maxTeamSize: "Maximum team members",
      feeState: "Registration fee",
      feeBasis: "Fee is charged",
      feeWaves: "Fee periods",
      prizeTotalAmount: "Total prizes (rupiah)",
      prizeFirstAmount: "First place prize (rupiah)",
      topics: "Topics",
      description: "Branch description",
      minimumParticipantEntries: "Minimum participants",
      groupLinks: "Group links",
      resultAnnouncement: "Results announcement date",
      registrationUrl: "Registration link",
      guidebookUrl: "Guidebook link",
      guidebookFileId: "Guidebook file",
      registrationStartDate: "Registration opens",
      eventStartDate: "Event start",
      eventEndDate: "Event end",
      resultAnnouncementDate: "Results announcement",
      location: "Location",
      locationCity: "City",
      prizes: "Prizes",
    },
    repost: {
      title: "Title",
      organizerDisplayName: "Organizer name",
      organizerWebsiteUrl: "Organizer website",
      originalPostUrl: "Original post link",
      sourcePlatform: "Platform",
      sourcePlatformOther: "Platform name",
      sourceAccount: "Organizer account",
      sourceTakenOn: "Date the post was taken",
      registrationUrl: "Registration link",
      guidebookUrl: "Guidebook link",
      registrationStartDate: "Registration opens",
      eventStartDate: "Event start",
      eventEndDate: "Event end",
      resultAnnouncementDate: "Results announcement",
      awardingDate: "Award ceremony",
      location: "Location",
      locationCity: "City",
      description: "Competition description",
      contacts: "Contacts",
      categories: "Competition branches",
    },
    feeWave: { amount: "Fee (rupiah)", endsOn: "Until date" },
    ofBranch: (branchNumber, label) => `Branch ${branchNumber}: ${label}`,
    groupLinks: {
      addName: "Add group link",
      linkLabel: (number) => `Group link ${number}`,
      noteLabel: (number) => `Description ${number}`,
      notePlaceholder: "Example: participants' WhatsApp group",
      removeName: (number) => `Remove group link ${number}`,
    },
  },
};
