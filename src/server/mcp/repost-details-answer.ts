import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/repost-details-answer");

import { isRegistrationOpenIn } from "@/app/competitions/[institutionSlug]/[slug]/repost-shared-values";
import { absoluteSiteUrl } from "@/config/site-url";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import { type ListingText, toListingText } from "@/server/mcp/competition-answers";
import { isContactLink, withoutContactsKeepingLines } from "@/server/mcp/repost-contact-check";
import { isPersonLink } from "@/server/reposts/repost-person-link";
import type { PublicRepostDetail, RepostCabangView } from "@/server/reposts/repost-public-read";

// What the tool for a connected account says of a repost. Never a contact, a guidebook, an organizer
// site, an original post, a source account or a poster: the answer is built field by field.

export const REGISTRATION_NOTES = {
  closed: "Registration has closed.",
  noLink: "The page of this repost holds no registration link.",
  contactOnly: "The registration goes through a contact that only the page shows.",
  wordsLeftOut:
    "The page of this repost shows a link or contact on how to register that is left out here.",
} as const;

// Null also when nothing but contacts was written.
const toContactFreeText = (text: string | null): ListingText | null => {
  if (text === null) return null;
  const cleanedText = withoutContactsKeepingLines(text);
  return toListingText(cleanedText.trim() === "" ? null : cleanedText);
};

// The filter writes a CRLF line break as \n, which leaves nothing out.
const isAnythingLeftOut = (words: string | null, givenWords: ListingText | null): boolean =>
  words !== null && givenWords?.listingText !== words.replaceAll("\r\n", "\n");

const leadsToContactOrPerson = (link: string): boolean => isContactLink(link) || isPersonLink(link);

type RegistrationWay = Pick<RepostCabangView, "registrationUrl" | "registrationInstructions">;

const openRegistrationWayOf = ({ registrationUrl, registrationInstructions }: RegistrationWay) => {
  const isLinkWithheld = registrationUrl !== null && leadsToContactOrPerson(registrationUrl);
  const givenWords = toContactFreeText(registrationInstructions);
  // The first that applies is the one note.
  const noteOf = () => {
    if (isLinkWithheld) return REGISTRATION_NOTES.contactOnly;
    if (isAnythingLeftOut(registrationInstructions, givenWords)) {
      return REGISTRATION_NOTES.wordsLeftOut;
    }
    const holdsNoWay = registrationUrl === null && registrationInstructions === null;
    return holdsNoWay ? REGISTRATION_NOTES.noLink : null;
  };
  return {
    registrationUrl: isLinkWithheld ? null : toListingText(registrationUrl),
    registrationInstructions: givenWords,
    registrationNote: noteOf(),
  };
};

const CLOSED_REGISTRATION_WAY = {
  registrationUrl: null,
  registrationInstructions: null,
  registrationNote: REGISTRATION_NOTES.closed,
};

type LombaClose = { isLombaClosed: boolean; now: Date };

const toCabangAnswer = (cabang: RepostCabangView, { isLombaClosed, now }: LombaClose) => {
  const isOpen = !isLombaClosed && cabang.cancelledAt === null && isRegistrationOpenIn(cabang, now);
  return {
    title: toListingText(cabang.title),
    description: toContactFreeText(cabang.description),
    registrationEndAt: cabang.registrationEndAt,
    registrationEndHasTime: cabang.registrationEndHasTime,
    registrationState: isOpen ? "open" : "closed",
    ...(isOpen ? openRegistrationWayOf(cabang) : CLOSED_REGISTRATION_WAY),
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
    description: toContactFreeText(onlyCabang?.description ?? null),
    cabang: repost.categories.map((cabang) => toCabangAnswer(cabang, { isLombaClosed, now })),
  };
};
