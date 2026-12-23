import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-review-notes");

import { namesPromoAccount } from "@/server/instagram-worker/instagram-promo-accounts";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";

export type WorkerReviewNotes = { checks: ReadingCheck[]; notes: string[] };

export const NO_SINGLE_CLOSE_NOTE = "Perlu dicek: tidak ada satu tanggal tutup";
export const AUDIENCE_NOT_STATED_NOTE = "Perlu dicek: audiens tidak disebut";
export const PROMO_ACCOUNT_IN_DESCRIPTION_NOTE = "Perlu dicek: deskripsi menyebut akun promosi";
export const SOURCE_POST_LINK_NOTE =
  "Isi sumber dengan tautan unggahan penyelenggara, bukan tautan profil";

const descriptionsOf = (proposal: RepostInput, cabang: RepostCabangInput[]): string[] => {
  const descriptions = [proposal.description, ...cabang.map((category) => category.description)];
  return descriptions.filter((text): text is string => typeof text === "string");
};

export const buildWorkerReviewNotes = (
  proposal: RepostInput,
  checks: ReadingCheck[],
): WorkerReviewNotes => {
  const cabang = proposal.categories ?? [];
  const notes: string[] = [];
  if (!cabang.some((category) => category.registrationEnd !== null)) {
    notes.push(NO_SINGLE_CLOSE_NOTE);
  }
  if (cabang.some((category) => category.audience.length === 0)) {
    notes.push(AUDIENCE_NOT_STATED_NOTE);
  }
  if (descriptionsOf(proposal, cabang).some(namesPromoAccount)) {
    notes.push(PROMO_ACCOUNT_IN_DESCRIPTION_NOTE);
  }
  notes.push(SOURCE_POST_LINK_NOTE);
  return { checks, notes };
};
