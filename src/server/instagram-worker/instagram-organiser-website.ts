import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-organiser-website");

import { holdsPlainWrittenHost, withoutTrailingMarks } from "@/lib/text/split-links";
import {
  isFreeOrThrowawayEmailDomain,
  registrableDomainOf,
} from "@/server/host-trust/email-domain";
import {
  hostOfLink,
  isPromoLink,
  isPromoWebsite,
} from "@/server/instagram-worker/instagram-promo-site";
import type { RepostInput } from "@/server/reposts/repost-fields";
import { isPersonLink } from "@/server/reposts/repost-person-link";
import { mayBeAccountName, printedLinksOf } from "@/server/reposts/repost-printed-links";
import { withWebScheme } from "@/server/reposts/repost-reading-proposal";
import { isSharedHost } from "@/server/reposts/repost-shared-hosts";

export type OrganiserWebsite = { website: string | null; note: string | null };

const PROMO_NAME_IN_WEBSITE_NOTE =
  "Alamat Situs penyelenggara memuat nama akun promosi. Periksa dulu.";

const severalWebsitesNote = (hosts: readonly string[]): string =>
  `Ada lebih dari satu situs di postingan, tidak ada yang diisi: ${hosts.join(", ")}`;

const isWrittenWithPlainHost = (link: string): boolean => {
  const address = withoutTrailingMarks(withWebScheme(link));
  return holdsPlainWrittenHost(address);
};

const captionWebsiteLinksOf = (caption: string): string[] =>
  printedLinksOf(caption).filter((link) => !mayBeAccountName(link));

const linksOfPost = (input: RepostInput, caption: string): string[] => {
  const captionLinks = captionWebsiteLinksOf(caption);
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
  if (!isWrittenWithPlainHost(link) || isPersonLink(link)) return null;
  if (isPromoLink(link) || isPromoWebsite(link)) return null;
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

// A website that stays although its path names a promo account is for staff to judge.
const keptWebsiteOf = (website: string): OrganiserWebsite => ({
  website,
  note: isPromoLink(website) ? PROMO_NAME_IN_WEBSITE_NOTE : null,
});

/**
 * The organiser's website of a draft of the reader. A website the input holds stays unless it is
 * the site of a promo account, with a note when its path names one. Otherwise the caption, the
 * sign-up links and the guidebook links must name exactly one site that can be the organiser's own,
 * which no link with a promo name is, and a note names the sites when they name several.
 */
export const organiserWebsiteOf = (input: RepostInput, caption: string): OrganiserWebsite => {
  const held = input.organizerWebsiteUrl;
  if (held && !isPromoWebsite(held)) return keptWebsiteOf(held);

  const [host, ...otherHosts] = siteHostsOf(linksOfPost(input, caption));
  if (host === undefined) return { website: null, note: null };
  if (otherHosts.length > 0) {
    return { website: null, note: severalWebsitesNote([host, ...otherHosts]) };
  }
  return { website: `https://${host}`, note: null };
};
