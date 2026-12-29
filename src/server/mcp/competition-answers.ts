import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/competition-answers");

import { z } from "zod";
import { signInLinkOf } from "@/lib/auth/signInLinkOf";
import type {
  OpenCompetitionPrice,
  OpenHostedCabang,
  OpenHostedCompetition,
  OpenOrganizer,
  OpenPrize,
  OpenRepostCabang,
  OpenRepostCompetition,
  OpenRound,
  OpenSearchItem,
} from "@/server/open-api/open-competitions";

// Every piece of text another person wrote leaves as a ListingText, so a reader can tell it from
// what Lombakita says. Each answer is built field by field, so a field added to the public read does
// not reach a tool by itself.

export const listingTextSchema = z.strictObject({ listingText: z.string() });

export type ListingText = z.infer<typeof listingTextSchema>;

export const toListingText = (text: string | null): ListingText | null =>
  text === null ? null : { listingText: text };

export const REPOST_SIGN_IN_NOTE =
  "A repost's own page shows people who sign in its description, how to register and " +
  "contacts, where it has them. After registration closes it shows no registration link. A " +
  "Lombakita account is free. The tool read_repost_details gives the description, how to " +
  "register, the registration link and the contacts once the person connects their " +
  "Lombakita account. A repost may hold no registration link.";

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
  title: toListingText(item.title),
  organizerName: toListingText(item.organizerName),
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
  description: toListingText(item.description),
  descriptionNeedsSignIn: item.descriptionNeedsSignIn,
});

const toPrizeAnswer = (prize: OpenPrize) => ({
  rankLabel: toListingText(prize.rankLabel),
  title: toListingText(prize.title),
  description: toListingText(prize.description),
  cashAmount: toListingText(prize.cashAmount),
  isCertificate: prize.isCertificate,
});

const toRepostCabangAnswer = (cabang: OpenRepostCabang) => ({
  title: toListingText(cabang.title),
  registrationEndAt: cabang.registrationEndAt,
  registrationEndHasTime: cabang.registrationEndHasTime,
  audience: cabang.audience,
  mode: cabang.mode,
  price: {
    state: cabang.price.state,
    basis: cabang.price.basis,
    amountToday: cabang.price.amountToday,
    currency: cabang.price.currency,
  },
  prizeTotalAmount: cabang.prizeTotalAmount,
  topics: cabang.topics,
  prizes: cabang.prizes.map(toPrizeAnswer),
});

export const toRepostCompetitionAnswer = (competition: OpenRepostCompetition) => ({
  url: competition.url,
  institutionSlug: competition.institutionSlug,
  slug: competition.slug,
  channel: competition.channel,
  title: toListingText(competition.title),
  organizerName: toListingText(competition.organizerName),
  location: competition.location,
  city: toListingText(competition.city),
  registrationStartAt: competition.registrationStartAt,
  registrationEndAt: competition.registrationEndAt,
  eventStartAt: competition.eventStartAt,
  eventEndAt: competition.eventEndAt,
  phase: competition.phase,
  cancelledAt: competition.cancelledAt,
  price: toPriceAnswer(competition.price),
  description: toListingText(competition.description),
  descriptionNeedsSignIn: competition.descriptionNeedsSignIn,
  signInUrl: toSignInUrl(competition.url),
  signInNote: REPOST_SIGN_IN_NOTE,
  cabang: competition.cabang.map(toRepostCabangAnswer),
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
  title: toListingText(cabang.title),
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
  description: toListingText(cabang.description),
  minimumParticipantEntries: cabang.minimumParticipantEntries,
  resultAnnouncementAt: cabang.resultAnnouncementAt,
  cancelledAt: cabang.cancelledAt,
});

const toOrganizerAnswer = (organizer: OpenOrganizer) => ({
  slug: organizer.slug,
  about: toListingText(organizer.about),
  websiteUrl: toListingText(organizer.websiteUrl),
  socialLinks: organizer.socialLinks.map((link) => ({
    platform: link.platform,
    url: toListingText(link.url),
  })),
});

const toRoundAnswer = (round: OpenRound) => ({
  title: toListingText(round.title),
  description: toListingText(round.description),
  startsAt: round.startsAt,
  endsAt: round.endsAt,
  platformLabel: toListingText(round.platformLabel),
});

export const toHostedCompetitionAnswer = (competition: OpenHostedCompetition) => ({
  url: competition.url,
  institutionSlug: competition.institutionSlug,
  slug: competition.slug,
  channel: competition.channel,
  title: toListingText(competition.title),
  organizerName: toListingText(competition.organizerName),
  location: competition.location,
  city: toListingText(competition.city),
  registrationStartAt: competition.registrationStartAt,
  registrationEndAt: competition.registrationEndAt,
  eventStartAt: competition.eventStartAt,
  eventEndAt: competition.eventEndAt,
  phase: competition.phase,
  cancelledAt: competition.cancelledAt,
  price: toPriceAnswer(competition.price),
  description: toListingText(competition.description),
  descriptionNeedsSignIn: competition.descriptionNeedsSignIn,
  cabang: competition.cabang.map(toHostedCabangAnswer),
  resultAnnouncementAt: competition.resultAnnouncementAt,
  guidebookUrl: toListingText(competition.guidebookUrl),
  eligibilityNote: toListingText(competition.eligibilityNote),
  registrationState: competition.registrationState,
  underReview: competition.underReview,
  registrationPaused: competition.registrationPaused,
  organizer: toOrganizerAnswer(competition.organizer),
  rounds: competition.rounds.map(toRoundAnswer),
});
