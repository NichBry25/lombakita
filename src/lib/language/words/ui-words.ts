import type { WordsByLanguage } from "../words";

// The words the shared controls write themselves. A label or a name that a caller hands to a
// control belongs to the word file of that caller.
type UiWords = {
  backArrow: {
    plainName: string;
    nameWithPage: (pageName: string) => string;
  };
  pagination: {
    previousName: string;
    nextName: string;
    position: (page: number, totalPages: number) => string;
  };
  tablePaging: {
    rowsPerPageLabel: string;
    rowsChoice: (rowCount: number) => string;
    shownRange: (firstRow: number, lastRow: number, totalRows: number) => string;
    readingStatus: string;
  };
  table: {
    emptyCellName: string;
  };
  filterDropdown: {
    searchFieldName: (lowercasedLabel: string) => string;
    searchFieldPlaceholder: (lowercasedLabel: string) => string;
    noMatch: (label: string) => string;
  };
  selectField: {
    placeholder: string;
  };
  // A space leads each marker, because it follows the field's label.
  fieldMarker: {
    required: string;
    optional: string;
  };
  searchSuggest: {
    clearButtonName: string;
    submitButton: string;
    searching: string;
    noMatch: string;
  };
  clearButtonNames: {
    date: string;
    time: string;
    "datetime-local": string;
  };
  passwordField: {
    showButtonName: string;
    hideButtonName: string;
  };
  characterLimit: {
    reached: (maxLength: number) => string;
    charactersLeft: (count: number) => string;
  };
  toast: {
    closeButtonName: string;
    regionName: string;
  };
  pageTransition: {
    defaultMessage: string;
  };
  scrollArrows: {
    backName: string;
    forwardName: string;
  };
  starRating: {
    ratingName: (shownStars: string) => string;
  };
  stepIndicator: {
    backButtonName: string;
    positionLead: (currentStep: number, totalSteps: number) => string;
  };
  loadingNames: {
    form: string;
    list: string;
    detail: string;
    data: string;
    dashboard: string;
    page: string;
    auth: string;
    reviews: string;
    redirecting: string;
    verificationRequest: string;
    emailVerification: string;
    roleVerification: string;
    forgotPasswordPage: string;
    newPasswordPage: string;
    changePasswordPage: string;
    twoStepEnrolment: string;
    twoStepChallenge: string;
    candidateDashboard: string;
    registration: string;
    results: string;
    registrationForm: string;
    inbox: string;
    profile: string;
    profileEditor: string;
    savedCompetitions: string;
    auditLog: string;
    competitionEditor: string;
    organizerCompetition: string;
    participantDetails: string;
    participants: string;
    paymentVerification: string;
    institutionCompetitions: string;
    competitionForm: string;
    serviceFees: string;
    institutionSettings: string;
    institutionMembers: string;
    institutionVerification: string;
    institutionForm: string;
    organizerDashboard: string;
    repostForm: string;
    repost: string;
    repostList: string;
    repostClaim: string;
    featuredPlacement: string;
    organizerChecks: string;
    staffInstitutions: string;
    moderation: string;
    verificationQueue: string;
    platformOperations: string;
    incompleteDrafts: string;
    draftsToReview: string;
    staffReposts: string;
    financeOperations: string;
    feeRules: string;
    paymentDetail: string;
    paymentDisputes: string;
    heldPayments: string;
    domainWatch: string;
    removalLog: string;
  };
  uploadProgress: {
    barName: string;
  };
};

export const UI_WORDS: WordsByLanguage<UiWords> = {
  id: {
    backArrow: {
      plainName: "Kembali",
      nameWithPage: (pageName) => `Kembali ke ${pageName}`,
    },
    pagination: {
      previousName: "Sebelumnya",
      nextName: "Selanjutnya",
      position: (page, totalPages) => `Halaman ${page} dari ${totalPages}`,
    },
    tablePaging: {
      rowsPerPageLabel: "Baris per halaman",
      rowsChoice: (rowCount) => `${rowCount} baris`,
      shownRange: (firstRow, lastRow, totalRows) => `${firstRow}–${lastRow} dari ${totalRows}`,
      readingStatus: "Memuat daftar...",
    },
    table: {
      emptyCellName: "Tidak ada",
    },
    filterDropdown: {
      searchFieldName: (lowercasedLabel) => `Cari ${lowercasedLabel}`,
      searchFieldPlaceholder: (lowercasedLabel) => `Cari ${lowercasedLabel}…`,
      noMatch: (label) => `${label} tidak ditemukan`,
    },
    selectField: {
      placeholder: "Pilih...",
    },
    fieldMarker: {
      required: " (wajib)",
      optional: " (opsional)",
    },
    searchSuggest: {
      clearButtonName: "Hapus pencarian",
      submitButton: "Cari",
      searching: "Mencari…",
      noMatch: "Tidak ada yang cocok.",
    },
    clearButtonNames: {
      date: "Kosongkan tanggal",
      time: "Kosongkan jam",
      "datetime-local": "Kosongkan tanggal dan jam",
    },
    passwordField: {
      showButtonName: "Tampilkan password",
      hideButtonName: "Sembunyikan password",
    },
    characterLimit: {
      reached: (maxLength) => `Batas ${maxLength} karakter tercapai.`,
      charactersLeft: (count) => `Sisa ${count} karakter`,
    },
    toast: {
      closeButtonName: "Tutup notifikasi",
      regionName: "Notifikasi",
    },
    pageTransition: {
      defaultMessage: "Memproses…",
    },
    scrollArrows: {
      backName: "Tanggal sebelumnya",
      forwardName: "Tanggal berikutnya",
    },
    starRating: {
      ratingName: (shownStars) => `${shownStars} dari 5 bintang`,
    },
    stepIndicator: {
      backButtonName: "Kembali ke langkah sebelumnya",
      positionLead: (currentStep, totalSteps) => `Langkah ${currentStep} dari ${totalSteps}: `,
    },
    loadingNames: {
      form: "Memuat formulir",
      list: "Memuat daftar",
      detail: "Memuat detail",
      data: "Memuat data",
      dashboard: "Memuat dasbor",
      page: "Memuat halaman",
      auth: "Memuat autentikasi",
      reviews: "Memuat ulasan",
      redirecting: "Mengalihkan",
      verificationRequest: "Memuat permintaan verifikasi",
      emailVerification: "Memuat verifikasi email",
      roleVerification: "Memuat verifikasi peran",
      forgotPasswordPage: "Memuat halaman atur ulang password",
      newPasswordPage: "Memuat halaman buat password baru",
      changePasswordPage: "Memuat halaman ubah password",
      twoStepEnrolment: "Memuat pengaktifan verifikasi dua langkah",
      twoStepChallenge: "Memuat verifikasi dua langkah",
      candidateDashboard: "Memuat dasbor kandidat",
      registration: "Memuat pendaftaran",
      results: "Memuat hasil",
      registrationForm: "Memuat formulir pendaftaran",
      inbox: "Memuat kotak masuk",
      profile: "Memuat profil",
      profileEditor: "Memuat editor profil",
      savedCompetitions: "Memuat lomba tersimpan",
      auditLog: "Memuat log audit",
      competitionEditor: "Memuat editor lomba",
      organizerCompetition: "Memuat lomba",
      participantDetails: "Memuat detail peserta",
      participants: "Memuat peserta",
      paymentVerification: "Memuat bukti transfer",
      institutionCompetitions: "Memuat lomba institusi",
      competitionForm: "Memuat formulir lomba",
      serviceFees: "Memuat tagihan biaya layanan",
      institutionSettings: "Memuat pengaturan institusi",
      institutionMembers: "Memuat anggota institusi",
      institutionVerification: "Memuat verifikasi institusi",
      institutionForm: "Memuat formulir institusi",
      organizerDashboard: "Memuat dasbor perekrut",
      repostForm: "Memuat formulir repost",
      repost: "Memuat repost",
      repostList: "Memuat repost Anda",
      repostClaim: "Memuat klaim Anda",
      featuredPlacement: "Memuat penempatan unggulan",
      organizerChecks: "Memuat pemeriksaan penyelenggara",
      staffInstitutions: "Memuat institusi",
      moderation: "Memuat moderasi",
      verificationQueue: "Memuat antrean verifikasi institusi",
      platformOperations: "Memuat Platform Operations",
      incompleteDrafts: "Memuat draf yang kurang lengkap",
      draftsToReview: "Memuat draf yang perlu ditinjau",
      staffReposts: "Memuat daftar repost",
      financeOperations: "Memuat Finance Operations",
      feeRules: "Memuat aturan biaya platform",
      paymentDetail: "Memuat rincian pembayaran",
      paymentDisputes: "Memuat sengketa pembayaran",
      heldPayments: "Memuat pembayaran tertahan",
      domainWatch: "Memuat pantauan domain",
      removalLog: "Memuat log penghapusan",
    },
    uploadProgress: {
      barName: "Berkas sedang diunggah",
    },
  },
  en: {
    backArrow: {
      plainName: "Back",
      nameWithPage: (pageName) => `Back to ${pageName}`,
    },
    pagination: {
      previousName: "Previous",
      nextName: "Next",
      position: (page, totalPages) => `Page ${page} of ${totalPages}`,
    },
    tablePaging: {
      rowsPerPageLabel: "Rows per page",
      rowsChoice: (rowCount) => `${rowCount} rows`,
      shownRange: (firstRow, lastRow, totalRows) => `${firstRow}–${lastRow} of ${totalRows}`,
      readingStatus: "Loading list...",
    },
    table: {
      emptyCellName: "None",
    },
    filterDropdown: {
      searchFieldName: (lowercasedLabel) => `Search ${lowercasedLabel}`,
      searchFieldPlaceholder: (lowercasedLabel) => `Search ${lowercasedLabel}…`,
      noMatch: (label) => `${label} not found`,
    },
    selectField: {
      placeholder: "Choose...",
    },
    fieldMarker: {
      required: " (required)",
      optional: " (optional)",
    },
    searchSuggest: {
      clearButtonName: "Clear search",
      submitButton: "Search",
      searching: "Searching…",
      noMatch: "No matches.",
    },
    clearButtonNames: {
      date: "Clear date",
      time: "Clear time",
      "datetime-local": "Clear date and time",
    },
    passwordField: {
      showButtonName: "Show password",
      hideButtonName: "Hide password",
    },
    characterLimit: {
      reached: (maxLength) => `You have reached the ${maxLength} character limit.`,
      charactersLeft: (count) => (count === 1 ? "1 character left" : `${count} characters left`),
    },
    toast: {
      closeButtonName: "Close notification",
      regionName: "Notifications",
    },
    pageTransition: {
      defaultMessage: "Processing…",
    },
    scrollArrows: {
      backName: "Earlier dates",
      forwardName: "Later dates",
    },
    starRating: {
      ratingName: (shownStars) => `${shownStars} out of 5 stars`,
    },
    stepIndicator: {
      backButtonName: "Back to the previous step",
      positionLead: (currentStep, totalSteps) => `Step ${currentStep} of ${totalSteps}: `,
    },
    loadingNames: {
      form: "Loading form",
      list: "Loading list",
      detail: "Loading details",
      data: "Loading data",
      dashboard: "Loading dashboard",
      page: "Loading page",
      auth: "Loading sign-in",
      reviews: "Loading reviews",
      redirecting: "Redirecting",
      verificationRequest: "Loading verification request",
      emailVerification: "Loading email verification",
      roleVerification: "Loading role verification",
      forgotPasswordPage: "Loading reset password page",
      newPasswordPage: "Loading new password page",
      changePasswordPage: "Loading change password page",
      twoStepEnrolment: "Loading two-step verification setup",
      twoStepChallenge: "Loading two-step verification",
      candidateDashboard: "Loading Candidate Dashboard",
      registration: "Loading registration",
      results: "Loading results",
      registrationForm: "Loading registration form",
      inbox: "Loading inbox",
      profile: "Loading profile",
      profileEditor: "Loading profile editor",
      savedCompetitions: "Loading saved competitions",
      auditLog: "Loading audit log",
      competitionEditor: "Loading competition editor",
      organizerCompetition: "Loading competition",
      participantDetails: "Loading participant details",
      participants: "Loading participants",
      paymentVerification: "Loading payment verification",
      institutionCompetitions: "Loading competitions",
      competitionForm: "Loading competition form",
      serviceFees: "Loading recorded service fees",
      institutionSettings: "Loading institution settings",
      institutionMembers: "Loading institution members",
      institutionVerification: "Loading checkmark page",
      institutionForm: "Loading institution form",
      organizerDashboard: "Loading Organizer Dashboard",
      repostForm: "Loading repost form",
      repost: "Loading repost",
      repostList: "Loading your reposts",
      repostClaim: "Loading the claim page",
      featuredPlacement: "Loading featured placement",
      organizerChecks: "Loading organizer checks",
      staffInstitutions: "Loading institutions",
      moderation: "Loading moderation",
      verificationQueue: "Loading institution verification queue",
      platformOperations: "Loading Platform Operations",
      incompleteDrafts: "Loading incomplete drafts",
      draftsToReview: "Loading drafts to review",
      staffReposts: "Loading repost list",
      financeOperations: "Loading Finance Operations",
      feeRules: "Loading platform fee rules",
      paymentDetail: "Loading payment details",
      paymentDisputes: "Loading payment disputes",
      heldPayments: "Loading payments on hold",
      domainWatch: "Loading domain watch",
      removalLog: "Loading removal log",
    },
    uploadProgress: {
      barName: "File is uploading",
    },
  },
};

// A loading file cannot wait for the language of the request, so it hands down both names.
export function loadingNamePairOf(name: keyof UiWords["loadingNames"]): WordsByLanguage<string> {
  return { id: UI_WORDS.id.loadingNames[name], en: UI_WORDS.en.loadingNames[name] };
}
