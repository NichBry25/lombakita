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

type BranchFieldKey =
  | "title"
  | "registrationEnd"
  | "submissionDeadline"
  | "audience"
  | "mode"
  | "minTeamSize"
  | "maxTeamSize"
  | "feeState"
  | "feeBasis"
  | "feeWaves"
  | "prizeTotalAmount"
  | "prizeFirstAmount"
  | "topics"
  | "description"
  | "minimumParticipantEntries"
  | "groupLinks"
  | "resultAnnouncement"
  | "registrationUrl"
  | "registrationInstructions"
  | "guidebookUrl"
  | "guidebookFileId"
  | "registrationStartDate"
  | "eventStartDate"
  | "eventEndDate"
  | "resultAnnouncementDate"
  | "location"
  | "locationCity"
  | "prizes";

type RepostFieldKey =
  | "title"
  | "organizerDisplayName"
  | "organizerWebsiteUrl"
  | "originalPostUrl"
  | "sourcePlatform"
  | "sourcePlatformOther"
  | "sourceAccount"
  | "sourceTakenOn"
  | "registrationUrl"
  | "guidebookUrl"
  | "registrationStartDate"
  | "eventStartDate"
  | "eventEndDate"
  | "resultAnnouncementDate"
  | "awardingDate"
  | "location"
  | "locationCity"
  | "description"
  | "contacts"
  | "categories";

type FeeWaveFieldKey = "amount" | "endsOn" | "name";

type CompetitionFieldWords = {
  competition: Record<CompetitionFieldKey, string>;
  branch: Record<BranchFieldKey, string>;
  repost: Record<RepostFieldKey, string>;
  feeWave: Record<FeeWaveFieldKey, string>;
  // A field of one branch among several, named by the branch's number and the field's label.
  ofBranch: (branchNumber: number, label: string) => string;
  // What a draft of the Instagram reader lacks, where no field has a label for it.
  workerMissing: { poster: string; otherField: string; registrationPast: string };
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
    branch: {
      title: "Nama cabang",
      registrationEnd: "Pendaftaran ditutup",
      submissionDeadline: "Batas pengumpulan karya",
      audience: "Audiens",
      mode: "Individu atau tim",
      minTeamSize: "Anggota tim minimum",
      maxTeamSize: "Anggota tim maksimum",
      feeState: "Biaya pendaftaran",
      feeBasis: "Biaya dihitung",
      feeWaves: "Gelombang biaya",
      prizeTotalAmount: "Total hadiah (rupiah)",
      prizeFirstAmount: "Hadiah juara 1 (rupiah)",
      topics: "Topik",
      description: "Deskripsi cabang",
      minimumParticipantEntries: "Minimum peserta",
      groupLinks: "Tautan grup",
      resultAnnouncement: "Tanggal pengumuman hasil",
      registrationUrl: "Tautan pendaftaran",
      registrationInstructions: "Cara/ketentuan mendaftar",
      guidebookUrl: "Tautan buku panduan",
      guidebookFileId: "Berkas buku panduan",
      registrationStartDate: "Pendaftaran dibuka",
      eventStartDate: "Pelaksanaan mulai",
      eventEndDate: "Pelaksanaan selesai",
      resultAnnouncementDate: "Pengumuman hasil",
      location: "Lokasi",
      locationCity: "Kota",
      prizes: "Hadiah",
    },
    repost: {
      title: "Judul",
      organizerDisplayName: "Nama penyelenggara",
      organizerWebsiteUrl: "Situs penyelenggara",
      originalPostUrl: "Tautan postingan sumber",
      sourcePlatform: "Platform",
      sourcePlatformOther: "Nama platform",
      sourceAccount: "Akun penyelenggara",
      sourceTakenOn: "Tanggal postingan diambil",
      registrationUrl: "Tautan pendaftaran",
      guidebookUrl: "Tautan buku panduan",
      registrationStartDate: "Pendaftaran dibuka",
      eventStartDate: "Acara mulai",
      eventEndDate: "Acara selesai",
      resultAnnouncementDate: "Pengumuman hasil",
      awardingDate: "Penganugerahan",
      location: "Lokasi",
      locationCity: "Kota",
      description: "Deskripsi lomba",
      contacts: "Kontak",
      categories: "Cabang lomba",
    },
    feeWave: {
      amount: "Biaya (rupiah)",
      endsOn: "Sampai tanggal",
      name: "Nama harga",
    },
    ofBranch: (branchNumber, label) => `Cabang ${branchNumber}: ${label}`,
    workerMissing: {
      poster: "Poster",
      otherField: "Kolom lain",
      registrationPast: "Pendaftaran sudah ditutup",
    },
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
      registrationInstructions: "Registration steps and terms",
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
      originalPostUrl: "Source post link",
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
    feeWave: { amount: "Fee (rupiah)", endsOn: "Until date", name: "Price name" },
    ofBranch: (branchNumber, label) => `Branch ${branchNumber}: ${label}`,
    workerMissing: {
      poster: "Poster",
      otherField: "Another field",
      registrationPast: "Registration has already closed",
    },
    groupLinks: {
      addName: "Add group link",
      linkLabel: (number) => `Group link ${number}`,
      noteLabel: (number) => `Description ${number}`,
      notePlaceholder: "Example: participants' WhatsApp group",
      removeName: (number) => `Remove group link ${number}`,
    },
  },
};
