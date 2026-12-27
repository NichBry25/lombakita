import {
  COMPETITION_UNDER_REVIEW_BODY,
  COMPETITION_UNDER_REVIEW_TITLE,
  REGISTRATION_PAUSED_NOTE,
} from "@/lib/competitions/competition-freeze-copy";
import { COMPETITION_HOST_CANNOT_JOIN_MESSAGE } from "@/lib/errors/error-copy";
import type { WordsByLanguage } from "../words";

type CompetitionPageWords = {
  backToListing: string;
  organizedBy: string;
  organizerUnverified: string;
  organizerVerified: string;
  poster: {
    missing: string;
    openLabel: string;
    openTooltip: string;
    previous: string;
    next: string;
    name: (title: string, number: number) => string;
  };
  underReviewTitle: string;
  underReviewBody: string;
  underReviewHelpLink: string;
  registrationPausedNote: string;
  hostCannotJoin: string;
  cancelledHeading: string;
  cancelledFallbackReason: string;
  cancelledOnLead: string;
  factsName: string;
  termsHeading: string;
  participants: string;
  cancellation: string;
  prizes: string;
  winners: string;
  cabangHeading: string;
  competitionDetailsHeading: string;
  teamSizeLabel: string;
  teamSize: {
    exactly: (size: number) => string;
    range: (min: number, max: number) => string;
    atLeast: (min: number) => string;
    atMost: (max: number) => string;
  };
  location: string;
  city: string;
  registrationFee: string;
  totalPrizes: string;
  registered: string;
  participantCount: (count: number) => string;
  minimumParticipants: string;
  entryCount: (count: number) => string;
  eligibility: string;
  cabangDescription: string;
  guidebook: string;
  openGuidebook: string;
  guidebookCopy: string;
  uploadedOn: (dateText: string) => string;
  eventDates: string;
  // Stands between the first and the last day of a range.
  dateRangeJoin: string;
  // Stands for the places a list is too long to name.
  otherPlaces: (count: number) => string;
  contact: string;
  notFilledIn: string;
  notStated: string;
  free: string;
  onlinePaymentSoon: string;
  // The number as this language separates it, for an amount or a count written by hand.
  numberText: (value: number) => string;
  feeBasis: { per_person: string; per_team: string };
  feeUntil: string;
  // Whether a fee line names its basis before or after the date its price ends.
  feeBasisPlace: "before_the_date" | "after_the_date";
  currentPrice: string;
  registrationCloses: string;
  registrationClosed: string;
  submissionDeadline: string;
  resultsAnnouncement: string;
  type: string;
  fee: string;
  firstPrize: string;
  topic: string;
  description: string;
  certificate: string;
  plusCertificate: string;
  winnerTeamName: (teamName: string) => string;
  reviewsHeading: string;
  reviewWriterWithoutName: string;
  allReviews: string;
  reviewCount: (count: number) => string;
  seeAllReviews: (count: number) => string;
  noReviews: string;
  reviewPagesName: string;
  reviewsOpenAfterResults: string;
  reviewsClosedByCancellation: string;
  takePartToReview: string;
  signInLink: string;
  afterSignInToReview: string;
  afterSignInToRegisterAndSave: string;
  visitOrganizerProfile: string;
  onlyCandidatesRegister: string;
  registrationSummaryName: string;
  report: string;
  moreFrom: (organizerName: string) => string;
  similarCompetitions: string;
};

export const COMPETITION_PAGE_WORDS: WordsByLanguage<CompetitionPageWords> = {
  id: {
    backToListing: "Kembali ke Lomba",
    organizedBy: "Diselenggarakan oleh",
    organizerUnverified: "· Belum terverifikasi",
    organizerVerified: "Terverifikasi",
    poster: {
      missing: "Penyelenggara belum mengunggah poster.",
      openLabel: "Lihat poster di tab baru",
      openTooltip: "Lihat poster",
      previous: "Poster sebelumnya",
      next: "Poster berikutnya",
      name: (title, number) => `Poster ${title} ${number}`,
    },
    underReviewTitle: COMPETITION_UNDER_REVIEW_TITLE,
    underReviewBody: COMPETITION_UNDER_REVIEW_BODY,
    underReviewHelpLink: "Apa yang terjadi selama pemeriksaan",
    registrationPausedNote: REGISTRATION_PAUSED_NOTE,
    hostCannotJoin: COMPETITION_HOST_CANNOT_JOIN_MESSAGE,
    cancelledHeading: "Lomba dibatalkan",
    cancelledFallbackReason: "Lomba ini tidak akan dilaksanakan.",
    cancelledOnLead: "Dibatalkan pada",
    factsName: "Ringkasan lomba",
    termsHeading: "Ketentuan",
    participants: "Peserta",
    cancellation: "Pembatalan",
    prizes: "Hadiah",
    winners: "Pemenang",
    cabangHeading: "Cabang lomba",
    competitionDetailsHeading: "Detail lomba",
    teamSizeLabel: "Ukuran tim",
    teamSize: {
      exactly: (size) => `${size} orang`,
      range: (min, max) => `${min}–${max} orang`,
      atLeast: (min) => `Min. ${min} orang`,
      atMost: (max) => `Maks. ${max} orang`,
    },
    location: "Lokasi",
    city: "Kota",
    registrationFee: "Biaya pendaftaran",
    totalPrizes: "Total hadiah",
    registered: "Terdaftar",
    participantCount: (count) => `${count.toLocaleString("id-ID")} peserta`,
    minimumParticipants: "Minimum peserta",
    entryCount: (count) => `${count} pendaftaran`,
    eligibility: "Kelayakan",
    cabangDescription: "Deskripsi cabang",
    guidebook: "Buku panduan",
    openGuidebook: "Buka buku panduan",
    guidebookCopy: "Salinan buku panduan",
    uploadedOn: (dateText) => `diunggah ${dateText}`,
    eventDates: "Pelaksanaan",
    dateRangeJoin: " sampai ",
    otherPlaces: (count) => `${count} tempat lain`,
    contact: "Kontak",
    notFilledIn: "Belum diisi",
    notStated: "Tidak disebut",
    free: "Gratis",
    onlinePaymentSoon: "Pembayaran online segera hadir.",
    numberText: (value) => value.toLocaleString("id-ID"),
    feeBasis: { per_person: "per orang", per_team: "per tim" },
    feeUntil: " sampai ",
    feeBasisPlace: "after_the_date",
    currentPrice: "Harga saat ini",
    registrationCloses: "Pendaftaran ditutup",
    registrationClosed: "Pendaftaran ditutup",
    submissionDeadline: "Batas pengumpulan karya",
    resultsAnnouncement: "Pengumuman hasil",
    type: "Jenis",
    fee: "Biaya",
    firstPrize: "Hadiah juara 1",
    topic: "Topik",
    description: "Deskripsi",
    certificate: "Sertifikat",
    plusCertificate: "+ sertifikat",
    winnerTeamName: (teamName) => `Anggota tim ${teamName}`,
    reviewsHeading: "Ulasan",
    reviewWriterWithoutName: "Peserta",
    allReviews: "Semua ulasan",
    reviewCount: (count) => `${count} ulasan`,
    seeAllReviews: (count) => `Lihat semua ulasan (${count})`,
    noReviews: "Belum ada ulasan.",
    reviewPagesName: "Halaman ulasan",
    reviewsOpenAfterResults: "Ulasan dibuka setelah hasil diumumkan.",
    reviewsClosedByCancellation: "Lomba ini dibatalkan, jadi tidak menerima ulasan.",
    takePartToReview: "Daftar dan ikuti lomba ini untuk memberi ulasan.",
    signInLink: "Masuk",
    afterSignInToReview: " sebagai kandidat untuk memberi ulasan.",
    afterSignInToRegisterAndSave: " sebagai kandidat untuk mendaftar dan menyimpan lomba ini.",
    visitOrganizerProfile: "Kunjungi profil penyelenggara bila Anda membutuhkan kepastian.",
    onlyCandidatesRegister: "Hanya akun kandidat yang dapat mendaftar.",
    registrationSummaryName: "Ringkasan pendaftaran",
    report: "Laporkan",
    moreFrom: (organizerName) => `Lainnya dari ${organizerName}`,
    similarCompetitions: "Lomba serupa",
  },
  en: {
    backToListing: "Back to Competitions",
    organizedBy: "Organized by",
    organizerUnverified: "· Not verified yet",
    organizerVerified: "Verified",
    poster: {
      missing: "The organizer has not uploaded a poster yet.",
      openLabel: "View poster in a new tab",
      openTooltip: "View poster",
      previous: "Previous poster",
      next: "Next poster",
      name: (title, number) => `Poster ${number} of ${title}`,
    },
    underReviewTitle: "Under review",
    underReviewBody:
      "Lombakita staff are checking this competition. New registrations are closed for now. Do not transfer money until the check is finished.",
    underReviewHelpLink: "What happens during the check",
    registrationPausedNote: "Registration has not reopened yet.",
    hostCannotJoin:
      "You are the owner or a staff member of this competition's organizer, so you cannot register for it.",
    cancelledHeading: "Competition canceled",
    cancelledFallbackReason: "This competition will not take place.",
    cancelledOnLead: "Canceled on",
    factsName: "Competition summary",
    termsHeading: "Terms",
    participants: "Participants",
    cancellation: "Cancellation",
    prizes: "Prizes",
    winners: "Winners",
    cabangHeading: "Competition branches",
    competitionDetailsHeading: "Competition details",
    teamSizeLabel: "Team size",
    teamSize: {
      exactly: (size) => (size === 1 ? "1 person" : `${size} people`),
      range: (min, max) => `${min}–${max} people`,
      atLeast: (min) => (min === 1 ? "Min. 1 person" : `Min. ${min} people`),
      atMost: (max) => (max === 1 ? "Max. 1 person" : `Max. ${max} people`),
    },
    location: "Location",
    city: "City",
    registrationFee: "Registration fee",
    totalPrizes: "Total prizes",
    registered: "Registered",
    participantCount: (count) =>
      count === 1 ? "1 participant" : `${count.toLocaleString("en-GB")} participants`,
    minimumParticipants: "Minimum participants",
    entryCount: (count) => (count === 1 ? "1 registration" : `${count} registrations`),
    eligibility: "Eligibility",
    cabangDescription: "Branch description",
    guidebook: "Guidebook",
    openGuidebook: "Open guidebook",
    guidebookCopy: "Guidebook copy",
    uploadedOn: (dateText) => `uploaded ${dateText}`,
    eventDates: "Competition dates",
    dateRangeJoin: " to ",
    otherPlaces: (count) => `${count} other places`,
    contact: "Contact",
    notFilledIn: "Not filled in",
    notStated: "Not stated",
    free: "Free",
    onlinePaymentSoon: "Online payment is coming soon.",
    numberText: (value) => value.toLocaleString("en-GB"),
    feeBasis: { per_person: "per person", per_team: "per team" },
    feeUntil: " until ",
    feeBasisPlace: "before_the_date",
    currentPrice: "Current price",
    registrationCloses: "Registration closes",
    registrationClosed: "Registration closed",
    submissionDeadline: "Submission deadline",
    resultsAnnouncement: "Results announcement",
    type: "Type",
    fee: "Fee",
    firstPrize: "First-place prize",
    topic: "Topic",
    description: "Description",
    certificate: "Certificate",
    plusCertificate: "+ certificate",
    winnerTeamName: (teamName) => `Members of team ${teamName}`,
    reviewsHeading: "Reviews",
    reviewWriterWithoutName: "Participant",
    allReviews: "All reviews",
    reviewCount: (count) => (count === 1 ? "1 review" : `${count} reviews`),
    seeAllReviews: (count) => `See all reviews (${count})`,
    noReviews: "No reviews yet.",
    reviewPagesName: "Review pages",
    reviewsOpenAfterResults: "Reviews open after the results are announced.",
    reviewsClosedByCancellation: "This competition was canceled, so it takes no reviews.",
    takePartToReview: "Register for and take part in this competition to leave a review.",
    signInLink: "Sign in",
    afterSignInToReview: " as a candidate to leave a review.",
    afterSignInToRegisterAndSave: " as a candidate to register for and save this competition.",
    visitOrganizerProfile: "Visit the organizer's profile if you need to confirm anything.",
    onlyCandidatesRegister: "Only candidate accounts can register.",
    registrationSummaryName: "Registration summary",
    report: "Report",
    moreFrom: (organizerName) => `More from ${organizerName}`,
    similarCompetitions: "Similar competitions",
  },
};
