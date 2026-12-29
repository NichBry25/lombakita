import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-review-notes");

import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import {
  positiveIntegerOf,
  statesOnlyZeroFee,
  type JsonObject,
} from "@/server/reposts/repost-reading-proposal";

export type WorkerReviewNotes = { checks: ReadingCheck[]; notes: string[] };

export const NO_SINGLE_CLOSE_NOTE = "Perlu dicek: tidak ada satu tanggal tutup";
export const AUDIENCE_NOT_STATED_NOTE = "Perlu dicek: audiens tidak disebut";

export const imagesLeftOutNote = (count: number): string =>
  `Perlu dicek: ${count} gambar berbingkai atau bertanda akun promosi tidak dipakai`;

export const removedLinkCabangNote = (name: string): string =>
  `${name} tidak dimasukkan: tautan pendaftarannya milik info lomba yang sudah diturunkan`;

export const QR_LINK_NOTE = "Tautan dari kode QR, periksa dulu.";
export const QR_UNREAD_NOTE = "Kode QR di postingan tidak terbaca. Periksa postingannya.";
export const NUMBER_LINK_NOTE = "Tautan WhatsApp dibuat dari nomor di postingan, periksa dulu.";
export const NO_REGISTRATION_WAY_NOTE =
  "Tidak ada cara mendaftar yang ditemukan. Periksa postingannya.";
export const SEVERAL_REGISTRATION_WAYS_NOTE =
  "Postingan menyebut lebih dari satu cara mendaftar. Periksa postingannya.";

export const qrAddressNote = (address: string): string => `Kode QR di gambar: ${address}`;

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

export const namedCabangNote = (name: string, note: string): string => `${name}: ${note}`;

/** The notes of the cabang, then each note of the whole draft that does not stand among them. */
export const withDraftNotes = (
  cabangNotes: readonly string[],
  draftNotes: readonly string[],
): string[] => [...cabangNotes, ...draftNotes.filter((note) => !cabangNotes.includes(note))];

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
  if (leftOutImageCount > 0) {
    notes.push(imagesLeftOutNote(leftOutImageCount));
  }
  notes.push(...leftOutCabang.map(removedLinkCabangNote));
  notes.push(...readerNotes);
  return { checks, notes };
};
