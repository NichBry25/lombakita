import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/competition-answers");

import { z } from "zod";
import { signInLinkOf } from "@/lib/auth/signInLinkOf";
import { withoutLinksAndPhoneNumbers } from "@/lib/reposts/repost-prize-text";
import {
  hidePhoneNumbers,
  NUMBER_ON_LISTING_PAGE,
  NUMBER_ON_ORGANIZER_PAGE,
} from "@/server/mcp/hide-phone-numbers";
import type {
  OpenCompetitionPrice,
  OpenHostedCabang,
  OpenHostedCompetition,
  OpenOrganizer,
  OpenPrize,
  OpenRepostCabang,
  OpenRepostCompetition,
  OpenRepostStage,
  OpenRound,
  OpenSearchItem,
} from "@/server/open-api/open-competitions";

// Every piece of text another person wrote leaves as a ListingText, so a reader can tell it from
// what Lombakita says. Each answer is built field by field, so a field added to the public read does
// not reach a tool by itself. A phone number in such a text is left out of the public answers. The
// tools of a connected person use toListingText for the full text, and toContactFreeListingText for
// text that another person typed without knowing that an assistant reads it.

export const listingTextSchema = z.strictObject({ listingText: z.string() });

export type ListingText = z.infer<typeof listingTextSchema>;

export const toListingText = (text: string | null): ListingText | null =>
  text === null ? null : { listingText: text };

/**
 * For text that another person typed and who does not know that an assistant reads it. Links and
 * phone numbers are taken out, and a text with nothing left is null.
 */
export const toContactFreeListingText = (text: string | null): ListingText | null => {
  if (text === null) return null;
  const remainingText = withoutLinksAndPhoneNumbers(text);
  return remainingText === "" ? null : toListingText(remainingText);
};

const toPublicListingText = (
  text: string | null,
  phrase: string = NUMBER_ON_LISTING_PAGE,
): ListingText | null => {
  if (text === null) return null;
  return toListingText(hidePhoneNumbers(text, phrase));
};

// A link with a phrase in it leads nowhere, so a link that holds a number is left out whole.
const toPublicLinkText = (link: string | null): ListingText | null => {
  if (link === null) return null;
  const holdsNumber = hidePhoneNumbers(link, NUMBER_ON_LISTING_PAGE) !== link;
  return holdsNumber ? null : toListingText(link);
};

export const REPOST_SIGN_IN_NOTE =
  "A repost's own page shows people who sign in its description, how to register and " +
  "contacts, where it has them. After registration closes it shows no registration link. A " +
  "Lombakita account is free. The tool read_repost_details gives the description, how to " +
  "register, the registration link and the contacts once the person connects their " +
  "Lombakita account. The tool show_repost_poster shows its posters then too. A repost may " +
  "hold no registration link.";

const toSignInUrl = (competitionUrl: string): string => {
  const { origin, pathname } = new URL(competitionUrl);
  const signInPath = signInLinkOf(pathname);
  return `${origin}${signInPath}`;
};

const toPriceAnswer = (price: OpenCompetitionPrice) => ({
  state: price.state,
  lowestAmount: price.lowestAmount,
  currency: price.currency,
  samePriceInEveryCabang: price.samePriceInEveryCabang,
});

export const toSearchItemAnswer = (item: OpenSearchItem) => ({
  url: item.url,
  institutionSlug: item.institutionSlug,
  slug: item.slug,
  channel: item.channel,
  title: toPublicListingText(item.title),
  organizerName: toPublicListingText(item.organizerName),
  location: item.location,
  registrationStartAt: item.registrationStartAt,
  registrationEndAt: item.registrationEndAt,
  eventStartAt: item.eventStartAt,
  eventEndAt: item.eventEndAt,
  phase: item.phase,
  cancelledAt: item.cancelledAt,
  cabangCount: item.cabangCount,
  mode: item.mode,
  primaryTopic: item.primaryTopic,
  price: toPriceAnswer(item.price),
  description: toPublicListingText(item.description),
  descriptionNeedsSignIn: item.descriptionNeedsSignIn,
});

const toPrizeAnswer = (prize: OpenPrize) => ({
  rankLabel: toPublicListingText(prize.rankLabel),
  title: toPublicListingText(prize.title),
  description: toPublicListingText(prize.description),
  cashAmount: toPublicListingText(prize.cashAmount),
  isCertificate: prize.isCertificate,
});

const toRepostCabangAnswer = (cabang: OpenRepostCabang) => ({
  title: toPublicListingText(cabang.title),
  registrationEndAt: cabang.registrationEndAt,
  registrationEndHasTime: cabang.registrationEndHasTime,
  audience: cabang.audience,
  mode: cabang.mode,
  price: {
    state: cabang.price.state,
    basis: cabang.price.basis,
    amountToday: cabang.price.amountToday,
    currency: cabang.price.currency,
    hasOtherPricesToday: cabang.price.hasOtherPricesToday,
  },
  prizeTotalAmount: cabang.prizeTotalAmount,
  topics: cabang.topics,
  prizes: cabang.prizes.map(toPrizeAnswer),
});

const toRepostStageAnswer = (stage: OpenRepostStage) => ({
  title: toPublicListingText(stage.title),
  startsOn: stage.startsOn,
  endsOn: stage.endsOn,
});

export const toRepostCompetitionAnswer = (competition: OpenRepostCompetition) => ({
  url: competition.url,
  institutionSlug: competition.institutionSlug,
  slug: competition.slug,
  channel: competition.channel,
  title: toPublicListingText(competition.title),
  organizerName: toPublicListingText(competition.organizerName),
  location: competition.location,
  city: toPublicListingText(competition.city),
  registrationStartAt: competition.registrationStartAt,
  registrationEndAt: competition.registrationEndAt,
  eventStartAt: competition.eventStartAt,
  eventEndAt: competition.eventEndAt,
  phase: competition.phase,
  cancelledAt: competition.cancelledAt,
  price: toPriceAnswer(competition.price),
  description: toPublicListingText(competition.description),
  descriptionNeedsSignIn: competition.descriptionNeedsSignIn,
  signInUrl: toSignInUrl(competition.url),
  signInNote: REPOST_SIGN_IN_NOTE,
  cabang: competition.cabang.map(toRepostCabangAnswer),
  stages: competition.stages.map(toRepostStageAnswer),
});

const toHostedCabangPriceAnswer = (price: OpenHostedCabang["price"]) => ({
  state: price.state,
  basis: price.basis,
  amountToday: price.amountToday,
  currency: price.currency,
  waves: price.waves.map((wave) => ({
    amount: wave.amount,
    endsOn: wave.endsOn,
    isCurrent: wave.isCurrent,
  })),
});

const toHostedCabangAnswer = (cabang: OpenHostedCabang) => ({
  title: toPublicListingText(cabang.title),
  registrationEndAt: cabang.registrationEndAt,
  registrationEndHasTime: cabang.registrationEndHasTime,
  audience: cabang.audience,
  mode: cabang.mode,
  price: toHostedCabangPriceAnswer(cabang.price),
  prizeTotalAmount: cabang.prizeTotalAmount,
  topics: cabang.topics,
  submissionDeadlineAt: cabang.submissionDeadlineAt,
  submissionDeadlineHasTime: cabang.submissionDeadlineHasTime,
  minTeamSize: cabang.minTeamSize,
  maxTeamSize: cabang.maxTeamSize,
  prizeFirstAmount: cabang.prizeFirstAmount,
  prizes: cabang.prizes.map(toPrizeAnswer),
  description: toPublicListingText(cabang.description),
  minimumParticipantEntries: cabang.minimumParticipantEntries,
  resultAnnouncementAt: cabang.resultAnnouncementAt,
  cancelledAt: cabang.cancelledAt,
});

const toOrganizerAnswer = (organizer: OpenOrganizer) => ({
  slug: organizer.slug,
  // The page at url does not show this text, and the page of the organizer does.
  about: toPublicListingText(organizer.about, NUMBER_ON_ORGANIZER_PAGE),
  websiteUrl: toPublicLinkText(organizer.websiteUrl),
  socialLinks: organizer.socialLinks.flatMap((link) => {
    const url = toPublicLinkText(link.url);
    return url === null ? [] : [{ platform: link.platform, url }];
  }),
});

const toRoundAnswer = (round: OpenRound) => ({
  title: toPublicListingText(round.title),
  description: toPublicListingText(round.description),
  startsAt: round.startsAt,
  endsAt: round.endsAt,
  platformLabel: toPublicListingText(round.platformLabel),
});

export const toHostedCompetitionAnswer = (competition: OpenHostedCompetition) => ({
  url: competition.url,
  institutionSlug: competition.institutionSlug,
  slug: competition.slug,
  channel: competition.channel,
  title: toPublicListingText(competition.title),
  organizerName: toPublicListingText(competition.organizerName),
  location: competition.location,
  city: toPublicListingText(competition.city),
  registrationStartAt: competition.registrationStartAt,
  registrationEndAt: competition.registrationEndAt,
  eventStartAt: competition.eventStartAt,
  eventEndAt: competition.eventEndAt,
  phase: competition.phase,
  cancelledAt: competition.cancelledAt,
  price: toPriceAnswer(competition.price),
  description: toPublicListingText(competition.description),
  descriptionNeedsSignIn: competition.descriptionNeedsSignIn,
  cabang: competition.cabang.map(toHostedCabangAnswer),
  resultAnnouncementAt: competition.resultAnnouncementAt,
  guidebookUrl: toPublicLinkText(competition.guidebookUrl),
  eligibilityNote: toPublicListingText(competition.eligibilityNote),
  registrationState: competition.registrationState,
  registrationUrl:
    competition.registrationState === "open" ? `${competition.url}/registration` : null,
  underReview: competition.underReview,
  registrationPaused: competition.registrationPaused,
  organizer: toOrganizerAnswer(competition.organizer),
  rounds: competition.rounds.map(toRoundAnswer),
});
