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

export const cleanAccountText = (text: string): string =>
  text.toLowerCase().replace(/[@._\s]/g, "");

const CLEANED_PROMO_ACCOUNTS = PROMO_INSTAGRAM_ACCOUNTS.map(cleanAccountText);

export const namesPromoAccount = (text: string): boolean => {
  const cleaned = cleanAccountText(text);
  return CLEANED_PROMO_ACCOUNTS.some((account) => cleaned.includes(account));
};

export const isPromoName = (text: string): boolean =>
  CLEANED_PROMO_ACCOUNTS.includes(cleanAccountText(text));

const parsedLinkOf = (link: string): URL | null => {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(link) ? link : `https://${link}`;
  try {
    return new URL(withScheme);
  } catch {
    return null;
  }
};

/** True when the link's first path segment, or the first label of its host, is a promo account. */
export const isPromoLink = (link: string): boolean => {
  const url = parsedLinkOf(link.trim());
  if (url === null) return false;
  const [firstSegment = ""] = url.pathname.split("/").filter((segment) => segment !== "");
  const [firstLabel = ""] = url.hostname.replace(/^www\./, "").split(".");
  return isPromoName(firstSegment) || isPromoName(firstLabel);
};

const WATERMARK_LINE_KIND = "watermark";
const POSTER_VALUE_MARKER = "poster:";

const accountOfWatermarkLine = (line: string): string | null => {
  const [kind = ""] = line.split("|");
  if (kind.trim().toLowerCase() !== WATERMARK_LINE_KIND) return null;
  const markerAt = line.toLowerCase().indexOf(POSTER_VALUE_MARKER);
  if (markerAt === -1) return null;
  const value = line.slice(markerAt + POSTER_VALUE_MARKER.length).trim();
  return namesPromoAccount(value) ? value : null;
};

/** The promo account the reading's first watermark line names, or null when none does. */
export const watermarkAccountOf = (answer: unknown): string | null => {
  if (!isBody(answer) || !Array.isArray(answer.reading_checks)) return null;
  for (const line of answer.reading_checks) {
    if (typeof line !== "string") continue;
    const account = accountOfWatermarkLine(line);
    if (account !== null) return account;
  }
  return null;
};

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
