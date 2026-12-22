import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-review-notes");

import { formatWib } from "@/lib/dates/date-format";
import type { RepostInput } from "@/server/reposts/repost-fields";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";

export type WorkerReviewNotes = { checks: ReadingCheck[]; notes: string[] };

export const NO_SINGLE_CLOSE_NOTE = "Perlu dicek: tidak ada satu tanggal tutup";
export const AUDIENCE_NOT_STATED_NOTE = "Perlu dicek: audiens tidak disebut";
export const POSTER_NOT_FETCHED_NOTE = "Poster tidak bisa diambil";
export const TAKE_ORGANISER_POSTER_NOTE = "Ambil poster dari akun penyelenggara";

export const organiserPosterNote = (handle: string, postedAt: Date): string =>
  `Poster dari unggahan @${handle} tanggal ${formatWib(postedAt, "longDate")}, pastikan ini poster utama`;

export const promoSourceNote = (permalink: string): string => `Sumber awal: ${permalink}`;

export type OrganiserPosterState =
  | { kind: "organiser_image"; handle: string; postedAt: Date }
  | { kind: "organiser_without_image" }
  | { kind: "no_organiser"; promoPermalink: string | null };

const posterNotesOf = (poster: OrganiserPosterState): string[] => {
  if (poster.kind === "organiser_image")
    return [organiserPosterNote(poster.handle, poster.postedAt)];
  if (poster.kind === "organiser_without_image") return [POSTER_NOT_FETCHED_NOTE];
  if (poster.promoPermalink === null) return [TAKE_ORGANISER_POSTER_NOTE];
  return [TAKE_ORGANISER_POSTER_NOTE, promoSourceNote(poster.promoPermalink)];
};

export const buildWorkerReviewNotes = (
  proposal: RepostInput,
  checks: ReadingCheck[],
  poster: OrganiserPosterState,
): WorkerReviewNotes => {
  const cabang = proposal.categories ?? [];
  const notes: string[] = [];
  if (!cabang.some((category) => category.registrationEnd !== null)) {
    notes.push(NO_SINGLE_CLOSE_NOTE);
  }
  if (cabang.some((category) => category.audience.length === 0)) {
    notes.push(AUDIENCE_NOT_STATED_NOTE);
  }
  notes.push(...posterNotesOf(poster));
  return { checks, notes };
};
