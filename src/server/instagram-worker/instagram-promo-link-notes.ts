// What staff are told of a promo account's link that a draft holds, or that was taken out of it.

import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-promo-link-notes");

import { holdsPromoName, isPromoWebsite } from "@/server/instagram-worker/instagram-promo-site";
import { PROMO_NAME_IN_LINK_NOTE } from "@/server/instagram-worker/instagram-review-notes";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";
import type { RepostGuidebookInput } from "@/server/reposts/repost-guidebook-list";
import { printedLinkMatchesOf } from "@/server/reposts/repost-printed-links";

const PROMO_LINK_REMOVED_NOTE = "Tautan akun promosi tidak dipakai. Periksa postingannya.";

export const CABANG_LINK_FIELDS = ["registrationUrl", "guidebookUrl"] as const;

const namesPromoAccount = (link: string): boolean => holdsPromoName(link) || isPromoWebsite(link);

const printedLinksIn = (text: string | null | undefined): string[] =>
  printedLinkMatchesOf(text ?? "").map(({ link }) => link);

// The link fields of one cabang and the links its texts print.
const linksOfCabang = (cabang: RepostCabangInput): string[] => {
  const fieldLinks = CABANG_LINK_FIELDS.map((field) => cabang[field]);
  const textLinks = [cabang.registrationInstructions, cabang.description].flatMap(printedLinksIn);
  return [...fieldLinks, ...textLinks].filter((link): link is string => Boolean(link));
};

const promoNamedCabangNotesOf = (cabang: RepostCabangInput): string[] =>
  linksOfCabang(cabang).some(namesPromoAccount) ? [PROMO_NAME_IN_LINK_NOTE] : [];

const removedCabangLinkNotesOf = (
  before: RepostCabangInput | undefined,
  after: RepostCabangInput | undefined,
): string[] => {
  const isLinkRemoved = CABANG_LINK_FIELDS.some((field) => before?.[field] && !after?.[field]);
  return isLinkRemoved ? [PROMO_LINK_REMOVED_NOTE] : [];
};

type NotedCabang = { cabang: RepostCabangInput; notes: string[] };

/**
 * Each cabang with its notes on promo links added: one for a link or text that names a promo
 * account, and one for a link field the removal of promo links emptied. The cabang of the three
 * lists stand in one order.
 */
export const withPromoLinkNotes = <Noted extends NotedCabang>(
  notedCabang: readonly Noted[],
  beforeRemoval: RepostInput,
  afterRemoval: RepostInput,
): Noted[] =>
  notedCabang.map((noted, position) => {
    const before = beforeRemoval.categories?.[position];
    const after = afterRemoval.categories?.[position];
    const namedNotes = promoNamedCabangNotesOf(noted.cabang);
    const removedNotes = removedCabangLinkNotesOf(before, after);
    return { ...noted, notes: [...noted.notes, ...namedNotes, ...removedNotes] };
  });

/**
 * The notes on promo links of the guidebook list: one when the removal of promo links took a
 * guidebook out, and one when a listed link names a promo account.
 */
export const promoGuidebookNotesOf = (
  beforeRemoval: RepostInput,
  afterRemoval: RepostInput,
  listed: readonly RepostGuidebookInput[],
): string[] => {
  const countBefore = beforeRemoval.guidebooks?.length ?? 0;
  const countAfter = afterRemoval.guidebooks?.length ?? 0;
  const removedNotes = countAfter < countBefore ? [PROMO_LINK_REMOVED_NOTE] : [];
  const links = listed.map((guidebook) => guidebook.url);
  const holdsPromoNamedLink = links.some((link) => link !== null && namesPromoAccount(link));
  const namedNotes = holdsPromoNamedLink ? [PROMO_NAME_IN_LINK_NOTE] : [];
  return [...removedNotes, ...namedNotes];
};
