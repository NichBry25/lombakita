import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-promo-accounts");

import { isBody } from "@/server/reposts/repost-body-readers";
import { textOf } from "@/server/reposts/repost-reading-proposal";

export const PROMO_INSTAGRAM_ACCOUNTS = [
  "lomba_mahasiswa",
  "infolomba",
  "info_beasiswa",
  "info.lomba.beasiswa",
] as const;

export type PromoInstagramAccount = (typeof PROMO_INSTAGRAM_ACCOUNTS)[number];

// The house account is never an organiser either.
const HOUSE_INSTAGRAM_ACCOUNT = "lombakita.app";

const PROMO_ACCOUNT_NAMES: readonly string[] = PROMO_INSTAGRAM_ACCOUNTS;
const HANDLE_PATTERN = /^[a-z0-9._]{1,30}$/;

// A promo account or the house account named as the organiser is no organiser, so its image is never fetched or stored.
export const organiserHandleOf = (answer: unknown): string | null => {
  if (!isBody(answer)) return null;
  const printed = textOf(answer.organizer_instagram_handle);
  const handle = printed.replace(/^@/, "").toLowerCase();
  if (!HANDLE_PATTERN.test(handle)) return null;
  if (PROMO_ACCOUNT_NAMES.includes(handle)) return null;
  if (handle === HOUSE_INSTAGRAM_ACCOUNT) return null;
  return handle;
};
