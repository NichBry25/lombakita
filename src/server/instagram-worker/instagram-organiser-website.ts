import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-organiser-website");

import { registrableDomainOf } from "@/server/host-trust/email-domain";
import { isPromoLink, isPromoName } from "@/server/instagram-worker/instagram-promo-accounts";
import type { RepostInput } from "@/server/reposts/repost-fields";
import { isPersonLink } from "@/server/reposts/repost-person-link";
import { endingOfNameAlone, printedLinksOf } from "@/server/reposts/repost-printed-links";
import { withWebScheme } from "@/server/reposts/repost-reading-proposal";
import { isSharedHost } from "@/server/reposts/repost-shared-hosts";

export type OrganiserWebsite = { website: string | null; note: string | null };

const severalWebsitesNote = (hosts: readonly string[]): string =>
  `Ada lebih dari satu situs di postingan, tidak ada yang diisi: ${hosts.join(", ")}`;

// The host in lower case without a leading www, or null when the link is no web address.
const hostOfLink = (link: string): string | null => {
  try {
    const { hostname } = new URL(withWebScheme(link));
    return hostname.replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return null;
  }
};

// A link of a promo account, or on a host that carries the name of one in any label.
const isPromoSite = (link: string): boolean => {
  if (isPromoLink(link)) return true;
  const host = hostOfLink(link);
  return host !== null && host.split(".").some(isPromoName);
};

// Account names on Instagram often end like a domain, as in "quartal.id".
const SITE_ENDINGS_OF_A_NAME_ALONE = new Set([
  "com",
  "org",
  "net",
  "ac.id",
  "sch.id",
  "or.id",
  "co.id",
  "go.id",
  "web.id",
  "my.id",
]);

const mayBeAccountName = (printedLink: string): boolean => {
  const ending = endingOfNameAlone(printedLink);
  return ending !== null && !SITE_ENDINGS_OF_A_NAME_ALONE.has(ending);
};

const linksOfPost = (input: RepostInput, caption: string): string[] => {
  const captionLinks = printedLinksOf(caption).filter((link) => !mayBeAccountName(link));
  const cabang = input.categories ?? [];
  const registrationLinks = cabang.map((category) => category.registrationUrl);
  const cabangGuidebookLinks = cabang.map((category) => category.guidebookUrl);
  const listedGuidebookLinks = (input.guidebooks ?? []).map((guidebook) => guidebook.url);
  const links = [
    ...captionLinks,
    ...registrationLinks,
    ...cabangGuidebookLinks,
    ...listedGuidebookLinks,
  ];
  return links.filter((link): link is string => Boolean(link));
};

// The host of a link that may be the organiser's own site, or null.
const candidateHostOf = (link: string): string | null => {
  const host = hostOfLink(link);
  if (host === null || isSharedHost(host)) return null;
  if (isPersonLink(link) || isPromoSite(link)) return null;
  return host;
};

// The host of the first candidate of each registrable domain, in the order of the links.
const siteHostsOf = (links: readonly string[]): string[] => {
  const hostByDomain = new Map<string, string>();
  for (const link of links) {
    const host = candidateHostOf(link);
    if (host === null) continue;
    const domain = registrableDomainOf(host);
    if (domain === null || hostByDomain.has(domain)) continue;
    hostByDomain.set(domain, host);
  }
  return [...hostByDomain.values()];
};

/**
 * The organiser's website of a draft of the reader. A website the input holds stays unless it is a
 * promo link. Otherwise the caption, the sign-up links and the guidebook links must name exactly one
 * site that can be the organiser's own, and a note names the sites when they name several.
 */
export const organiserWebsiteOf = (input: RepostInput, caption: string): OrganiserWebsite => {
  const held = input.organizerWebsiteUrl;
  if (held && !isPromoSite(held)) return { website: held, note: null };

  const [host, ...otherHosts] = siteHostsOf(linksOfPost(input, caption));
  if (host === undefined) return { website: null, note: null };
  if (otherHosts.length > 0) {
    return { website: null, note: severalWebsitesNote([host, ...otherHosts]) };
  }
  return { website: `https://${host}`, note: null };
};
