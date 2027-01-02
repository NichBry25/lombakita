import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-review-notes");

import type {
  NotLombaReason,
  PostSkipReason,
} from "@/server/instagram-worker/instagram-post-checks";
import { textNamesPromoAccount } from "@/server/instagram-worker/instagram-promo-accounts";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";
import { withoutInvisibleCharacters } from "@/server/reposts/repost-printed-links";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import {
  longDateOf,
  rupiahOf,
  type LeftOutEntry,
  type LeftOutKind,
} from "@/server/reposts/repost-reading-left-out";
import {
  positiveIntegerOf,
  statesOnlyZeroFee,
  withPlainLinkHost,
  type JsonObject,
} from "@/server/reposts/repost-reading-proposal";

export type WorkerReviewNotes = { checks: ReadingCheck[]; notes: string[] };

export const NO_SINGLE_CLOSE_NOTE = "Perlu dicek: tidak ada satu tanggal tutup";
export const AUDIENCE_NOT_STATED_NOTE = "Perlu dicek: audiens tidak disebut";

export const imagesLeftOutNote = (count: number): string =>
  `Perlu dicek: ${count} gambar bertanda akun promosi tidak dipakai`;

export const NO_PRIZE_NOTE = "Hadiah tidak ditemukan. Periksa postingannya.";
export const UNREAD_FEE_AMOUNT_NOTE =
  "Postingan menyebut biaya, tetapi jumlahnya tidak terbaca. Periksa postingannya.";
export const IGNORED_NOT_LOMBA_NOTE = "Isian AI menilai postingan ini bukan lomba. Periksa dulu.";
export const UNPROVEN_COLLECTION_NOTE =
  "Isian AI menilai postingan ini berisi beberapa lomba berbeda. Periksa dulu.";
export const EVERY_IMAGE_MARKED_NOTE =
  "Isian AI melihat tanda akun info lomba di semua gambar. Periksa gambarnya.";
export const UNPLACED_MARK_NOTE =
  "Isian AI melihat tanda akun info lomba di salah satu gambar. Periksa gambarnya.";

/** Why a reading would drop a post for good. */
export type DropReason = "every_image_marked" | NotLombaReason | "several_lomba" | PostSkipReason;

const DROP_REASON_TEXTS: Record<DropReason, string> = {
  every_image_marked: "semua gambar bertanda akun info lomba",
  no_entry: "bukan lomba",
  not_judged: "bukan lomba",
  no_winners: "bukan lomba",
  no_prize: "bukan lomba",
  several_lomba: "beberapa lomba berbeda",
  closed: "pendaftaran sudah tutup",
  no_title: "tidak ada judul",
};

/** What staff are told of a draft whose first reading would have dropped the post. */
export const readingsDisagreeNote = (firstReason: DropReason): string =>
  `Isian AI membaca postingan ini dua kali dan hasilnya berbeda. Bacaan pertama: ${DROP_REASON_TEXTS[firstReason]}. Periksa postingannya.`;

/** What staff are told of a draft whose answer says the lomba is for the pupils of one school. */
export const oneSchoolNote = (schoolName: string | null): string => {
  const namedSchool = schoolName === null ? "" : `: ${schoolName}`;
  return `Isian AI menilai lomba ini hanya untuk siswa satu sekolah${namedSchool}. Periksa dulu.`;
};

export type CabangPrice = { name: string; amounts: readonly number[] };

const cabangPriceText = ({ name, amounts }: CabangPrice): string =>
  `${name} ${amounts.map(rupiahOf).join(" dan ")}`;

/** What staff are told of the prices a second reading gives that the draft does not hold. */
export const otherPricesNote = (prices: readonly CabangPrice[]): string => {
  const list = prices.map(cabangPriceText).join(", ");
  return `Isian AI membaca ulang postingan ini dan menemukan biaya lain: ${list}. Periksa postingannya.`;
};

// name is null for a fee that is no one cabang's.
export type CabangFee = { name: string | null; values: readonly string[] };

const cabangFeeText = ({ name, values }: CabangFee): string => {
  const joinedValues = values.join(" dan ");
  return name === null ? joinedValues : `${name} ${joinedValues}`;
};

/** What staff are told of the fees on which a second reading found that the sources differ. */
export const differingFeesNote = (fees: readonly CabangFee[]): string => {
  const list = fees.map(cabangFeeText).join(", ");
  return `Isian AI membaca ulang postingan ini dan melihat biaya yang berbeda: ${list}. Periksa postingannya.`;
};

export const removedLinkCabangNote = (name: string): string =>
  `${name} tidak dimasukkan: tautan pendaftarannya milik info lomba yang sudah diturunkan`;

export const QR_LINK_NOTE = "Tautan dari kode QR, periksa dulu.";
export const QR_UNREAD_NOTE = "Kode QR di postingan tidak terbaca. Periksa postingannya.";
export const NUMBER_LINK_NOTE = "Tautan WhatsApp dibuat dari nomor di postingan, periksa dulu.";
export const PROMO_NAME_IN_LINK_NOTE = "Tautan memuat nama akun promosi. Periksa dulu.";
export const PROMO_LINK_REMOVED_NOTE = "Tautan akun promosi tidak dipakai. Periksa postingannya.";
export const NO_REGISTRATION_WAY_NOTE =
  "Tidak ada cara mendaftar yang ditemukan. Periksa postingannya.";
export const SEVERAL_REGISTRATION_WAYS_NOTE =
  "Postingan menyebut lebih dari satu cara mendaftar. Periksa postingannya.";

export const qrAddressNote = (address: string): string =>
  `Kode QR di gambar: ${withPlainLinkHost(address)}`;

export const unclearRegistrationNote = (text: string): string =>
  `Cara mendaftar belum jelas. Kata AI: ${text}`;

export const ZERO_FEE_NOTE =
  "AI membaca biaya Rp 0, jadi draf menulis Gratis. Bandingkan dengan postingannya.";

export const printedTeamMinimumNote = (size: number): string =>
  `Postingan menyebut tim minimal ${size} orang. Draf menulis 1, karena boleh individu.`;

/** What staff are told of the values of one cabang that code set in place of what the answer gives. */
export const decidedValueNotesOf = (
  answerCabang: JsonObject,
  cabang: RepostCabangInput,
): string[] => {
  const notes: string[] = [];
  if (cabang.feeState === "free" && statesOnlyZeroFee(answerCabang)) notes.push(ZERO_FEE_NOTE);
  const printedMinimum = positiveIntegerOf(answerCabang.team_min) ?? 0;
  if (cabang.mode === "both" && printedMinimum > 1) {
    notes.push(printedTeamMinimumNote(printedMinimum));
  }
  return notes;
};

const LEFT_OUT_LEAD = "Tidak masuk ke draf: ";
const CUT_TEXT_LEAD = "Teks terlalu panjang, sisanya: ";

const LEFT_OUT_NOTE_LEADS: Record<LeftOutKind, string> = {
  refused_field: LEFT_OUT_LEAD,
  refused_lomba_field: LEFT_OUT_LEAD,
  no_real_date: LEFT_OUT_LEAD,
  refused_cabang: "Cabang tidak masuk ke draf: ",
  cabang_over_limit: "Cabang melebihi batas dan tidak masuk ke draf: ",
  merged_cabang: "Dua cabang yang sama digabung: ",
  text_rest: CUT_TEXT_LEAD,
  prize_rest: CUT_TEXT_LEAD,
  prize_changed: "Teks hadiah diubah karena mirip tautan, akun, atau nomor. Aslinya: ",
  prize_left_out: "Hadiah tidak masuk ke draf: ",
  contact_left_out: "Kontak tidak masuk ke draf: ",
  guidebook_left_out: "Dokumen lomba tidak masuk ke draf: ",
  year_to_check: "Tahun ini tidak tercetak, periksa: ",
};

/** The notes of the entries of one cabang position, or of the whole lomba for null. */
export const leftOutNotesAt = (
  entries: readonly LeftOutEntry[],
  cabangPosition: number | null,
): string[] =>
  entries
    .filter((entry) => entry.cabangPosition === cabangPosition)
    .map(({ kind, text }) => `${LEFT_OUT_NOTE_LEADS[kind]}${text}`);

export const INDIVIDUAL_FEE_PER_TEAM_NOTE =
  "Jenis Individu dengan biaya per tim. Periksa postingannya.";
export const OPENS_AFTER_CLOSE_NOTE = "Pendaftaran dibuka sesudah ditutup. Periksa tahunnya.";
export const PRICE_AFTER_CLOSE_NOTE =
  "Ada harga yang berlaku sampai sesudah pendaftaran ditutup. Periksa tanggalnya.";

/** What staff are told of values of one cabang that disagree. Neither value is changed. */
export const contradictionNotesOf = (cabang: RepostCabangInput): string[] => {
  const notes: string[] = [];
  if (cabang.mode === "individual" && cabang.feeBasis === "per_team") {
    notes.push(INDIVIDUAL_FEE_PER_TEAM_NOTE);
  }
  const { registrationStartDate, registrationEnd } = cabang;
  if (registrationStartDate && registrationEnd && registrationStartDate > registrationEnd.date) {
    notes.push(OPENS_AFTER_CLOSE_NOTE);
  }
  const close = registrationEnd?.date;
  const endsAfterClose =
    close !== undefined && cabang.feeWaves.some((wave) => wave.endsOn && wave.endsOn > close);
  if (endsAfterClose) notes.push(PRICE_AFTER_CLOSE_NOTE);
  return notes;
};

const PROMO_NAMED_NOTE_PREFIX = "Nama harga atau jadwal menyebut akun info lomba. Periksa: ";

/** The note on the price and stage names that name a promo account. The names stay. */
export const promoNamedNotesOf = ({ categories = [], stages = [] }: RepostInput): string[] => {
  const priceNames = categories.flatMap(({ feeWaves }) => feeWaves.map(({ name }) => name ?? ""));
  const stageNames = stages.map(({ title }) => title);
  const named = [...priceNames, ...stageNames].filter(textNamesPromoAccount);
  if (named.length === 0) return [];
  return [`${PROMO_NAMED_NOTE_PREFIX}${[...new Set(named)].join(", ")}`];
};

/** lastDay is YYYY-MM-DD. */
export const pricesOverNote = (lastDay: string): string =>
  `Semua harga di postingan sudah lewat (terakhir sampai ${longDateOf(lastDay)}), tetapi pendaftaran masih dibuka. Periksa harga yang berlaku sekarang.`;

export const ranksNotInPrizesNote = (ranks: readonly string[]): string =>
  `Ada di caption, tidak ada di hadiah: ${ranks.join(", ")}`;

export const captionNotInDraftNote = (parts: readonly string[]): string =>
  withoutInvisibleCharacters(`Ada di caption, tidak ada di draf: ${parts.join(", ")}`);

export const namedCabangNote = (name: string, note: string): string => `${name}: ${note}`;

/** The notes of the cabang, then each note of the whole draft that does not stand among them. */
export const withDraftNotes = (
  cabangNotes: readonly string[],
  draftNotes: readonly string[],
): string[] => [...cabangNotes, ...draftNotes.filter((note) => !cabangNotes.includes(note))];

// The row of what every participant receives counts too.
const holdsPrizeRowWithReward = (category: RepostCabangInput): boolean =>
  (category.prizes ?? []).some(({ description }) => description !== "");

export const buildWorkerReviewNotes = (
  proposal: RepostInput,
  checks: ReadingCheck[],
  leftOutImageCount: number,
  leftOutCabang: readonly string[],
  readerNotes: readonly string[] = [],
): WorkerReviewNotes => {
  const cabang = proposal.categories ?? [];
  const notes: string[] = [];
  if (!cabang.some((category) => category.registrationEnd !== null)) {
    notes.push(NO_SINGLE_CLOSE_NOTE);
  }
  if (cabang.some((category) => category.audience.length === 0)) {
    notes.push(AUDIENCE_NOT_STATED_NOTE);
  }
  if (!cabang.some(holdsPrizeRowWithReward)) {
    notes.push(NO_PRIZE_NOTE);
  }
  if (leftOutImageCount > 0) {
    notes.push(imagesLeftOutNote(leftOutImageCount));
  }
  notes.push(...leftOutCabang.map(removedLinkCabangNote));
  notes.push(...readerNotes);
  return { checks, notes: notes.map(withoutInvisibleCharacters) };
};
