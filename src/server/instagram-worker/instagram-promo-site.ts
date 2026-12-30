// The promo accounts, and which names, links and sites are theirs. No server-only guard: the reading
// proposal imports this file, and tests that render components build a proposal.

import { printedLinksOf, withoutInvisibleCharacters } from "@/server/reposts/repost-printed-links";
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

/** The form a name is compared in: without unseen characters, and full-width ones as plain ones. */
export const comparableFormOf = (text: string): string =>
  withoutInvisibleCharacters(text).normalize("NFKC");

// A decoded part can itself hold an address or a query, and a name can stand beside a mark such as
// "|" or "*", so a part is split at these.
const PIECE_BREAK = /[/?&;,#=|:*~()+]/;
const PAGE_FILE_ENDING = /\.(?:html?|php)$/i;

const piecesOf = (part: string): string[] =>
  comparableFormOf(part)
    .split(PIECE_BREAK)
    .map((piece) => piece.trim().replace(PAGE_FILE_ENDING, ""));

const holdsPromoHostLabel = (host: string): boolean => host.split(".").some(isPromoName);

// An account name holds no space, so words such as "info lomba" in a message name none. A piece with
// a dot can be a host, so its labels count too, unless an @ makes it an email address or a handle.
const isPromoPiece = (piece: string): boolean => {
  if (/\s/.test(piece)) return false;
  if (isPromoName(piece)) return true;
  return !piece.includes("@") && holdsPromoHostLabel(piece);
};

/**
 * True when isPromoLink is, or when a piece of any decoded part of the path, of any name or value of
 * the query or of the fragment is a promo account, or holds no @ and has one among its dot-separated
 * labels.
 */
export const holdsPromoName = (link: string): boolean => {
  const comparableLink = comparableFormOf(link).trim();
  if (isPromoLink(comparableLink)) return true;
  const url = parsedLinkOf(comparableLink);
  if (url === null) return false;
  const writtenParts = [...url.pathname.split("/"), url.hash.slice(1)];
  const decodedParts = writtenParts.map(decodedPart);
  const queryNamesAndValues = [...url.searchParams].flat();
  return [...decodedParts, ...queryNamesAndValues].flatMap(piecesOf).some(isPromoPiece);
};

// The segments an address needs to say whose site it is, as in "t.me/s/name".
const SEGMENTS_OF_A_SITE_ADDRESS = 3;

// No address is read behind a "/", so each segment is read with the ones behind it.
const addressWindowsOf = (part: string): string[] => {
  const segments = part.split("/");
  return segments.map((_, start) =>
    segments.slice(start, start + SEGMENTS_OF_A_SITE_ADDRESS).join("/"),
  );
};

// The user name part of an address, which stands between "//" and the last @ before its host.
const USER_NAME_PART = /\/\/[^/?#\s]*@/g;

// The forms in which an address inside a link is searched: in lower case without a user name part,
// and also without underscores, which a promo name ignores and no printed host can hold.
const searchedFormsOf = (part: string): string[] => {
  const address = part.toLowerCase().replace(USER_NAME_PART, "//");
  return [address, address.replaceAll("_", "")];
};

// True when the path, the query or the fragment of the link holds the address of a promo website.
const holdsPromoWebsiteInside = (link: string): boolean => {
  const comparableLink = comparableFormOf(link).trim();
  const url = parsedLinkOf(comparableLink);
  if (url === null) return false;
  const writtenParts = [url.pathname, url.hash.slice(1)];
  const queryNamesAndValues = [...url.searchParams].flat();
  const partsDecodedOnce = [...writtenParts.map(decodedPart), ...queryNamesAndValues];
  // An address can be encoded twice.
  const decodedParts = partsDecodedOnce.map(decodedPart);
  const windows = decodedParts.flatMap(searchedFormsOf).flatMap(addressWindowsOf);
  return windows.flatMap(printedLinksOf).some(isPromoSiteOrPage);
};

/** The host in lower case without a leading www, or null when the link is no web address. */
export const hostOfLink = (link: string): string | null => {
  const url = parsedLinkOf(link);
  if (url === null) return null;
  return url.hostname.replace(/^www\./, "").replace(/\.$/, "");
};

const atSignCountOf = (text: string): number => text.split("@").length - 1;

/** True when the link holds an @ anywhere but in its path, as an email address does. */
export const holdsAtSignOutsidePath = (link: string): boolean => {
  const url = parsedLinkOf(link);
  if (url === null) return link.includes("@");
  return atSignCountOf(link) > atSignCountOf(url.pathname);
};

/**
 * True for a website that is the site of a promo account. The labels of its host decide, and the
 * path counts only on a shared host, where the path says whose page it is.
 */
export const isPromoWebsite = (website: string): boolean => {
  const host = hostOfLink(website);
  if (host === null) return false;
  return holdsPromoHostLabel(host) || (isSharedHost(host) && isPromoLink(website));
};

// On a shared host a page of an account can also stand behind one of these, as in
// "facebook.com/groups/name".
const SHARED_HOST_PAGE_PREFIXES = new Set(["_u", "stories", "groups"]);

const isPromoPageBehindPrefix = (link: string): boolean => {
  const url = parsedLinkOf(link);
  if (url === null || !isSharedHost(url.hostname)) return false;
  const [prefix = "", account = ""] = url.pathname.split("/").filter((segment) => segment !== "");
  return SHARED_HOST_PAGE_PREFIXES.has(prefix.toLowerCase()) && isPromoName(account);
};

const isPromoSiteOrPage = (link: string): boolean =>
  isPromoWebsite(link) || isPromoPageBehindPrefix(link);

/**
 * True when the link is the site or page of a promo account, or holds the address of one inside it.
 * A promo name behind the host of another site does not count.
 */
export const leadsToPromoAccount = (link: string): boolean =>
  isPromoSiteOrPage(link) || holdsPromoWebsiteInside(link);

/** True when a promo account is named anywhere in the link, or the link is the account's site. */
export const namesPromoAccount = (link: string): boolean =>
  holdsPromoName(link) || isPromoWebsite(link);
