// The promo accounts, which names, links and sites are theirs, and which handle names an organiser.
// No server-only guard: the reading proposal imports this file, and tests that render components
// build a proposal.

import { getDomain } from "tldts";
import { isUnderPrivateSuffix } from "@/server/host-trust/email-domain";
import { isBody } from "@/server/reposts/repost-body-readers";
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

// The house account is never an organiser either.
const HOUSE_INSTAGRAM_ACCOUNT = "lombakita.app";

const HANDLE_PATTERN = /^[a-z0-9._]{1,30}$/;

const CLEANED_HOUSE_ACCOUNT = cleanAccountText(HOUSE_INSTAGRAM_ACCOUNT);

// A promo account or the house account named as the organiser is no organiser, so it is never named as the draft's source.
export const organiserHandleOf = (answer: unknown): string | null => {
  if (!isBody(answer)) return null;
  const printed = answer.organizer_instagram_handle;
  if (typeof printed !== "string") return null;
  const handle = printed.trim().replace(/^@/, "").toLowerCase();
  if (!HANDLE_PATTERN.test(handle)) return null;
  if (isPromoName(handle)) return null;
  if (cleanAccountText(handle) === CLEANED_HOUSE_ACCOUNT) return null;
  return handle;
};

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
 * True when isPromoLink is, when a piece of any decoded part of the path, of any name or value of
 * the query or of the fragment is a promo account, or holds no @ and has one among its dot-separated
 * labels, or when one of those parts holds the address of a promo website.
 */
export const holdsPromoName = (link: string): boolean => {
  const comparableLink = comparableFormOf(link).trim();
  if (isPromoLink(comparableLink)) return true;
  const url = parsedLinkOf(comparableLink);
  if (url === null) return false;
  const writtenParts = [...url.pathname.split("/"), url.hash.slice(1)];
  const decodedParts = writtenParts.map(decodedPart);
  const queryNamesAndValues = [...url.searchParams].flat();
  const pieces = [...decodedParts, ...queryNamesAndValues].flatMap(piecesOf);
  // A value such as the text of a message holds spaces, so no piece of it is a name.
  return pieces.some(isPromoPiece) || holdsPromoWebsiteInside(comparableLink);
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

// The address of a promo website holds the account's name. The search for an address takes long on
// a long run of marks, so it runs only on a part that holds such a name.
const mayHoldPromoAddress = (part: string): boolean => {
  const cleanedPart = cleanAccountText(comparableFormOf(part));
  return CLEANED_PROMO_ACCOUNTS.some((account) => cleanedPart.includes(account));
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
  const namingParts = decodedParts.filter(mayHoldPromoAddress);
  const windows = namingParts.flatMap(searchedFormsOf).flatMap(addressWindowsOf);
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

// Builders that give each customer a host and are no private suffix, so they are named.
const NAMED_SITE_BUILDERS = [
  "wordpress.com",
  "godaddysites.com",
  "blogspot.sg",
  "surge.sh",
  "neocities.org",
  "000webhostapp.com",
  "visme.co",
  "weebly.com",
  "blogspot.co.id",
  "mystrikingly.com",
  "jimdosite.com",
  "site123.me",
  "gitbook.io",
  "softr.app",
  "substack.com",
  "tumblr.com",
  "canva.site",
];
// The public suffix list gives these a name per page, and the page is another site's, translated.
const TRANSLATED_PAGE_SUFFIX = ".translate.goog";
// visme.co serves its own shared pages under these.
const SHARED_VISME_HOSTS = /^(?:my|forms)\.(?:.+\.)?visme\.co$/;

// Hosts under a builder that everybody shares, so that no one body owns them.
const HOSTS_EVERYBODY_SHARES: readonly string[] = [
  "my.canva.site",
  "at.tumblr.com",
  "m.tumblr.com",
  "open.substack.com",
  "app.gitbook.io",
];

// A name of its own on a site builder, as in "name.vercel.app", is the site of one body. The builder
// itself, as "vercel.app", is not such a name.
const isOwnSiteOnBuilder = (host: string): boolean => {
  if (HOSTS_EVERYBODY_SHARES.includes(host)) return false;
  if (SHARED_VISME_HOSTS.test(host) || host.endsWith(TRANSLATED_PAGE_SUFFIX)) return false;
  if (NAMED_SITE_BUILDERS.some((builder) => host.endsWith(`.${builder}`))) return true;
  return isUnderPrivateSuffix(host) && getDomain(host) !== host;
};

// On a shared host the path says whose page it is, unless the host already says whose site it is.
export const isPathOwnedHost = (host: string): boolean =>
  isSharedHost(host) && !isOwnSiteOnBuilder(host);

/**
 * True for a website that is the site of a promo account. The labels of its host decide, and the
 * path counts only on a shared host that is no name of its own on a site builder.
 */
export const isPromoWebsite = (website: string): boolean => {
  const host = hostOfLink(website);
  if (host === null) return false;
  return holdsPromoHostLabel(host) || (isPathOwnedHost(host) && isPromoLink(website));
};

// On a shared host a page of an account can also stand behind one of these, as in
// "facebook.com/groups/name".
const SHARED_HOST_PAGE_PREFIXES = new Set([
  "_u",
  "stories",
  "groups",
  "company",
  "user",
  "pg",
  "pages",
  "people",
  "add",
]);

const isPromoPageBehindPrefix = (link: string): boolean => {
  const url = parsedLinkOf(link);
  const host = hostOfLink(link);
  if (url === null || host === null || !isPathOwnedHost(host)) return false;
  const [prefix = "", account = ""] = url.pathname.split("/").filter((segment) => segment !== "");
  return SHARED_HOST_PAGE_PREFIXES.has(prefix.toLowerCase()) && isPromoName(account);
};

const isPromoSiteOrPage = (link: string): boolean =>
  isPromoWebsite(link) || isPromoPageBehindPrefix(link);

// The query parameters in which a redirect names its target.
const REDIRECT_TARGET_PARAMETERS = [
  "u",
  "url",
  "q",
  "link",
  "to",
  "target",
  "dest",
  "destination",
  "redirect",
  "redirect_url",
  "redirect_uri",
  "next",
];
// A redirect can give a further redirect as its target.
const MAX_REDIRECTS_FOLLOWED = 2;
const WEB_SCHEME = /^https?:\/\//i;

// True for one web address alone. Without a scheme its host needs a dot, and an @ before its path
// makes it an email address.
const isOneWebAddress = (text: string): boolean => {
  if (/\s/.test(text)) return false;
  if (!WEB_SCHEME.test(text)) {
    const [authority = ""] = text.split(/[/?#]/);
    if (!authority.includes(".") || authority.includes("@")) return false;
  }
  return parsedLinkOf(text) !== null;
};

// The query gives a value decoded once, and an address can be encoded twice.
const redirectTargetOf = (value: string): string | null => {
  const decodedForms = [value, decodedPart(value)];
  const comparableForms = decodedForms.map((form) => comparableFormOf(form).trim());
  return comparableForms.find(isOneWebAddress) ?? null;
};

const redirectTargetsOf = (link: string): string[] => {
  const url = parsedLinkOf(link);
  if (url === null) return [];
  const values = REDIRECT_TARGET_PARAMETERS.flatMap((name) => url.searchParams.getAll(name));
  return values.flatMap((value) => redirectTargetOf(value) ?? []);
};

const leadsToPromoAccountWithin = (link: string, redirectsLeft: number): boolean => {
  const comparableLink = comparableFormOf(link).trim();
  if (isPromoSiteOrPage(comparableLink)) return true;
  if (redirectsLeft === 0) return false;
  const targets = redirectTargetsOf(comparableLink);
  return targets.some((target) => leadsToPromoAccountWithin(target, redirectsLeft - 1));
};

/**
 * True when the link is the site or page of a promo account, or redirects to one. A promo account
 * that is only mentioned in the link does not count.
 */
export const leadsToPromoAccount = (link: string): boolean =>
  leadsToPromoAccountWithin(link, MAX_REDIRECTS_FOLLOWED);

/** True when a promo account is named anywhere in the link, or the link is the account's site. */
export const namesPromoAccount = (link: string): boolean =>
  holdsPromoName(link) || isPromoWebsite(link);
