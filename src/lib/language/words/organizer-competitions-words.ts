import type { WordsByLanguage } from "../words";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";
import { INSTITUTION_FRAME_WORDS } from "./institution-frame-words";
import { ORGANIZER_DASHBOARD_WORDS } from "./organizer-dashboard-words";
import { UI_WORDS } from "./ui-words";

type CreateRefusalCode =
  | "recruiter_role_not_verified"
  | "recruiter_tier_insufficient"
  | "competition_invalid_value"
  | "competition_topics_invalid"
  | "competition_topics_invalid_value"
  | "competition_topics_duplicate"
  | "competition_topics_too_many"
  | "competition_slug_taken"
  | "institution_suspended";

type OrganizerCompetitionsWords = {
  requestFailed: string;
  notSent: string;
  list: {
    title: string;
    description: (institutionName: string) => string;
    createName: string;
    heading: string;
    statusFilterName: string;
    allFilter: string;
    draftFilter: string;
    publishedFilter: string;
    finishedFilter: string;
    finishedStatus: string;
    searchPlaceholder: string;
    searchName: string;
    searchButton: string;
    loadingName: string;
    emptyTitle: string;
    emptyDescription: string;
    firstDraftButton: string;
    noMatchTitle: string;
    tryOtherStatus: string;
    tryOtherWordOrStatus: string;
    clearFilters: string;
    continueLink: string;
    participantsLink: string;
    pagingName: string;
    refusals: Record<"forbidden", string>;
  };
  create: {
    title: string;
    basicsHeading: string;
    contactsHeading: string;
    titleLabel: string;
    titleHelp: string;
    descriptionLabel: string;
    slugLabel: string;
    slugHelp: string;
    guidebookLabel: string;
    uploadName: string;
    uploadButton: string;
    fillContactsName: string;
    backName: string;
    continueButton: string;
    creating: string;
    draftNeeds: string;
    refusals: Record<CreateRefusalCode, string>;
  };
};

export const ORGANIZER_COMPETITIONS_WORDS: WordsByLanguage<OrganizerCompetitionsWords> = {
  id: {
    requestFailed: "Permintaan gagal diproses.",
    notSent: COMPETITION_REFUSAL_WORDS.id.requestNotSent,
    list: {
      title: INSTITUTION_FRAME_WORDS.id.sections.competitions.label,
      description: (institutionName) =>
        `Kelola seluruh lomba yang diterbitkan melalui ${institutionName}.`,
      createName: "Buat lomba",
      heading: "Daftar lomba",
      statusFilterName: "Status",
      allFilter: ORGANIZER_DASHBOARD_WORDS.id.table.allFilter,
      draftFilter: ORGANIZER_DASHBOARD_WORDS.id.competitionStatuses.draft,
      publishedFilter: ORGANIZER_DASHBOARD_WORDS.id.competitionStatuses.published,
      finishedFilter: ORGANIZER_DASHBOARD_WORDS.id.finishedStatus,
      finishedStatus: ORGANIZER_DASHBOARD_WORDS.id.finishedStatus,
      searchPlaceholder: "Cari judul atau slug…",
      searchName: "Cari lomba",
      searchButton: "Cari",
      loadingName: "Memuat lomba",
      emptyTitle: ORGANIZER_DASHBOARD_WORDS.id.table.emptyTitle,
      emptyDescription: "Draf lomba yang Anda buat akan muncul di sini.",
      firstDraftButton: "Buat draf pertama",
      noMatchTitle: "Belum ada lomba yang cocok",
      tryOtherStatus: "Coba pilih status lain.",
      tryOtherWordOrStatus: "Coba kata atau status lain.",
      clearFilters: "Bersihkan filter",
      continueLink: "Lanjutkan",
      participantsLink: "Peserta",
      pagingName: "Halaman lomba",
      refusals: { forbidden: "Anda tidak memiliki akses ke lomba institusi ini." },
    },
    create: {
      title: "Buat lomba",
      basicsHeading: "Informasi utama",
      contactsHeading: "Kontak panitia",
      titleLabel: "Judul",
      titleHelp: "5 sampai 200 karakter.",
      descriptionLabel: "Deskripsi",
      slugLabel: "Slug",
      slugHelp: "Gunakan huruf kecil, angka, dan tanda hubung.",
      guidebookLabel: "Tautan buku panduan",
      uploadName: "Unggah buku panduan",
      uploadButton: "Unggah",
      fillContactsName: "Isi kontak panitia",
      backName: UI_WORDS.id.backArrow.nameWithPage(
        INSTITUTION_FRAME_WORDS.id.sections.competitions.label,
      ),
      continueButton: "Lanjut",
      creating: "Membuat lomba…",
      draftNeeds: "Isi Judul dan pilih minimal satu topik terlebih dahulu.",
      refusals: {
        recruiter_role_not_verified:
          "Verifikasi akun penyelenggara Anda terlebih dahulu untuk membuat lomba.",
        recruiter_tier_insufficient:
          "Selesaikan verifikasi penyelenggara untuk dapat membuat lomba.",
        competition_invalid_value: "Periksa judul, slug, dan topik lalu coba lagi.",
        competition_topics_invalid: "Pilih minimal satu topik.",
        competition_topics_invalid_value: "Pilih topik dari daftar yang tersedia.",
        competition_topics_duplicate: "Satu topik hanya dapat dipilih sekali.",
        competition_topics_too_many: "Maksimal 5 topik.",
        competition_slug_taken:
          "Slug ini sudah dipakai lomba lain di institusi ini. Pilih slug lain.",
        institution_suspended: "Institusi ini sedang ditangguhkan oleh tim Lombakita.",
      },
    },
  },
  en: {
    requestFailed: "Could not process the request.",
    notSent: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
    list: {
      title: INSTITUTION_FRAME_WORDS.en.sections.competitions.label,
      description: (institutionName) =>
        `Manage all the competitions published through ${institutionName}.`,
      createName: "Create competition",
      heading: "Competition list",
      statusFilterName: "Status",
      allFilter: ORGANIZER_DASHBOARD_WORDS.en.table.allFilter,
      draftFilter: ORGANIZER_DASHBOARD_WORDS.en.competitionStatuses.draft,
      publishedFilter: ORGANIZER_DASHBOARD_WORDS.en.competitionStatuses.published,
      finishedFilter: ORGANIZER_DASHBOARD_WORDS.en.finishedStatus,
      finishedStatus: ORGANIZER_DASHBOARD_WORDS.en.finishedStatus,
      searchPlaceholder: "Search title or slug…",
      searchName: "Search competitions",
      searchButton: "Search",
      loadingName: "Loading competitions",
      emptyTitle: ORGANIZER_DASHBOARD_WORDS.en.table.emptyTitle,
      emptyDescription: "Draft competitions you create will appear here.",
      firstDraftButton: "Create your first draft",
      noMatchTitle: "No matching competitions yet",
      tryOtherStatus: "Try another status.",
      tryOtherWordOrStatus: "Try another word or status.",
      clearFilters: "Clear filters",
      continueLink: "Continue",
      participantsLink: "Participants",
      pagingName: "Competition pages",
      refusals: { forbidden: "You do not have access to the competitions of this institution." },
    },
    create: {
      title: "Create competition",
      basicsHeading: "Main information",
      contactsHeading: "Committee contacts",
      titleLabel: "Title",
      titleHelp: "5 to 200 characters.",
      descriptionLabel: "Description",
      slugLabel: "Slug",
      slugHelp: "Use lowercase letters, numbers and hyphens.",
      guidebookLabel: "Guidebook link",
      uploadName: "Upload guidebook",
      uploadButton: "Upload",
      fillContactsName: "Add committee contacts",
      backName: UI_WORDS.en.backArrow.nameWithPage(
        INSTITUTION_FRAME_WORDS.en.sections.competitions.label,
      ),
      continueButton: "Continue",
      creating: "Creating the competition…",
      draftNeeds: "Fill in the Title and choose at least one topic first.",
      refusals: {
        recruiter_role_not_verified: "Verify your organizer account first to create a competition.",
        recruiter_tier_insufficient: "Finish organizer verification to create a competition.",
        competition_invalid_value: "Check the title, the slug and the topics, then try again.",
        competition_topics_invalid: "Choose at least one topic.",
        competition_topics_invalid_value: "Choose topics from the list.",
        competition_topics_duplicate: "Each topic can be chosen only once.",
        competition_topics_too_many: "At most 5 topics.",
        competition_slug_taken:
          "Another competition in this institution already uses this slug. Choose another slug.",
        institution_suspended: "This institution is suspended by Lombakita staff.",
      },
    },
  },
};
