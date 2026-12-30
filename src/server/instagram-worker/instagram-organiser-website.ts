import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-organiser-website");

import { holdsPlainWrittenHost, withoutTrailingMarks } from "@/lib/text/split-links";
import {
  isFreeOrThrowawayEmailDomain,
  registrableDomainOf,
} from "@/server/host-trust/email-domain";
import {
  holdsPromoName,
  holdsPromoWebsiteInside,
  hostOfLink,
  isPromoWebsite,
} from "@/server/instagram-worker/instagram-promo-site";
import type { RepostInput } from "@/server/reposts/repost-fields";
import { isPersonLink } from "@/server/reposts/repost-person-link";
import {
  mayBeAccountName,
  printedLinksOf,
  withoutInvisibleCharacters,
} from "@/server/reposts/repost-printed-links";
import { withWebScheme } from "@/server/reposts/repost-reading-proposal";
import { isSharedHost } from "@/server/reposts/repost-shared-hosts";

// note is about the links of the post, and heldWebsiteNote about the website the input holds.
export type OrganiserWebsite = {
  website: string | null;
  note: string | null;
  heldWebsiteNote?: string;
};

const unusedWebsiteNote = (address: string): string =>
  `Situs penyelenggara tidak diisi dari alamat ini karena memuat nama akun promosi: ${address}`;

const takenWebsiteNote = (address: string): string =>
  `Situs penyelenggara diambil dari alamat yang memuat nama akun promosi: ${address}. Periksa dulu.`;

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

// The host of a link that may lead to the organiser's own site, or null.
const candidateHostOf = (link: string): string | null => {
  const host = hostOfLink(link);
  if (host === null || isSharedHost(host) || isFreeOrThrowawayEmailDomain(host)) return null;
  if (!isWrittenWithPlainHost(link) || isPersonLink(link)) return null;
  if (isPromoWebsite(link) || holdsPromoWebsiteInside(link)) return null;
  return host;
};

type SiteLink = { host: string; link: string };

// The first candidate of each registrable domain, in the order of the links.
const siteLinksOf = (links: readonly string[]): SiteLink[] => {
  const siteByDomain = new Map<string, SiteLink>();
  for (const link of links) {
    const host = candidateHostOf(link);
    if (host === null) continue;
    const domain = registrableDomainOf(host);
    if (domain === null || siteByDomain.has(domain)) continue;
    siteByDomain.set(domain, { host, link });
  }
  return [...siteByDomain.values()];
};

type PostSites = { sites: SiteLink[]; isFromPromoName: boolean };

// The links with a promo name behind their host count only when no other link gives a site.
const postSitesOf = (links: readonly string[]): PostSites => {
  const plainSites = siteLinksOf(links.filter((link) => !holdsPromoName(link)));
  if (plainSites.length > 0) return { sites: plainSites, isFromPromoName: false };
  return { sites: siteLinksOf(links.filter(holdsPromoName)), isFromPromoName: true };
};

// One site fills its address alone, without the page behind it.
const websiteOfSites = ({ sites, isFromPromoName }: PostSites): OrganiserWebsite => {
  const [site, ...otherSites] = sites;
  if (site === undefined) return { website: null, note: null };
  if (otherSites.length > 0) {
    const hosts = sites.map((one) => one.host);
    return { website: null, note: severalWebsitesNote(hosts) };
  }
  const note = isFromPromoName ? takenWebsiteNote(site.link) : null;
  return { website: `https://${site.host}`, note };
};

const isTakenFrom = ({ sites, isFromPromoName }: PostSites, link: string): boolean =>
  isFromPromoName && sites.length === 1 && sites[0]?.link === link;

/**
 * The organiser's website of a draft of the reader. A website the input holds stays unless it holds
 * a promo name or is the site of a promo account. Otherwise the caption, the sign-up links, the
 * guidebook links and a held website with a promo name must name exactly one site that can be the
 * organiser's own, and a note names the sites when they name several. A link with a promo name in
 * its host, or with a promo website inside it, names none. One with a promo name behind its host
 * counts only when no link without one names a site, and a note gives its address. A note also gives
 * the address of a held website with a promo name that the site was not taken from, unless it is a
 * promo website itself.
 */
export const organiserWebsiteOf = (input: RepostInput, caption: string): OrganiserWebsite => {
  const held = input.organizerWebsiteUrl;
  const links = linksOfPost(input, caption);
  if (!held || isPromoWebsite(held)) return websiteOfSites(postSitesOf(links));
  if (!holdsPromoName(held)) return { website: held, note: null };
  const postSites = postSitesOf([held, ...links]);
  const found = websiteOfSites(postSites);
  if (isTakenFrom(postSites, held)) return found;
  return { ...found, heldWebsiteNote: unusedWebsiteNote(held) };
};
