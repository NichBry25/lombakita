import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/open-api/open-competitions");

import { absoluteSiteUrl } from "@/config/site-url";
import {
  deriveCompetitionPhaseByCabang,
  type CompetitionPhase,
} from "@/lib/competitions/competition-phase";
import {
  getPublicCompetitionDetail,
  listPublicCompetitions,
  type PublicCompetitionDetail,
  type PublicCompetitionItem,
  type PublicListingFilters,
  type RegistrationCTAState,
} from "@/server/competitions/competition-public-service";
import type {
  CompetitionAudience,
  CompetitionLocation,
  CompetitionMode,
  CompetitionTopic,
} from "@/server/db/schema";
import {
  getPublicRepostTeaser,
  type PublicRepostTeaser,
  type RepostCategoryView,
  type RepostTeaserCategoryView,
} from "@/server/reposts/repost-public-read";
import type { RepostStageInput } from "@/server/reposts/repost-stages";

// The answers of /api/open/v1 are a stable contract. Every object here is built field by field, so
// a field added to an internal read does not reach a caller by itself.

export type OpenPriceState = "free" | "stated" | "not_stated";

export type OpenCompetitionPrice = {
  state: OpenPriceState;
  // Null means not stated and never free.
  lowestAmount: number | null;
  currency: "IDR";
  samePriceInEveryCabang: boolean;
};

type OpenCabangPriceFields = {
  state: OpenPriceState;
  amountToday: number | null;
  currency: "IDR";
};

export type OpenRepostCabangPrice = OpenCabangPriceFields & {
  // Null means it is not stated whether the amount is per person or per team.
  basis: "per_person" | "per_team" | null;
  // True when the prices in force today differ. amountToday is then the lowest of them.
  hasOtherPricesToday: boolean;
};

// A dated stage of a repost, each day as YYYY-MM-DD in WIB. A stage of one day has no last day.
export type OpenRepostStage = { title: string; startsOn: string; endsOn: string | null };

export type OpenFeeWave = { amount: number; endsOn: string | null; isCurrent: boolean };

// Lombakita charges once per entry, so on a cabang that takes both, a person who enters alone pays
// the amount once and a team pays it once.
export type OpenHostedFeeBasis = "per_person" | "per_team" | "per_entry";

export type OpenHostedCabangPrice = OpenCabangPriceFields & {
  basis: OpenHostedFeeBasis | null;
  waves: OpenFeeWave[];
};

export type OpenPrize = {
  rankLabel: string | null;
  title: string;
  description: string | null;
  cashAmount: string | null;
  isCertificate: boolean;
};

export type OpenRound = {
  title: string;
  description: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  platformLabel: string | null;
};

export type OpenOrganizer = {
  slug: string;
  about: string | null;
  websiteUrl: string | null;
  socialLinks: { platform: string; url: string }[];
};

type OpenCabangFields = {
  title: string;
  registrationEndAt: Date | null;
  registrationEndHasTime: boolean | null;
  audience: CompetitionAudience[] | null;
  mode: CompetitionMode | null;
  prizeTotalAmount: number | null;
  topics: CompetitionTopic[];
};

export type OpenRepostCabang = OpenCabangFields & {
  price: OpenRepostCabangPrice;
  prizes: OpenPrize[];
};

export type OpenHostedCabang = OpenCabangFields & {
  price: OpenHostedCabangPrice;
  submissionDeadlineAt: Date | null;
  submissionDeadlineHasTime: boolean | null;
  minTeamSize: number | null;
  maxTeamSize: number | null;
  prizeFirstAmount: number | null;
  prizes: OpenPrize[];
  description: string | null;
  minimumParticipantEntries: number | null;
  resultAnnouncementAt: Date | null;
  cancelledAt: Date | null;
};

// What a caller with no account reads of a description: a repost's waits behind sign in.
type OpenDescriptionByChannel =
  | { channel: "hosted"; description: string | null; descriptionNeedsSignIn: false }
  | { channel: "repost"; description: null; descriptionNeedsSignIn: true };

type OpenSharedFields = {
  url: string;
  institutionSlug: string;
  slug: string;
  title: string;
  organizerName: string;
  location: CompetitionLocation | null;
  registrationStartAt: Date | null;
  registrationEndAt: Date | null;
  eventStartAt: Date | null;
  eventEndAt: Date | null;
  phase: CompetitionPhase;
  cancelledAt: Date | null;
};

type OpenSearchFields = OpenSharedFields & {
  // Null where the item of the public list does not carry it, which is a hosted competition.
  registrationEndHasTime: boolean | null;
  cabangCount: number;
  mode: CompetitionMode | null;
  primaryTopic: CompetitionTopic | null;
  price: OpenCompetitionPrice;
};

export type OpenSearchItem = OpenSearchFields & OpenDescriptionByChannel;

export type OpenSearchResult = {
  data: OpenSearchItem[];
  meta: { total: number; page: number; limit: number; totalPages: number };
};

type OpenReadFields = OpenSharedFields & { city: string | null; price: OpenCompetitionPrice };

export type OpenRepostCompetition = OpenReadFields & {
  channel: "repost";
  description: null;
  descriptionNeedsSignIn: true;
  cabang: OpenRepostCabang[];
  stages: OpenRepostStage[];
};

export type OpenHostedCompetition = OpenReadFields & {
  channel: "hosted";
  description: string | null;
  descriptionNeedsSignIn: false;
  cabang: OpenHostedCabang[];
  resultAnnouncementAt: Date | null;
  guidebookUrl: string | null;
  eligibilityNote: string | null;
  registrationState: RegistrationCTAState;
  underReview: boolean;
  registrationPaused: boolean;
  organizer: OpenOrganizer;
  rounds: OpenRound[];
};

export type OpenCompetition = OpenRepostCompetition | OpenHostedCompetition;

const competitionPageUrl = (institutionSlug: string, slug: string): string =>
  absoluteSiteUrl(`/competitions/${institutionSlug}/${slug}`);

const toPriceState = (
  lowestAmount: number | null,
  samePriceInEveryCabang: boolean,
): OpenPriceState => {
  if (lowestAmount === null) return "not_stated";
  if (lowestAmount === 0 && samePriceInEveryCabang) return "free";
  return "stated";
};

const toCompetitionPrice = (
  lowestAmount: number | null,
  everyCabangStatesPrice: boolean,
  statedPricesAllEqual: boolean,
): OpenCompetitionPrice => {
  const samePriceInEveryCabang = everyCabangStatesPrice && statedPricesAllEqual;
  return {
    state: toPriceState(lowestAmount, samePriceInEveryCabang),
    lowestAmount,
    currency: "IDR",
    samePriceInEveryCabang,
  };
};

const toSearchItem = (item: PublicCompetitionItem): OpenSearchItem => {
  const phase = deriveCompetitionPhaseByCabang({
    cancelledAt: item.cancelledAt,
    registrationStartAt: item.registrationStartAt,
    registrationEndAt: item.registrationEndAt,
    eventStartAt: item.eventStartAt,
    eventEndAt: item.eventEndAt,
    resultAnnouncementAt: item.resultAnnouncementAt,
    hasPublishedResult: item.hasPublishedResult,
    cabangDates: item.cabangDates,
  });
  const description: OpenDescriptionByChannel =
    item.channel === "hosted"
      ? { channel: "hosted", description: item.description || null, descriptionNeedsSignIn: false }
      : { channel: "repost", description: null, descriptionNeedsSignIn: true };
  return {
    url: competitionPageUrl(item.institutionSlug, item.slug),
    institutionSlug: item.institutionSlug,
    slug: item.slug,
    title: item.title,
    organizerName: item.institutionName,
    location: item.location,
    registrationStartAt: item.registrationStartAt,
    registrationEndAt: item.registrationEndAt,
    registrationEndHasTime: item.registrationEndHasTime ?? null,
    eventStartAt: item.eventStartAt,
    eventEndAt: item.eventEndAt,
    phase,
    cancelledAt: item.cancelledAt,
    cabangCount: item.categoryCount,
    mode: item.mode,
    primaryTopic: item.primaryTopic,
    price: toCompetitionPrice(
      item.repostLowestPriceToday,
      item.repostEveryCabangStatesPrice,
      item.repostStatedPricesAllEqual,
    ),
    ...description,
  };
};

const toRepostCabangPrice = (cabang: RepostTeaserCategoryView): OpenRepostCabangPrice => ({
  state: cabang.feeState ?? "not_stated",
  basis: cabang.feeBasis,
  amountToday: cabang.todayPrice,
  currency: "IDR",
  hasOtherPricesToday: cabang.hasOtherPricesToday,
});

const toRepostStage = ({ title, startDate, endDate }: RepostStageInput): OpenRepostStage => ({
  title,
  startsOn: startDate,
  endsOn: endDate,
});

const HOSTED_FEE_BASIS_BY_MODE: Record<CompetitionMode, OpenHostedFeeBasis> = {
  team: "per_team",
  individual: "per_person",
  both: "per_entry",
};

const toHostedFeeBasis = (
  state: OpenPriceState,
  mode: CompetitionMode | null,
): OpenHostedFeeBasis | null => {
  if (state !== "stated" || mode === null) return null;
  return HOSTED_FEE_BASIS_BY_MODE[mode];
};

const toHostedCabangPrice = (cabang: RepostCategoryView): OpenHostedCabangPrice => {
  const state = cabang.feeState ?? "not_stated";
  const waves = cabang.feeWaves.map((wave) => ({
    amount: wave.amount,
    endsOn: wave.endsOn,
    isCurrent: wave.isCurrent,
  }));
  return {
    state,
    basis: toHostedFeeBasis(state, cabang.mode),
    amountToday: cabang.todayPrice,
    currency: "IDR",
    waves,
  };
};

const toRepostCabang = (cabang: RepostTeaserCategoryView): OpenRepostCabang => {
  const prizes = cabang.prizes.map((prize) => ({
    rankLabel: prize.rankLabel,
    title: prize.title,
    description: prize.description,
    cashAmount: prize.cashAmount,
    isCertificate: prize.isCertificate,
  }));
  return {
    title: cabang.title,
    registrationEndAt: cabang.registrationEndAt,
    registrationEndHasTime: cabang.registrationEndHasTime,
    audience: cabang.audience,
    mode: cabang.mode,
    price: toRepostCabangPrice(cabang),
    // A repost states its prizes as text rows, never as an amount.
    prizeTotalAmount: null,
    topics: cabang.topics,
    prizes,
  };
};

const toHostedCabang = (cabang: RepostCategoryView): OpenHostedCabang => {
  const prizes = cabang.prizes.map((prize) => ({
    rankLabel: prize.rankLabel,
    title: prize.title,
    description: prize.description,
    cashAmount: prize.cashAmount,
    isCertificate: prize.isCertificate,
  }));
  return {
    title: cabang.title,
    registrationEndAt: cabang.registrationEndAt,
    registrationEndHasTime: cabang.registrationEndHasTime,
    audience: cabang.audience,
    mode: cabang.mode,
    price: toHostedCabangPrice(cabang),
    prizeTotalAmount: cabang.prizeTotalAmount,
    topics: cabang.topics,
    submissionDeadlineAt: cabang.submissionDeadlineAt,
    submissionDeadlineHasTime: cabang.submissionDeadlineHasTime,
    minTeamSize: cabang.minTeamSize,
    maxTeamSize: cabang.maxTeamSize,
    prizeFirstAmount: cabang.prizeFirstAmount,
    prizes,
    description: cabang.description,
    minimumParticipantEntries: cabang.minimumParticipantEntries,
    resultAnnouncementAt: cabang.resultAnnouncementAt,
    cancelledAt: cabang.cancelledAt,
  };
};

const toDetailPrice = (detail: PublicCompetitionDetail): OpenCompetitionPrice => {
  const facts = detail.cabangFeeFacts;
  if (facts === null) return toCompetitionPrice(null, false, false);
  return toCompetitionPrice(
    facts.lowestPriceToday,
    facts.everyCabangStatesPrice,
    facts.statedPricesAllEqual,
  );
};

const toRepostCompetition = (
  detail: PublicCompetitionDetail,
  teaser: PublicRepostTeaser,
): OpenRepostCompetition => ({
  url: competitionPageUrl(detail.organizer.slug, detail.slug),
  institutionSlug: detail.organizer.slug,
  slug: detail.slug,
  channel: "repost",
  title: detail.title,
  organizerName: teaser.organizerLine,
  location: detail.location,
  city: teaser.locationCity,
  registrationStartAt: detail.registrationStartAt,
  registrationEndAt: detail.registrationEndAt,
  eventStartAt: detail.eventStartAt,
  eventEndAt: detail.eventEndAt,
  phase: detail.phase,
  cancelledAt: detail.cancelledAt,
  price: toDetailPrice(detail),
  description: null,
  descriptionNeedsSignIn: true,
  cabang: teaser.categories.map(toRepostCabang),
  stages: teaser.stages.map(toRepostStage),
});

const toHostedCompetition = (detail: PublicCompetitionDetail): OpenHostedCompetition => {
  const rounds = detail.rounds.map((round) => ({
    title: round.title,
    description: round.description,
    startsAt: round.startsAt,
    endsAt: round.endsAt,
    platformLabel: round.platformLabel,
  }));
  const socialLinks = detail.organizer.socialLinks.map((link) => ({
    platform: link.platform,
    url: link.url,
  }));
  return {
    url: competitionPageUrl(detail.organizer.slug, detail.slug),
    institutionSlug: detail.organizer.slug,
    slug: detail.slug,
    channel: "hosted",
    title: detail.title,
    organizerName: detail.organizer.name,
    location: detail.location,
    city: detail.locationCity,
    registrationStartAt: detail.registrationStartAt,
    registrationEndAt: detail.registrationEndAt,
    eventStartAt: detail.eventStartAt,
    eventEndAt: detail.eventEndAt,
    phase: detail.phase,
    cancelledAt: detail.cancelledAt,
    price: toDetailPrice(detail),
    description: detail.description || null,
    descriptionNeedsSignIn: false,
    cabang: detail.cabang.map(toHostedCabang),
    resultAnnouncementAt: detail.resultAnnouncementAt,
    guidebookUrl: detail.guidebookUrl,
    eligibilityNote: detail.eligibilityNote,
    registrationState: detail.ctaState,
    underReview: detail.underReview,
    registrationPaused: detail.registrationPaused,
    organizer: {
      slug: detail.organizer.slug,
      about: detail.organizer.about,
      websiteUrl: detail.organizer.websiteUrl,
      socialLinks,
    },
    rounds,
  };
};

export async function searchOpenCompetitions(
  filters: PublicListingFilters,
): Promise<OpenSearchResult> {
  const result = await listPublicCompetitions({ ...filters, textMatch: "by_word" });
  return {
    data: result.data.map(toSearchItem),
    meta: {
      total: result.meta.total,
      page: result.meta.page,
      limit: result.meta.limit,
      totalPages: result.meta.totalPages,
    },
  };
}

/** Null when no publicly visible competition is at these slugs. */
export async function readOpenCompetition(
  institutionSlug: string,
  slug: string,
): Promise<OpenCompetition | null> {
  const detail = await getPublicCompetitionDetail(institutionSlug, slug);
  if (!detail) return null;
  if (detail.channel === "hosted") return toHostedCompetition(detail);

  // Never getPublicRepostDetail: it holds what waits behind sign in.
  const teaser = await getPublicRepostTeaser(detail.id);
  if (!teaser) return null;
  return toRepostCompetition(detail, teaser);
}
