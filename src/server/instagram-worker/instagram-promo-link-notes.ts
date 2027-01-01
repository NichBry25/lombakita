// What staff are told of a promo account's link that a draft holds, or that was taken out of it, and
// the form of the link fields that the removal of promo links reads.

import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-promo-link-notes");

import { splitLinks } from "@/lib/text/split-links";
import {
  leadsToPromoAccount,
  namesPromoAccount,
} from "@/server/instagram-worker/instagram-promo-site";
import {
  PROMO_LINK_REMOVED_NOTE,
  PROMO_NAME_IN_LINK_NOTE,
} from "@/server/instagram-worker/instagram-review-notes";
import { isBody } from "@/server/reposts/repost-body-readers";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";
import {
  guidebookIdentityOf,
  type RepostGuidebookInput,
} from "@/server/reposts/repost-guidebook-list";
import {
  printedLinkMatchesOf,
  withoutInvisibleCharacters,
} from "@/server/reposts/repost-printed-links";
import {
  textOf,
  websiteAddressOf,
  withDotsForHostStars,
} from "@/server/reposts/repost-reading-proposal";

export const CABANG_LINK_FIELDS = ["registrationUrl", "guidebookUrl"] as const;

const withVisibleCabangLinks = (cabang: RepostCabangInput): RepostCabangInput => {
  const visible = { ...cabang };
  for (const field of CABANG_LINK_FIELDS) {
    const link = cabang[field];
    if (link) visible[field] = withoutInvisibleCharacters(link);
  }
  return visible;
};

// Two entries that differed only in unseen characters are now one guidebook, which a list holds once.
const withVisibleGuidebookLinks = (
  guidebooks: readonly RepostGuidebookInput[],
): RepostGuidebookInput[] => {
  const byIdentity = new Map<string, RepostGuidebookInput>();
  for (const guidebook of guidebooks) {
    const url = guidebook.url === null ? null : withoutInvisibleCharacters(guidebook.url);
    const visible = { ...guidebook, url };
    const identity = guidebookIdentityOf(visible);
    if (!byIdentity.has(identity)) byIdentity.set(identity, visible);
  }
  return [...byIdentity.values()];
};

/** The input with no unseen character in its website and in its sign-up and guidebook links. */
export const withVisibleLinks = (input: RepostInput): RepostInput => {
  const visible: RepostInput = { ...input };
  const { organizerWebsiteUrl, categories, guidebooks } = input;
  if (typeof organizerWebsiteUrl === "string") {
    visible.organizerWebsiteUrl = withoutInvisibleCharacters(organizerWebsiteUrl);
  }
  if (categories !== undefined) visible.categories = categories.map(withVisibleCabangLinks);
  if (guidebooks !== undefined) visible.guidebooks = withVisibleGuidebookLinks(guidebooks);
  return visible;
};

// The links the pop-up behind the register button makes of a text.
const pressableLinksIn = (text: string): string[] =>
  splitLinks(text).flatMap((part) => (part.kind === "link" ? [part.href] : []));

// U+FEFF is unseen and also a space, so it can end a link that a candidate presses. The text is
// therefore also split as it is stored.
const linksInText = (text: string | null | undefined): string[] => {
  const storedText = text ?? "";
  const visibleText = withoutInvisibleCharacters(storedText);
  const printedLinks = printedLinkMatchesOf(visibleText).map(({ link }) => link);
  const pressableLinks = [storedText, visibleText].flatMap(pressableLinksIn);
  return [...printedLinks, ...pressableLinks];
};

// The link fields of one cabang and the links its texts hold.
const linksOfCabang = (cabang: RepostCabangInput): string[] => {
  const fieldLinks = CABANG_LINK_FIELDS.map((field) => cabang[field]);
  const textLinks = [cabang.registrationInstructions, cabang.description].flatMap(linksInText);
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
 * account, and one for a link field the removal of promo links emptied. A note the cabang holds
 * already is not added again. The cabang of the three lists stand in one order.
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
    const addedNotes = [...namedNotes, ...removedNotes].filter(
      (note) => !noted.notes.includes(note),
    );
    return { ...noted, notes: [...noted.notes, ...addedNotes] };
  });

/**
 * The note on the website of the answer when it leads to a promo account, which no draft of the
 * reader takes.
 */
export const promoWebsiteNotesOf = (answer: unknown): string[] => {
  if (!isBody(answer)) return [];
  const written = websiteAddressOf(textOf(answer.organizer_website));
  const address = withDotsForHostStars(written);
  return leadsToPromoAccount(address) ? [PROMO_LINK_REMOVED_NOTE] : [];
};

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
