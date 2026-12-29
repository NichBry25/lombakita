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

/** True when the link's first path segment, or the first label of its host, is a promo account. */
export const isPromoLink = (link: string): boolean => {
  const url = parsedLinkOf(link.trim());
  if (url === null) return false;
  const [firstSegment = ""] = url.pathname.split("/").filter((segment) => segment !== "");
  const [firstLabel = ""] = url.hostname.replace(/^www\./, "").split(".");
  return isPromoName(firstSegment) || isPromoName(firstLabel);
};

/** The host in lower case without a leading www, or null when the link is no web address. */
export const hostOfLink = (link: string): string | null => {
  const url = parsedLinkOf(link);
  if (url === null) return null;
  return url.hostname.replace(/^www\./, "").replace(/\.$/, "");
};

const holdsPromoHostLabel = (host: string): boolean => host.split(".").some(isPromoName);

/** True for a link of a promo account, or on a host that carries the name of one in any label. */
export const isPromoSite = (link: string): boolean => {
  if (isPromoLink(link)) return true;
  const host = hostOfLink(link);
  return host !== null && holdsPromoHostLabel(host);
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
