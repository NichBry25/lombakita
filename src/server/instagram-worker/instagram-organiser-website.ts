import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-organiser-website");

import { holdsPlainWrittenHost, withoutTrailingMarks } from "@/lib/text/split-links";
import {
  isFreeOrThrowawayEmailDomain,
  registrableDomainOf,
} from "@/server/host-trust/email-domain";
import {
  holdsPromoName,
  hostOfLink,
  isPromoWebsite,
} from "@/server/instagram-worker/instagram-promo-site";
import { withoutInvisibleCharacters } from "@/server/instagram-worker/instagram-review-notes";
import type { RepostInput } from "@/server/reposts/repost-fields";
import { isPersonLink } from "@/server/reposts/repost-person-link";
import { mayBeAccountName, printedLinksOf } from "@/server/reposts/repost-printed-links";
import { withWebScheme } from "@/server/reposts/repost-reading-proposal";
import { isSharedHost } from "@/server/reposts/repost-shared-hosts";

// note is about the links of the post, and heldWebsiteNote about the website the input holds.
export type OrganiserWebsite = {
  website: string | null;
  note: string | null;
  heldWebsiteNote?: string;
};

const PROMO_NAME_IN_WEBSITE_NOTE =
  "Alamat Situs penyelenggara memuat nama akun promosi. Periksa dulu.";

const severalWebsitesNote = (hosts: readonly string[]): string =>
  `Ada lebih dari satu situs di postingan, tidak ada yang diisi: ${hosts.join(", ")}`;

const isWrittenWithPlainHost = (link: string): boolean => {
  const address = withoutTrailingMarks(withWebScheme(link));
  return holdsPlainWrittenHost(address);
};

const captionWebsiteLinksOf = (caption: string): string[] => {
  const visibleCaption = withoutInvisibleCharacters(caption);
  return printedLinksOf(visibleCaption).filter((link) => !mayBeAccountName(link));
};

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
  if (holdsPromoName(link) || isPromoWebsite(link)) return null;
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

const websiteOfPost = (input: RepostInput, caption: string): OrganiserWebsite => {
  const [host, ...otherHosts] = siteHostsOf(linksOfPost(input, caption));
  if (host === undefined) return { website: null, note: null };
  if (otherHosts.length > 0) {
    return { website: null, note: severalWebsitesNote([host, ...otherHosts]) };
  }
  return { website: `https://${host}`, note: null };
};

/**
 * The organiser's website of a draft of the reader. A website the input holds stays unless it holds
 * a promo name or is the site of a promo account, and a note is given for a promo name on a site
 * that is not the account's. Otherwise the caption, the sign-up links and the guidebook links must
 * name exactly one site that can be the organiser's own, which no link with a promo name is, and a
 * note names the sites when they name several.
 */
export const organiserWebsiteOf = (input: RepostInput, caption: string): OrganiserWebsite => {
  const held = input.organizerWebsiteUrl;
  if (!held || isPromoWebsite(held)) return websiteOfPost(input, caption);
  if (!holdsPromoName(held)) return { website: held, note: null };
  return { ...websiteOfPost(input, caption), heldWebsiteNote: PROMO_NAME_IN_WEBSITE_NOTE };
};
