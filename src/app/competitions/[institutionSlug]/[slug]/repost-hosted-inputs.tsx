import type { ReactNode } from "react";
import { repostSourcePlatformOptionsOf } from "@/components/reposts/repost-form-options";
import { competitionCardFeeText } from "@/components/competitions/competition-card-fee";
import { formatAudienceLabels } from "@/lib/competitions/audiences";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_CARD_WORDS } from "@/lib/language/words/competition-card-words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { COMPETITION_REPOST_WORDS } from "@/lib/language/words/competition-repost-words";
import { COMPETITION_TIMELINE_WORDS } from "@/lib/language/words/competition-timeline-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { isPhysicalLocation } from "@/server/competitions/edit-classification";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type {
  PublicRepostDetail,
  PublicRepostTeaser,
  RepostCategoryView,
  RepostTeaserCategoryView,
} from "@/server/reposts/repost-public-read";
import { END_OF_DAY_WIB, wibInstant } from "@/server/reposts/repost-wib";
import type { HeroPoster } from "./detail-hero-poster";
import { posterViewPathOf } from "./poster-view-path";
import {
  detailLinimasaNodes,
  getCompetitionPhaseDate,
  holdsCabangWithDifferentCloses,
  sideDateOf,
  singleCabangKetentuanRows,
  type FactCell,
} from "./detail-hosted-parts";
import { fixedDateLinimasaNodes, type LinimasaNode } from "./linimasa-nodes";
import {
  DateOrNotStated,
  FeeValue,
  formatCalendarDate,
  moneyOrNotStated,
} from "./repost-category-section";
import { ExternalLink, lombaCloseHasTime } from "./repost-page-parts";
import type { RepostTeaserCompetition } from "./repost-teaser";
import { SignInPlaceholder } from "./sign-in-placeholder";
import { formatTeamSizeText } from "./team-size-utils";

type Row = { label: string; value: ReactNode };
type Detail = PublicCompetitionDetail;
type PosterSet = { posters: HeroPoster[]; tintSourcePath: string | null };
type SideDate = ReturnType<typeof sideDateOf>;
type CabangCloses = readonly Pick<
  RepostTeaserCategoryView,
  "registrationEndAt" | "registrationEndHasTime"
>[];

const closeLabelsIn = (language: AppLanguage): string[] => {
  const words = wordsIn(COMPETITION_TIMELINE_WORDS, language);
  return [words.nodes.registrationClose, words.nearestCabangClose];
};

const headlinesWithoutPaymentIn = (language: AppLanguage): string[] => {
  const cardWords = wordsIn(COMPETITION_CARD_WORDS, language);
  const { notStated } = wordsIn(COMPETITION_PAGE_WORDS, language);
  return [cardWords.free, notStated, cardWords.feeNotStated];
};

const onlyCabangOf = <Category,>(categories: readonly Category[]): Category | null =>
  categories.length === 1 ? (categories[0] ?? null) : null;

const isTeamMode = (category: { mode: RepostTeaserCategoryView["mode"] }): boolean =>
  category.mode === "team" || category.mode === "both";

/** The topics of a cabang as one line of labels, or Tidak disebut when it names none. */
const topicsTextOf = (topics: RepostTeaserCategoryView["topics"], language: AppLanguage): string =>
  topics.map((topic) => getCompetitionTopicLabel(topic, language)).join(", ") ||
  wordsIn(COMPETITION_PAGE_WORDS, language).notStated;

const AWARDING_NODE_KEY = "awarding";

// The awards date is stored at the start of its WIB day, the event end and the close at its last
// minute. So the awards point is ordered by the last minute of its WIB day, and the stable sort
// keeps it after a point of that same minute, because it is appended last.
const orderInstantOf = (node: LinimasaNode, at: string): number => {
  if (node.key !== AWARDING_NODE_KEY) return Date.parse(at);
  const day = formatWibDateStamp(new Date(at));
  return wibInstant(day, END_OF_DAY_WIB).getTime();
};

// The order of the shared Linimasa, with a point that has no date last.
const byNodeDate = (first: LinimasaNode, second: LinimasaNode): number => {
  if (first.at === null || second.at === null) return first.at === null ? 1 : -1;
  return orderInstantOf(first, first.at) - orderInstantOf(second, second.at);
};

const awardingNodesOf = (awardingAt: Date | null, language: AppLanguage): LinimasaNode[] => {
  if (awardingAt === null) return [];
  return [
    {
      key: AWARDING_NODE_KEY,
      label: wordsIn(COMPETITION_TIMELINE_WORDS, language).nodes.awarding,
      at: awardingAt.toISOString(),
      endsAt: null,
      hasTime: false,
      badge: null,
      note: null,
      isKeyDate: false,
      isLate: false,
    },
  ];
};

// ------------------------------------------------------------------------------------ Shared

const sharedModeOf = (categories: readonly Pick<RepostTeaserCategoryView, "mode">[]) => {
  const modes = new Set(categories.flatMap((category) => (category.mode ? [category.mode] : [])));
  if (modes.size !== 1) return null;
  return Array.from(modes)[0] ?? null;
};

/** The topic that colours the band: the first topic of the first cabang that has one. */
export const bandTopicOf = (
  categories: readonly Pick<RepostTeaserCategoryView, "topics">[],
): RepostTeaserCategoryView["topics"][number] | undefined =>
  categories.flatMap((category) => category.topics)[0];

/** The band tags of a repost: Repost, each topic of its cabang once, and the mode they all share. */
export const bandTagsOf = (
  categories: readonly Pick<RepostTeaserCategoryView, "topics" | "mode">[],
  language: AppLanguage,
): string[] => {
  const topics = Array.from(new Set(categories.flatMap((category) => category.topics)));
  const topicTags = topics.map((topic) => getCompetitionTopicLabel(topic, language));
  const sharedMode = sharedModeOf(categories);
  const modeTags = sharedMode ? [getCompetitionModeLabel(sharedMode, language)] : [];
  const { repostTag } = wordsIn(COMPETITION_REPOST_WORDS, language);
  return [repostTag, ...topicTags, ...modeTags];
};

/** The organiser logo for the band, none for the house workspace, which names no organiser. */
export const bandLogoUrlOf = (
  organizer: Pick<Detail["organizer"], "isHouseWorkspace" | "logoUrl">,
) => (organizer.isHouseWorkspace ? null : organizer.logoUrl);

const prizeTotalOf = (
  categories: readonly Pick<RepostTeaserCategoryView, "prizeTotalAmount">[],
): number | null => {
  const stated = categories.flatMap((category) =>
    category.prizeTotalAmount === null ? [] : [category.prizeTotalAmount],
  );
  if (stated.length === 0) return null;
  return stated.reduce((sum, amount) => sum + amount, 0);
};

const feeHeadlineOf = (
  facts: Detail["cabangFeeFacts"],
  onlyCabang: Pick<RepostTeaserCategoryView, "feeBasis"> | null,
  language: AppLanguage,
): string => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  if (facts === null) return words.notStated;
  const headline = competitionCardFeeText({ kind: "cabang", ...facts }, language);
  if (!onlyCabang?.feeBasis) return headline;
  return `${headline} ${words.feeBasis[onlyCabang.feeBasis]}`;
};

function FeeCell({
  headline,
  waves,
  language,
}: {
  headline: string;
  waves: ReactNode;
  language: AppLanguage;
}) {
  const isFree = headline === wordsIn(COMPETITION_CARD_WORDS, language).free;
  const className = isFree ? "detail-fee-free" : "detail-fee-amount";
  const isPaid = !headlinesWithoutPaymentIn(language).includes(headline);
  const { paymentOutside } = wordsIn(COMPETITION_REPOST_WORDS, language);
  return (
    <div className="stack-xs">
      <p className={className}>{headline}</p>
      {waves}
      {isPaid ? <p className="detail-rail-note">{paymentOutside}</p> : null}
    </div>
  );
}

type FactParts = {
  feeCell: ReactNode;
  prizeTotal: number | null;
  location: Detail["location"];
  locationCity: string | null;
  teamSizeValue: ReactNode | null;
};

const factCellsOf = (
  parts: FactParts,
  language: AppLanguage,
): { main: FactCell[]; more: FactCell[] } => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const locationLabel = getCompetitionLocationLabel(parts.location, language);
  const main: FactCell[] = [
    { label: words.registrationFee, value: parts.feeCell },
    { label: words.totalPrizes, value: moneyOrNotStated(parts.prizeTotal, language) },
    { label: words.location, value: locationLabel || words.notStated },
  ];
  const more: FactCell[] = [];
  if (parts.teamSizeValue !== null) {
    more.push({ label: words.teamSizeLabel, value: parts.teamSizeValue });
  }
  if (isPhysicalLocation(parts.location)) {
    more.push({ label: words.city, value: parts.locationCity || words.notStated });
  }
  return { main, more };
};

const placeholderRow = (label: string, language: AppLanguage): Row => ({
  label,
  value: <SignInPlaceholder language={language} />,
});

// A repost stores its start and a date-only close as a date at a fixed hour, so the hosted parts
// would print an hour the organiser never gave. Only a close with a stated time keeps its hour.
const nodesWithStatedClockTimesOnly = (
  nodes: LinimasaNode[],
  categories: CabangCloses,
): LinimasaNode[] =>
  nodes.map((node) => {
    if (node.key === "registration-start") return { ...node, hasTime: false };
    if (node.key !== "registration-close" || node.at === null) return node;
    return { ...node, hasTime: lombaCloseHasTime(new Date(node.at), categories) };
  });

const sideDateWithStatedClockTimeOnly = (
  date: SideDate,
  categories: CabangCloses,
  language: AppLanguage,
): SideDate => {
  const { nodes } = wordsIn(COMPETITION_TIMELINE_WORDS, language);
  if (date.label === nodes.registrationStart) return { ...date, hasTime: false };
  const isClose = closeLabelsIn(language).includes(date.label);
  if (!isClose || date.at === null) return date;
  return { ...date, hasTime: lombaCloseHasTime(date.at, categories) };
};

const shareImagePathOf = (competitionId: string, imageId: string): string =>
  `/api/v1/competitions/${competitionId}/share-image/${imageId}`;

const blurredPosterPathOf = (competitionId: string, posterId: string): string =>
  `/api/v1/competitions/${competitionId}/blurred-poster/${posterId}`;

// ------------------------------------------------------------------------------ Signed in

// A cabang with several price waves, or a price per person or per team, lists its waves under the
// price so none of them is lost.
const showsFeeWaves = (cabang: RepostCategoryView): boolean =>
  cabang.feeState === "stated" && (cabang.feeWaves.length > 1 || Boolean(cabang.feeBasis));

export const signedInFactCellsOf = (
  competition: Detail,
  repost: PublicRepostDetail,
  language: AppLanguage,
) => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const onlyCabang = onlyCabangOf(repost.categories);
  const headline = feeHeadlineOf(competition.cabangFeeFacts, onlyCabang, language);
  const waves =
    onlyCabang && showsFeeWaves(onlyCabang) ? (
      <FeeValue category={onlyCabang} kind="hosted" language={language} />
    ) : null;
  const teamSizeText = onlyCabang
    ? formatTeamSizeText(onlyCabang.minTeamSize, onlyCabang.maxTeamSize, language)
    : "";
  return factCellsOf(
    {
      feeCell: <FeeCell headline={headline} waves={waves} language={language} />,
      prizeTotal: prizeTotalOf(repost.categories),
      location: competition.location,
      locationCity: repost.locationCity,
      teamSizeValue: onlyCabang && isTeamMode(onlyCabang) ? teamSizeText || words.notStated : null,
    },
    language,
  );
};

export const signedInLinimasaNodesOf = (
  competition: Detail,
  repost: PublicRepostDetail,
  now: Date,
  language: AppLanguage,
): LinimasaNode[] => {
  const nodes = detailLinimasaNodes({ ...competition, cabang: repost.categories }, now, language);
  const awardingNodes = awardingNodesOf(repost.awardingAt, language);
  const withAwarding = [...nodes, ...awardingNodes].sort(byNodeDate);
  return nodesWithStatedClockTimesOnly(withAwarding, repost.categories);
};

export const signedInSideDateOf = (
  competition: Detail,
  repost: PublicRepostDetail,
  now: Date,
  language: AppLanguage,
) => {
  const withCabang = { ...competition, cabang: repost.categories };
  const phaseDate = getCompetitionPhaseDate(competition.phase, withCabang, now);
  const hasSeveralCloses = holdsCabangWithDifferentCloses(repost.categories);
  const sideDate = sideDateOf(withCabang, competition.phase, phaseDate, hasSeveralCloses, language);
  return sideDateWithStatedClockTimeOnly(sideDate, repost.categories, language);
};

const sourceLineOf = (repost: PublicRepostDetail, language: AppLanguage): string => {
  const { optionLabels } = wordsIn(REPOST_FORM_WORDS, language);
  const platformOption = repostSourcePlatformOptionsOf(optionLabels).find(
    (option) => option.value === repost.sourcePlatform,
  );
  const platformLabel =
    repost.sourcePlatform === "other" ? repost.sourcePlatformOther : platformOption?.label;
  if (!platformLabel || !repost.sourceAccount || !repost.sourceTakenOn) {
    return wordsIn(COMPETITION_PAGE_WORDS, language).notStated;
  }
  const takenOn = formatCalendarDate(repost.sourceTakenOn, language);
  const words = wordsIn(COMPETITION_REPOST_WORDS, language);
  return words.sourceLine(platformLabel, repost.sourceAccount, takenOn);
};

function ContactsValue({
  contacts,
  language,
}: {
  contacts: PublicRepostDetail["contacts"];
  language: AppLanguage;
}) {
  if (contacts.length === 0) return <>{wordsIn(COMPETITION_PAGE_WORDS, language).notStated}</>;
  return (
    <ul className="stack-xs">
      {contacts.map((contact, index) => (
        <li key={index}>
          <strong>{contact.name}</strong>
          {contact.roleLabel ? ` · ${contact.roleLabel}` : null}
          {contact.phone ? ` · ${contact.phone}` : null}
        </li>
      ))}
    </ul>
  );
}

export const signedInKetentuanRowsOf = (
  repost: PublicRepostDetail,
  language: AppLanguage,
): Row[] => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const repostWords = wordsIn(COMPETITION_REPOST_WORDS, language);
  const onlyCabang = onlyCabangOf(repost.categories);
  const rows: Row[] = [];
  if (onlyCabang) {
    rows.push(...singleCabangKetentuanRows(onlyCabang, language), {
      label: words.topic,
      value: topicsTextOf(onlyCabang.topics, language),
    });
    if (onlyCabang.description) {
      rows.push({ label: repostWords.competitionDetails, value: onlyCabang.description });
    }
  }
  rows.push(
    {
      label: repostWords.organizerWebsite,
      value: (
        <ExternalLink href={repost.organizerWebsiteUrl} language={language}>
          {repostWords.openOrganizerWebsite}
        </ExternalLink>
      ),
    },
    { label: repostWords.infoSource, value: sourceLineOf(repost, language) },
    {
      label: repostWords.originalPostLink,
      value: (
        <ExternalLink href={repost.originalPostUrl} language={language}>
          {repostWords.openOriginalPost}
        </ExternalLink>
      ),
    },
    {
      label: words.guidebook,
      value: (
        <ExternalLink href={repost.guidebookUrl} language={language}>
          {words.openGuidebook}
        </ExternalLink>
      ),
    },
    {
      label: words.contact,
      value: <ContactsValue contacts={repost.contacts} language={language} />,
    },
  );
  return rows;
};

export const signedInHeroPostersOf = (
  competition: Detail,
  repost: PublicRepostDetail,
): PosterSet => {
  const posters = repost.images.flatMap((image) => {
    if (!image.previewUrl) return [];
    const viewPath = posterViewPathOf(competition.id, image.id);
    return [{ id: image.id, url: image.previewUrl, number: image.position + 1, viewPath }];
  });
  const [first] = posters;
  const tintSourcePath = first ? shareImagePathOf(competition.id, first.id) : null;
  return { posters, tintSourcePath };
};

// ----------------------------------------------------------------------------- Signed out

export const signedOutFactCellsOf = (
  competition: RepostTeaserCompetition,
  teaser: PublicRepostTeaser,
  language: AppLanguage,
) => {
  const onlyCabang = onlyCabangOf(teaser.categories);
  const headline = feeHeadlineOf(competition.cabangFeeFacts, onlyCabang, language);
  const waves =
    onlyCabang?.feeState === "stated" ? <SignInPlaceholder language={language} /> : null;
  const teamSizeValue =
    onlyCabang && isTeamMode(onlyCabang) ? <SignInPlaceholder language={language} /> : null;
  return factCellsOf(
    {
      feeCell: <FeeCell headline={headline} waves={waves} language={language} />,
      prizeTotal: prizeTotalOf(teaser.categories),
      location: competition.location,
      locationCity: teaser.locationCity,
      teamSizeValue,
    },
    language,
  );
};

const isoOf = (date: Date | null): string | null => (date ? date.toISOString() : null);

export const signedOutLinimasaNodesOf = (
  competition: RepostTeaserCompetition,
  teaser: PublicRepostTeaser,
  now: Date,
  language: AppLanguage,
): LinimasaNode[] => {
  const nodes = fixedDateLinimasaNodes(
    {
      registrationStartAt: isoOf(competition.registrationStartAt),
      registrationEndAt: isoOf(competition.registrationEndAt),
      eventStartAt: isoOf(competition.eventStartAt),
      eventEndAt: isoOf(competition.eventEndAt),
      resultAnnouncementAt: null,
    },
    now.toISOString(),
    language,
  );
  return nodesWithStatedClockTimesOnly(nodes, teaser.categories);
};

export const signedOutSideDateOf = (
  competition: RepostTeaserCompetition,
  teaser: PublicRepostTeaser,
  now: Date,
  language: AppLanguage,
) => {
  const datesOnly = {
    registrationStartAt: competition.registrationStartAt,
    registrationEndAt: competition.registrationEndAt,
    eventStartAt: competition.eventStartAt,
    eventEndAt: competition.eventEndAt,
    resultAnnouncementAt: null,
    cancelledAt: null,
    cabang: [],
  };
  const phaseDate = getCompetitionPhaseDate(competition.phase, datesOnly, now);
  const sideDate = sideDateOf(datesOnly, competition.phase, phaseDate, false, language);
  return sideDateWithStatedClockTimeOnly(sideDate, teaser.categories, language);
};

export const signedOutKetentuanRowsOf = (
  teaser: PublicRepostTeaser,
  language: AppLanguage,
): Row[] => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const repostWords = wordsIn(COMPETITION_REPOST_WORDS, language);
  const onlyCabang = onlyCabangOf(teaser.categories);
  const rows: Row[] = [];
  if (onlyCabang) {
    const audienceText = formatAudienceLabels(onlyCabang.audience, language);
    rows.push(
      { label: words.participants, value: audienceText || words.notStated },
      { label: words.topic, value: topicsTextOf(onlyCabang.topics, language) },
      placeholderRow(words.submissionDeadline, language),
    );
  }
  rows.push(
    placeholderRow(repostWords.organizerWebsite, language),
    placeholderRow(repostWords.infoSource, language),
    placeholderRow(repostWords.originalPostLink, language),
    placeholderRow(words.guidebook, language),
    placeholderRow(words.contact, language),
  );
  return rows;
};

const todayFeeText = (category: RepostTeaserCategoryView, language: AppLanguage): string => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  if (category.feeState === "free") return words.free;
  if (category.feeState !== "stated" || category.todayPrice === null) return words.notStated;
  const priceText = formatRupiah(category.todayPrice, "IDR", language);
  return category.feeBasis ? `${priceText} ${words.feeBasis[category.feeBasis]}` : priceText;
};

/** The rows of one cabang tab for a visitor who is not signed in, as the repost rows with places blurred. */
export const signedOutCabangTabRowsOf = (
  category: RepostTeaserCategoryView,
  closeBadge: ReactNode,
  language: AppLanguage,
): Row[] => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const audienceText = formatAudienceLabels(category.audience, language);
  const rows: Row[] = [
    {
      label: words.registrationCloses,
      value: (
        <>
          <DateOrNotStated
            at={category.registrationEndAt}
            hasTime={category.registrationEndHasTime}
            language={language}
          />
          {closeBadge}
        </>
      ),
    },
    placeholderRow(words.submissionDeadline, language),
    { label: words.participants, value: audienceText || words.notStated },
    {
      label: words.type,
      value: category.mode ? getCompetitionModeLabel(category.mode, language) : words.notStated,
    },
  ];
  if (isTeamMode(category)) rows.push(placeholderRow(words.teamSizeLabel, language));
  rows.push(
    { label: words.fee, value: todayFeeText(category, language) },
    { label: words.totalPrizes, value: moneyOrNotStated(category.prizeTotalAmount, language) },
    placeholderRow(words.firstPrize, language),
    { label: words.topic, value: topicsTextOf(category.topics, language) },
    placeholderRow(words.description, language),
  );
  return rows;
};

export const signedOutHeroPostersOf = (
  competition: RepostTeaserCompetition,
  teaser: PublicRepostTeaser,
): PosterSet => {
  if (teaser.firstPosterId === null) return { posters: [], tintSourcePath: null };
  const url = blurredPosterPathOf(competition.id, teaser.firstPosterId);
  const posters = [{ id: teaser.firstPosterId, url, number: 1, viewPath: null }];
  return { posters, tintSourcePath: url };
};
