import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/repost-details-answer");

import { isRegistrationOpenIn } from "@/app/competitions/[institutionSlug]/[slug]/repost-shared-values";
import { absoluteSiteUrl } from "@/config/site-url";
import {
  holdsLinkOrPhoneNumber,
  withoutLinksAndPhoneNumbers,
} from "@/lib/reposts/repost-prize-text";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import { type ListingText, toListingText } from "@/server/mcp/competition-answers";
import type { PublicRepostDetail, RepostCabangView } from "@/server/reposts/repost-public-read";

// What the tool for a connected account says of a repost. Never a contact, a guidebook, an organizer
// site, an original post, a source account or a poster: the answer is built field by field.

export const REGISTRATION_NOTES = {
  closed: "Registration has closed.",
  noLink: "The page of this repost holds no registration link.",
  contactOnly: "The registration goes through a contact that only the page shows.",
} as const;

// A link to one of these, or to a host under one, is a way to write to a person.
const CONTACT_LINK_HOSTS = ["wa.me", "whatsapp.com", "wa.link"];

const isContactHost = (hostname: string): boolean => {
  const host = hostname.replace(/\.+$/, "");
  return CONTACT_LINK_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
};

// Every run of percent escapes is read as the text it stands for. It never throws.
const decodedTextOf = (link: string): string =>
  link.replace(/(?:%[0-9a-f]{2})+/gi, (escapes) =>
    Buffer.from(escapes.replaceAll("%", ""), "hex").toString("utf8"),
  );

// With its letters taken out, the only thing the shared check can still find in a link is a phone
// number.
const holdsPhoneNumber = (text: string): boolean =>
  holdsLinkOrPhoneNumber(text.replace(/\p{L}+/gu, "|"));

const isContactLink = (link: string): boolean => {
  if (!URL.canParse(link)) return true;
  const { protocol, hostname } = new URL(link);
  if (protocol !== "http:" && protocol !== "https:") return true;
  if (isContactHost(hostname)) return true;
  return holdsPhoneNumber(decodedTextOf(link));
};

// Line by line, so that line breaks stay. A contact written over two lines is found only in the
// whole text, which then loses its line breaks.
const withoutContactsKeepingLines = (text: string): string => {
  const cleanedLines = text.split(/\r?\n/).map(withoutLinksAndPhoneNumbers);
  const joinedText = cleanedLines.join("\n");
  if (!holdsLinkOrPhoneNumber(joinedText)) return joinedText;
  return withoutLinksAndPhoneNumbers(joinedText);
};

const toDescriptionText = (description: string | null): ListingText | null => {
  if (description === null) return null;
  const cleanedText = withoutContactsKeepingLines(description);
  return toListingText(cleanedText.trim() === "" ? null : cleanedText);
};

const withheldLink = (registrationNote: string) => ({ registrationUrl: null, registrationNote });

const registrationLinkOf = (registrationUrl: string | null, isOpen: boolean) => {
  if (!isOpen) return withheldLink(REGISTRATION_NOTES.closed);
  if (registrationUrl === null) return withheldLink(REGISTRATION_NOTES.noLink);
  if (isContactLink(registrationUrl)) return withheldLink(REGISTRATION_NOTES.contactOnly);
  return { registrationUrl: toListingText(registrationUrl), registrationNote: null };
};

type LombaClose = { isLombaClosed: boolean; now: Date };

const toCabangAnswer = (cabang: RepostCabangView, { isLombaClosed, now }: LombaClose) => {
  const isOpen = !isLombaClosed && cabang.cancelledAt === null && isRegistrationOpenIn(cabang, now);
  return {
    title: toListingText(cabang.title),
    description: toDescriptionText(cabang.description),
    registrationEndAt: cabang.registrationEndAt,
    registrationEndHasTime: cabang.registrationEndHasTime,
    registrationState: isOpen ? "open" : "closed",
    ...registrationLinkOf(cabang.registrationUrl, isOpen),
  };
};

export const toRepostDetailsAnswer = (
  competition: PublicCompetitionDetail,
  repost: PublicRepostDetail,
  now: Date,
) => {
  const closeAt = competition.registrationEndAt;
  const isLombaClosed = closeAt !== null && closeAt.getTime() < now.getTime();
  // The repost page shows a description of the repost as a whole only when it has one cabang.
  const onlyCabang = repost.categories.length === 1 ? repost.categories[0] : undefined;
  const institutionSlug = competition.organizer.slug;

  return {
    url: absoluteSiteUrl(`/competitions/${institutionSlug}/${competition.slug}`),
    institutionSlug,
    slug: competition.slug,
    title: toListingText(competition.title),
    description: toDescriptionText(onlyCabang?.description ?? null),
    cabang: repost.categories.map((cabang) => toCabangAnswer(cabang, { isLombaClosed, now })),
  };
};
