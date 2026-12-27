import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-review-notes");

import type { RepostInput } from "@/server/reposts/repost-fields";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";

export type WorkerReviewNotes = { checks: ReadingCheck[]; notes: string[] };

export const NO_SINGLE_CLOSE_NOTE = "Perlu dicek: tidak ada satu tanggal tutup";
export const AUDIENCE_NOT_STATED_NOTE = "Perlu dicek: audiens tidak disebut";
export const SOURCE_POST_LINK_NOTE =
  "Isi sumber dengan tautan unggahan penyelenggara, bukan tautan profil";

export const imagesLeftOutNote = (count: number): string =>
  `Perlu dicek: ${count} gambar berbingkai atau bertanda akun promosi tidak dipakai`;

export const removedLinkCabangNote = (name: string): string =>
  `${name} tidak dimasukkan: tautan pendaftarannya milik info lomba yang sudah diturunkan`;

export const buildWorkerReviewNotes = (
  proposal: RepostInput,
  checks: ReadingCheck[],
  leftOutImageCount: number,
  leftOutCabang: readonly string[],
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
  notes.push(SOURCE_POST_LINK_NOTE);
  return { checks, notes };
};
