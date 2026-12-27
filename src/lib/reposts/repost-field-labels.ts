// The names the repost form prints on its fields. A refusal names a field with the same words, so a
// staff member never reads a code name. Client-safe.
export const REPOST_FIELD_LABELS = {
  title: "Judul",
  organizerDisplayName: "Nama penyelenggara",
  organizerWebsiteUrl: "Situs penyelenggara",
  originalPostUrl: "Tautan postingan asli",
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
} as const;

export const REPOST_CATEGORY_FIELD_LABELS = {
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
  guidebookUrl: "Tautan buku panduan",
  guidebookFileId: "Berkas buku panduan",
  registrationStartDate: "Pendaftaran dibuka",
  eventStartDate: "Pelaksanaan mulai",
  eventEndDate: "Pelaksanaan selesai",
  resultAnnouncementDate: "Pengumuman hasil",
  location: "Lokasi",
  locationCity: "Kota",
  prizes: "Hadiah",
} as const;

export const REPOST_FEE_WAVE_FIELD_LABELS = {
  amount: "Biaya (rupiah)",
  endsOn: "Sampai tanggal",
} as const;

export const REPOST_GROUP_LINK_FIELD_LABELS = {
  url: "Tautan grup",
  description: "Keterangan tautan grup",
} as const;

const CATEGORY_MISSING_KEY = /^categories\.(\d+)\.(\w+)$/;

const isKeyOf = <T extends object>(labels: T, key: string): key is Extract<keyof T, string> =>
  Object.hasOwn(labels, key);

/** The words staff read for one entry of a worker draft's missing fields. */
export const workerMissingFieldLabelOf = (key: string): string => {
  if (isKeyOf(REPOST_FIELD_LABELS, key)) return REPOST_FIELD_LABELS[key];
  if (key === "images") return "Poster";
  const categoryMatch = CATEGORY_MISSING_KEY.exec(key);
  if (categoryMatch === null) return "Kolom lain";
  const [, position, field] = categoryMatch;
  if (position === undefined || field === undefined) return "Kolom lain";
  const categoryName = `Cabang ${Number(position) + 1}`;
  if (field === "registrationEndPast") return `${categoryName}: Pendaftaran sudah ditutup`;
  if (isKeyOf(REPOST_CATEGORY_FIELD_LABELS, field)) {
    return `${categoryName}: ${REPOST_CATEGORY_FIELD_LABELS[field]}`;
  }
  return "Kolom lain";
};

/** The missing fields of a worker draft as one line, a label that repeats kept once. */
export const workerMissingFieldsText = (keys: readonly string[]): string => {
  const labels = keys.map(workerMissingFieldLabelOf);
  return [...new Set(labels)].join(", ");
};

/** The request key of a cabang field, for example categories.2.title. */
export const categoryFieldKey = (position: number, field: string): string =>
  `categories.${position}.${field}`;

/** The request key of a fee wave field, for example categories.2.feeWaves.0.endsOn. */
export const feeWaveFieldKey = (position: number, wave: number, field: string): string =>
  `categories.${position}.feeWaves.${wave}.${field}`;

/** The request key of a prize row field, for example categories.2.prizes.0.title. */
export const prizeRowFieldKey = (position: number, row: number, field: string): string =>
  `categories.${position}.prizes.${row}.${field}`;

/** The request key of a group link field, for example categories.2.groupLinks.0.url. */
export const groupLinkFieldKey = (position: number, link: number, field: string): string =>
  `categories.${position}.groupLinks.${link}.${field}`;
