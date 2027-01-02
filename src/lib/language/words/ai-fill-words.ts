import {
  CHECK_BADGE_LABEL,
  NOTHING_FOUND_MESSAGE,
} from "@/components/institution/dokumen-lomba-texts";
import { DATE_LOCALES } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { ReadingCheckReason, ReadingSource } from "@/server/reposts/repost-reading-checks";
import type { WebsiteSkipReason } from "@/server/reposts/repost-reading-website";
import type { WordsByLanguage } from "../words";

// What follows the amounts of a fee whose source says who pays it. The reader writes it in
// Indonesian, so both languages are keyed by the Indonesian words.
export type FeeBasisSuffix = " per orang" | " per tim";

type AiFillWords = {
  readButton: string;
  readHint: string;
  repostReadHint: string;
  chooseDocumentButton: string;
  releaseDocumentName: string;
  documentRules: string;
  websiteLabel: string;
  websiteHelp: string;
  documentWrongType: string;
  documentTooLarge: string;
  documentUploadFailed: string;
  nothingFound: string;
  privacyNote: string;
  privacyLink: string;
  readingPost: string;
  readingPostAndGuidebooks: string;
  startButton: string;
  alsoRead: (list: string) => string;
  uploadedPosters: string;
  namedGuidebook: (fileName: string) => string;
  guidebookCount: (count: number) => string;
  unreadGuidebooks: (list: string) => string;
  draftNotCreated: string;
  sources: Record<ReadingSource, string>;
  checkBadge: string;
  notFilledInHeading: string;
  notFilledInHelp: string;
  yearNotPrinted: string;
  pricesOver: (lastDay: string) => string;
  ranksNotInPrizes: (ranks: string) => string;
  checkNotes: Record<ReadingCheckReason, string>;
  imageCutOff: string;
  qrOnly: string;
  dateBeforeClose: (date: string) => string;
  suggestedDate: (date: string) => string;
  awardingOutOfOrder: (date: string) => string;
  feeBasisSuffixes: Record<FeeBasisSuffix, string>;
  feeUntil: (amount: string, date: string) => string;
  // The last day of a price that prints a month without a day, or a day without a month.
  monthAlone: (month: number, year: number | null) => string;
  dayAlone: (day: number) => string;
  feePeriods: (periods: string) => string;
  closesOn: (date: string) => string;
  dateAndTime: (date: string, time: string) => string;
  // The pop-up keeps the time on one line with the word before it.
  dateAndUnbrokenTime: (date: string, time: string) => string;
  linkDomain: (domain: string) => string;
  linkLine: (label: string, link: string, domain: string | null) => string;
  labelledLine: (label: string, text: string) => string;
  sourcePostNeeded: (sourcePostLabel: string) => string;
  prizeLine: (prize: string) => string;
  leftOutImage: (imageNumber: number) => string;
  websiteSkips: Record<WebsiteSkipReason, string>;
  websiteSkipped: (why: string) => string;
  postResultHeading: string;
  keepFilledHint: string;
  useButton: string;
  dismissButton: string;
  tickOneHint: string;
  replacesCurrent: string;
  resultTitle: string;
  competitionGroup: string;
  newBranchChoice: string;
  existingBranchChoice: string;
  saveSelectedButton: string;
  nextButton: string;
  previousButton: string;
  cancelButton: string;
  competitionSaved: string;
  branchSaved: string;
  contactsSaved: string;
  contactsNotAdded: (count: number, limit: number) => string;
};

const monthAndYearOf = (month: number, year: number | null, language: AppLanguage): string => {
  const options = { month: "long", timeZone: "UTC" } as const;
  const writer = new Intl.DateTimeFormat(DATE_LOCALES[language], options);
  const monthName = writer.format(Date.UTC(2000, month - 1, 1));
  return year === null ? monthName : `${monthName} ${year}`;
};

export const AI_FILL_WORDS: WordsByLanguage<AiFillWords> = {
  id: {
    readButton: "Isian AI",
    readHint: "Dokumen yang Anda unggah dibaca dengan AI.",
    repostReadHint:
      "Membaca poster, keterangan postingan, dokumen lomba, dan situs penyelenggara, lalu mengusulkan isian.",
    chooseDocumentButton: "Unggah",
    releaseDocumentName: "Lepas dokumen",
    documentRules: "Dokumen opsional. PDF atau DOCX, maksimal 10 MB.",
    websiteLabel: "Tautan situs lomba",
    websiteHelp: "Satu halaman situs info lomba, bukan media sosial.",
    documentWrongType: "Dokumen harus berupa PDF atau DOCX.",
    documentTooLarge: "Ukuran dokumen melebihi 10 MB.",
    documentUploadFailed: "Dokumen gagal diunggah. Coba lagi.",
    nothingFound: NOTHING_FOUND_MESSAGE,
    privacyNote:
      "Keterangan, gambar poster, dokumen lomba, dan teks situs dikirim ke Anthropic untuk dibaca. Keterangan dan teks situs tidak disimpan.",
    privacyLink: "Baca kebijakan privasi",
    readingPost: "Membaca postingan. Ini bisa sampai satu menit.",
    readingPostAndGuidebooks: "Membaca postingan dan dokumen lomba. Ini bisa sampai tiga menit.",
    startButton: "Baca postingan",
    alsoRead: (list) => `Ikut dibaca: ${list}.`,
    uploadedPosters: "gambar poster yang sudah diunggah",
    namedGuidebook: (fileName) => `dokumen lomba ${fileName}`,
    guidebookCount: (count) => `${count} dokumen lomba`,
    unreadGuidebooks: (list) => `Dokumen lomba yang tidak terbaca: ${list}. Isi datanya sendiri.`,
    draftNotCreated: "Draf repost belum bisa dibuat. Tekan Batal, lalu lihat pesan di formulir.",
    sources: { poster: "Poster", caption: "Keterangan", document: "Dokumen", website: "Situs" },
    checkBadge: CHECK_BADGE_LABEL,
    notFilledInHeading: "Tidak bisa diisi otomatis",
    notFilledInHelp: "Terbaca di sumbernya, tetapi tidak bisa disimpan. Periksa dan isi sendiri.",
    yearNotPrinted: "Tahun ini tidak tercetak, periksa",
    pricesOver: (lastDay) =>
      `Semua harga sudah lewat (terakhir sampai ${lastDay}), tetapi pendaftaran masih dibuka. Cek harga yang berlaku sekarang.`,
    ranksNotInPrizes: (ranks) => `Ada di keterangan, tetapi tidak ada di hadiah: ${ranks}`,
    checkNotes: {
      sources_differ: "Perlu dicek: sumber berbeda",
      not_stated: "Perlu dicek: tidak disebut di sumber",
      qr_only: "Perlu dicek: hanya ada kode QR",
      words_only: "Perlu dicek: hadiah hanya ditulis dengan kata",
      date_before_close: "Perlu dicek: tanggal sebelum pendaftaran ditutup",
      named_after_event: "Perlu dicek: sama dengan judul lomba",
      awarding_out_of_order: "Perlu dicek: tanggal sebelum jadwal lain",
    },
    imageCutOff: "Gambar tampak terpotong. Periksa apakah ada bagian poster di unggahan lain.",
    qrOnly: "Hanya ada kode QR. Pindai kodenya lalu isi tautannya.",
    dateBeforeClose: (date) => `Terbaca ${date}, sebelum pendaftaran ditutup`,
    suggestedDate: (date) => `Mungkin maksudnya ${date}.`,
    awardingOutOfOrder: (date) =>
      `Terbaca ${date}, sebelum pengumuman hasil, jadwal lain atau pendaftaran ditutup.`,
    feeBasisSuffixes: { " per orang": " per orang", " per tim": " per tim" },
    feeUntil: (amount, date) => `${amount} sampai ${date}`,
    monthAlone: (month, year) => monthAndYearOf(month, year, "id"),
    dayAlone: (day) => `tanggal ${day}`,
    feePeriods: (periods) => `Biaya ${periods}`,
    closesOn: (date) => `Ditutup ${date}`,
    dateAndTime: (date, time) => `${date} pukul ${time}`,
    dateAndUnbrokenTime: (date, time) => `${date} pukul\u00a0${time}`,
    linkDomain: (domain) => `Domain ${domain}`,
    linkLine: (label, link, domain) =>
      domain === null ? `${label}: ${link}` : `${label} (domain ${domain}): ${link}`,
    labelledLine: (label, text) => `${label}: ${text}`,
    sourcePostNeeded: (sourcePostLabel) =>
      `Pendaftaran lewat postingan ini. Isi "${sourcePostLabel}" lalu baca lagi, atau isi sendiri tautan pendaftarannya.`,
    prizeLine: (prize) => `Hadiah: ${prize}`,
    leftOutImage: (imageNumber) =>
      `Gambar ke-${imageNumber} tidak dibaca karena ukurannya terlalu besar.`,
    websiteSkips: {
      website_unreachable: "halaman tidak bisa dibuka.",
      website_not_html: "tautan ini bukan halaman web.",
      website_too_large: "halaman terlalu besar.",
      website_no_text: "halaman tidak memuat teks.",
    },
    websiteSkipped: (why) => `Situs tidak terbaca: ${why}`,
    postResultHeading: "Hasil baca postingan",
    keepFilledHint:
      "Isian yang sudah terisi tidak dicentang. Centang untuk menggantinya dengan hasil baca.",
    useButton: "Pakai",
    dismissButton: "Abaikan",
    tickOneHint: "Centang setidaknya satu isian untuk memakainya.",
    replacesCurrent: "Mengganti isian sekarang",
    resultTitle: "Hasil baca",
    competitionGroup: "Data lomba",
    newBranchChoice: "Tambahkan sebagai cabang baru",
    existingBranchChoice: "Isi cabang yang sudah ada",
    saveSelectedButton: "Simpan yang dipilih",
    nextButton: "Berikutnya",
    previousButton: "Sebelumnya",
    cancelButton: "Batal",
    competitionSaved: "Data lomba tersimpan.",
    branchSaved: "Cabang tersimpan.",
    contactsSaved: "Kontak tersimpan.",
    contactsNotAdded: (count, limit) =>
      `${count} kontak tidak ditambahkan karena sudah ada atau melebihi ${limit}.`,
  },
  en: {
    readButton: "AI Fill",
    readHint: "The document you upload is read with AI.",
    repostReadHint:
      "Reads the posters, the post caption, the competition documents and the organizer website, then suggests values.",
    chooseDocumentButton: "Choose file",
    releaseDocumentName: "Remove document",
    documentRules: "Optional document in one of these formats: PDF or DOCX. Max. 10 MB.",
    websiteLabel: "Competition website link",
    websiteHelp: "One page of a website about the competition, not social media.",
    documentWrongType: "The document must be in one of these formats: PDF or DOCX.",
    documentTooLarge: "The document is larger than 10 MB.",
    documentUploadFailed: "Could not upload the document. Try again.",
    nothingFound: "Nothing could be taken from this post. Fill in the fields manually.",
    privacyNote:
      "The caption, poster images, competition documents and website text are sent to Anthropic to be read. The caption and website text are not stored.",
    privacyLink: "Read the privacy policy",
    readingPost: "Reading the post. This can take up to one minute.",
    readingPostAndGuidebooks:
      "Reading the post and the competition documents. This can take up to three minutes.",
    startButton: "Read post",
    alsoRead: (list) => `Also read: ${list}.`,
    uploadedPosters: "the poster images already uploaded",
    namedGuidebook: (fileName) => `the competition document ${fileName}`,
    guidebookCount: (count) => `${count} competition documents`,
    unreadGuidebooks: (list) =>
      `Competition documents that could not be read: ${list}. Fill in their details yourself.`,
    draftNotCreated:
      "The repost draft could not be created. Press Cancel, then read the message in the form.",
    sources: { poster: "Poster", caption: "Caption", document: "Document", website: "Website" },
    checkBadge: "Needs a check",
    notFilledInHeading: "Could not be filled in automatically",
    notFilledInHelp:
      "Read in the source, but it cannot be saved. Check it and fill it in yourself.",
    yearNotPrinted: "The year is not printed, please check",
    pricesOver: (lastDay) =>
      `Every price has ended (the last on ${lastDay}), but registration is still open. Check the current price.`,
    ranksNotInPrizes: (ranks) => `In the caption, but not in the prizes: ${ranks}`,
    checkNotes: {
      sources_differ: "Needs a check: the sources differ",
      not_stated: "Needs a check: not stated in the sources",
      qr_only: "Needs a check: there is only a QR code",
      words_only: "Needs a check: the prize is written only in words",
      date_before_close: "Needs a check: the date is before registration closes",
      named_after_event: "Needs a check: same as the competition title",
      awarding_out_of_order: "Needs a check: the date is before other scheduled dates",
    },
    imageCutOff: "The image looks cut off. Check whether part of the poster is in another upload.",
    qrOnly: "There is only a QR code. Scan the code, then fill in the link.",
    dateBeforeClose: (date) => `Read as ${date}, before registration closes`,
    suggestedDate: (date) => `It may mean ${date}.`,
    awardingOutOfOrder: (date) =>
      `Read as ${date}, before the results announcement, another date or the close of registration.`,
    feeBasisSuffixes: { " per orang": " per person", " per tim": " per team" },
    feeUntil: (amount, date) => `${amount} until ${date}`,
    monthAlone: (month, year) => monthAndYearOf(month, year, "en"),
    dayAlone: (day) => `day ${day}`,
    feePeriods: (periods) => `Fee ${periods}`,
    closesOn: (date) => `Closes ${date}`,
    dateAndTime: (date, time) => `${date} at ${time}`,
    dateAndUnbrokenTime: (date, time) => `${date} at\u00a0${time}`,
    linkDomain: (domain) => `Domain ${domain}`,
    linkLine: (label, link, domain) =>
      domain === null ? `${label}: ${link}` : `${label} (domain ${domain}): ${link}`,
    labelledLine: (label, text) => `${label}: ${text}`,
    sourcePostNeeded: (sourcePostLabel) =>
      `People register on this post. Fill in "${sourcePostLabel}" and read again, or enter the registration link yourself.`,
    prizeLine: (prize) => `Prize: ${prize}`,
    leftOutImage: (imageNumber) => `Image ${imageNumber} was not read because it is too large.`,
    websiteSkips: {
      website_unreachable: "the page cannot be opened.",
      website_not_html: "this link is not a web page.",
      website_too_large: "the page is too large.",
      website_no_text: "the page contains no text.",
    },
    websiteSkipped: (why) => `Could not read the website: ${why}`,
    postResultHeading: "What was read from the post",
    keepFilledHint:
      "Fields that are already filled in are not selected. Select one to replace it with the reading result.",
    useButton: "Use",
    dismissButton: "Dismiss",
    tickOneHint: "Select at least one field to use it.",
    replacesCurrent: "Replaces the current entry",
    resultTitle: "Reading result",
    competitionGroup: "Competition details",
    newBranchChoice: "Add as a new branch",
    existingBranchChoice: "Fill in the existing branch",
    saveSelectedButton: "Save selected",
    nextButton: "Next",
    previousButton: "Previous",
    cancelButton: "Cancel",
    competitionSaved: "Competition details saved.",
    branchSaved: "Branch saved.",
    contactsSaved: "Contacts saved.",
    contactsNotAdded: (count, limit) =>
      count === 1
        ? `1 contact was not added because it already exists or would exceed the limit of ${limit}.`
        : `${count} contacts were not added because they already exist or would exceed the limit of ${limit}.`,
  },
};
