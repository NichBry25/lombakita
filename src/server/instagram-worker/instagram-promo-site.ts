// The promo accounts, and which names, links and sites are theirs. No server-only guard: the reading
// proposal imports this file, and tests that render components build a proposal.

import { isSharedHost } from "@/server/reposts/repost-shared-hosts";

export const PROMO_INSTAGRAM_ACCOUNTS = [
  "lomba_mahasiswa",
  "infolomba",
  "info_beasiswa",
  "info.lomba.beasiswa",
] as const;

export const cleanAccountText = (text: string): string =>
  text.toLowerCase().replace(/[@._\s]/g, "");

const CLEANED_PROMO_ACCOUNTS = PROMO_INSTAGRAM_ACCOUNTS.map(cleanAccountText);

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

// On these hosts a path can name the account behind one of these segments, as in "t.me/s/name".
const HOSTS_WITH_A_PATH_PREFIX = new Set(["t.me", "youtube.com", "ig.me"]);
const ACCOUNT_PATH_PREFIXES = new Set(["s", "c", "m"]);

/**
 * True when the link's first path segment, or the first label of its host, is a promo account, and
 * also for the second path segment behind s, c or m on t.me, youtube.com and ig.me.
 */
export const isPromoLink = (link: string): boolean => {
  const url = parsedLinkOf(link.trim());
  if (url === null) return false;
  const segments = url.pathname.split("/").filter((segment) => segment !== "");
  const [firstSegment = "", secondSegment = ""] = segments;
  const host = url.hostname.replace(/^www\./, "");
  const [firstLabel = ""] = host.split(".");
  if (isPromoName(firstSegment) || isPromoName(firstLabel)) return true;
  const isBehindPrefix =
    HOSTS_WITH_A_PATH_PREFIX.has(host) && ACCOUNT_PATH_PREFIXES.has(firstSegment);
  return isBehindPrefix && isPromoName(secondSegment);
};

// A part with a broken escape is read as it stands.
const decodedPart = (part: string): string => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/**
 * True when isPromoLink is, or when any decoded part of the path, any value of the query or the
 * fragment is a promo account.
 */
export const holdsPromoName = (link: string): boolean => {
  if (isPromoLink(link)) return true;
  const url = parsedLinkOf(link.trim());
  if (url === null) return false;
  const writtenParts = [...url.pathname.split("/"), url.hash.slice(1)];
  const decodedParts = writtenParts.map(decodedPart);
  const queryValues = [...url.searchParams.values()];
  return [...decodedParts, ...queryValues].some(isPromoName);
};

/** The host in lower case without a leading www, or null when the link is no web address. */
export const hostOfLink = (link: string): string | null => {
  const url = parsedLinkOf(link);
  if (url === null) return null;
  return url.hostname.replace(/^www\./, "").replace(/\.$/, "");
};

const holdsPromoHostLabel = (host: string): boolean => host.split(".").some(isPromoName);

/**
 * True for a website that is the site of a promo account. The labels of its host decide, and the
 * path counts only on a shared host, where the path says whose page it is.
 */
export const isPromoWebsite = (website: string): boolean => {
  const host = hostOfLink(website);
  if (host === null) return false;
  return holdsPromoHostLabel(host) || (isSharedHost(host) && isPromoLink(website));
};
