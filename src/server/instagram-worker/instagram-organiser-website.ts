import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-organiser-website");

import {
  isFreeOrThrowawayEmailDomain,
  registrableDomainOf,
} from "@/server/host-trust/email-domain";
import {
  hostOfLink,
  isPromoSite,
  isPromoWebsite,
} from "@/server/instagram-worker/instagram-promo-site";
import type { RepostInput } from "@/server/reposts/repost-fields";
import { isPersonLink } from "@/server/reposts/repost-person-link";
import { mayBeAccountName, printedLinksOf } from "@/server/reposts/repost-printed-links";
import { isSharedHost } from "@/server/reposts/repost-shared-hosts";

export type OrganiserWebsite = { website: string | null; note: string | null };

const severalWebsitesNote = (hosts: readonly string[]): string =>
  `Ada lebih dari satu situs di postingan, tidak ada yang diisi: ${hosts.join(", ")}`;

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
  if (host === null || isSharedHost(host) || isFreeOrThrowawayEmailDomain(host)) return null;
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
 * The organiser's website of a draft of the reader. A website the input holds stays unless it is
 * the site of a promo account. Otherwise the caption, the sign-up links and the guidebook links
 * must name exactly one site that can be the organiser's own, and a note names the sites when they
 * name several.
 */
export const organiserWebsiteOf = (input: RepostInput, caption: string): OrganiserWebsite => {
  const held = input.organizerWebsiteUrl;
  if (held && !isPromoWebsite(held)) return { website: held, note: null };

  const [host, ...otherHosts] = siteHostsOf(linksOfPost(input, caption));
  if (host === undefined) return { website: null, note: null };
  if (otherHosts.length > 0) {
    return { website: null, note: severalWebsitesNote([host, ...otherHosts]) };
  }
  return { website: `https://${host}`, note: null };
};
