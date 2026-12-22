import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-organiser-poster");

import type { InstagramMedia } from "@/server/instagram-worker/instagram-graph-client";
import { containsMatchKey, toMatchKey } from "@/server/instagram-worker/instagram-match-key";

export const ORGANISER_POST_WINDOW_DAYS = 60;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The oldest image post of the organiser inside the window before the promo post whose caption
 * holds the Judul, or null. The caption is read here only and is never stored or logged.
 */
export const chooseOrganiserPost = (
  media: readonly InstagramMedia[],
  judulKey: string,
  promoPostedAt: Date,
): InstagramMedia | null => {
  const windowEnd = promoPostedAt.getTime();
  const windowStart = windowEnd - ORGANISER_POST_WINDOW_DAYS * DAY_MS;
  let oldest: InstagramMedia | null = null;
  for (const item of media) {
    const postedAt = item.timestamp.getTime();
    if (item.mediaType !== "IMAGE") continue;
    if (postedAt < windowStart) continue;
    if (postedAt > windowEnd) continue;
    if (!containsMatchKey(toMatchKey(item.caption), judulKey)) continue;
    if (oldest === null || postedAt < oldest.timestamp.getTime()) oldest = item;
  }
  return oldest;
};
