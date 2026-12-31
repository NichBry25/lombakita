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
import { separatorBefore } from "@/lib/text/indonesian-list";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type {
  PublicRepostDetail,
  PublicRepostTeaser,
  RepostCabangView,
  RepostCategoryView,
  RepostTeaserCategoryView,
} from "@/server/reposts/repost-public-read";
import type { HeroPoster } from "./detail-hero-poster";
import { posterViewPathOf } from "./poster-view-path";
import {
  getCompetitionPhaseDate,
  holdsCabangWithDifferentCloses,
  sideDateOf,
  singleCabangKetentuanRows,
  type FactCell,
} from "./detail-hosted-parts";
import type { LinimasaNode } from "./linimasa-nodes";
import {
  DateOrNotStated,
  DescriptionOrNotStated,
  FeeValue,
  formatCalendarDate,
} from "./repost-category-section";
import { ExternalLink, GuidebookValue, lombaCloseHasTime } from "./repost-page-parts";
import { cityNamesOf, placeNamesOf, sharedCityOf, sharedLocationOf } from "./repost-shared-values";
import type { RepostTeaserCompetition } from "./repost-teaser";
import { repostTimelineNodesOf } from "./repost-timeline";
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
  cabang: readonly Pick<RepostTeaserCategoryView, "location" | "locationCity">[];
  teamSizeValue: ReactNode | null;
};

const locationTextOf = (
  location: RepostTeaserCategoryView["location"],
  language: AppLanguage,
): string =>
  getCompetitionLocationLabel(location, language) ||
  wordsIn(COMPETITION_PAGE_WORDS, language).notStated;

const PLACES_LISTED_AT_MOST = 3;

// A longer list ends on an entry that counts the places it does not name.
const placeListTextOf = (names: string[], language: AppLanguage): string => {
  const { otherPlaces } = wordsIn(COMPETITION_PAGE_WORDS, language);
  const namedBeforeCount = PLACES_LISTED_AT_MOST - 1;
  const listed =
    names.length > PLACES_LISTED_AT_MOST
      ? [...names.slice(0, namedBeforeCount), otherPlaces(names.length - namedBeforeCount)]
      : names;
  return listed
    .map((name, index) => `${separatorBefore(index, listed.length, language)}${name}`)
    .join("");
};

const sharedLocationTextOf = (cabang: FactParts["cabang"], language: AppLanguage): string => {
  const place = sharedLocationOf(cabang);
  if (place.kind === "different") {
    return placeListTextOf(placeNamesOf(cabang, language), language);
  }
  return locationTextOf(place.value, language);
};

const sharedCityTextOf = (cabang: FactParts["cabang"], language: AppLanguage): string => {
  const city = sharedCityOf(cabang);
  if (city.kind === "different") return placeListTextOf(cityNamesOf(cabang), language);
  return city.value || wordsIn(COMPETITION_PAGE_WORDS, language).notStated;
};

const factCellsOf = (
  parts: FactParts,
  language: AppLanguage,
): { main: FactCell[]; more: FactCell[] } => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const place = sharedLocationOf(parts.cabang);
  const main: FactCell[] = [
    { label: words.registrationFee, value: parts.feeCell },
    { label: words.location, value: sharedLocationTextOf(parts.cabang, language) },
  ];
  const more: FactCell[] = [];
  if (parts.teamSizeValue !== null) {
    more.push({ label: words.teamSizeLabel, value: parts.teamSizeValue });
  }
  if (place.kind === "same" && place.value !== "online") {
    const { place: placeLabel } = wordsIn(COMPETITION_REPOST_WORDS, language);
    more.push({ label: placeLabel, value: sharedCityTextOf(parts.cabang, language) });
  }
  return { main, more };
};

const placeholderRow = (label: string, language: AppLanguage): Row => ({
  label,
  value: <SignInPlaceholder language={language} />,
});

// A repost stores its start and a date-only close as a date at a fixed hour, so the hosted parts
// would print an hour the organiser never gave. Only a close with a stated time keeps its hour.
// The close of a lomba with one close is also named as the Linimasa of a repost names it.
const sideDateWithStatedClockTimeOnly = (
  date: SideDate,
  categories: CabangCloses,
  language: AppLanguage,
): SideDate => {
  const { nodes } = wordsIn(COMPETITION_TIMELINE_WORDS, language);
  if (date.label === nodes.registrationStart) return { ...date, hasTime: false };
  if (!closeLabelsIn(language).includes(date.label)) return date;
  const hasTime = date.at === null ? date.hasTime : lombaCloseHasTime(date.at, categories);
  if (date.label !== nodes.registrationClose) return { ...date, hasTime };
  const { registrationCloses } = wordsIn(COMPETITION_PAGE_WORDS, language);
  return { ...date, label: registrationCloses, hasTime };
};

// A date with no clock time is the same day for a reader in every zone.
const inWibWhenDayOnly = (date: SideDate): SideDate =>
  date.hasTime ? date : { ...date, isWibDay: true };

const shareImagePathOf = (competitionId: string, imageId: string): string =>
  `/api/v1/competitions/${competitionId}/share-image/${imageId}`;

const blurredPosterPathOf = (competitionId: string, posterId: string): string =>
  `/api/v1/competitions/${competitionId}/blurred-poster/${posterId}`;

// ------------------------------------------------------------------------------ Signed in

// A cabang lists its price rows under the price when the price alone would lose one of them, a name,
// a last day, or whether it is per person or per team.
const showsFeeWaves = (cabang: RepostCategoryView): boolean => {
  if (cabang.feeState !== "stated") return false;
  if (cabang.feeWaves.length > 1 || cabang.feeBasis) return true;
  return cabang.feeWaves.some((wave) => Boolean(wave.name) || wave.endsOn !== null);
};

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
      <FeeValue category={onlyCabang} kind="repost" showsPaymentNote={false} language={language} />
    ) : null;
  const teamSizeText = onlyCabang
    ? formatTeamSizeText(onlyCabang.minTeamSize, onlyCabang.maxTeamSize, language)
    : "";
  return factCellsOf(
    {
      feeCell: <FeeCell headline={headline} waves={waves} language={language} />,
      cabang: repost.categories,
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
): LinimasaNode[] =>
  repostTimelineNodesOf(
    repost.categories,
    { now, phase: competition.phase },
    language,
    repost.stages,
  );

// The lomba's own opening is the earliest of all its cabang, so it has passed while a later cabang
// is still to open.
const earliestOpeningAhead = (
  categories: readonly Pick<RepostTeaserCategoryView, "registrationStartAt">[],
  now: Date,
): Date | null => {
  const openingsAhead = categories.flatMap(({ registrationStartAt }) =>
    registrationStartAt !== null && registrationStartAt.getTime() > now.getTime()
      ? [registrationStartAt.getTime()]
      : [],
  );
  if (openingsAhead.length === 0) return null;
  return new Date(Math.min(...openingsAhead));
};

export const signedInSideDateOf = (
  competition: Detail,
  repost: PublicRepostDetail,
  now: Date,
  language: AppLanguage,
) => {
  const nextOpening = earliestOpeningAhead(repost.categories, now);
  const registrationStartAt = nextOpening ?? competition.registrationStartAt;
  const withCabang = { ...competition, registrationStartAt, cabang: repost.categories };
  const phaseDate = getCompetitionPhaseDate(competition.phase, withCabang, now);
  const hasSeveralCloses = holdsCabangWithDifferentCloses(repost.categories);
  const sideDate = sideDateOf(withCabang, competition.phase, phaseDate, hasSeveralCloses, language);
  const statedDate = sideDateWithStatedClockTimeOnly(sideDate, repost.categories, language);
  return inWibWhenDayOnly(statedDate);
};

const sourceLineOf = (repost: PublicRepostDetail, language: AppLanguage): string => {
  const { optionLabels } = wordsIn(REPOST_FORM_WORDS, language);
  const platformOption = repostSourcePlatformOptionsOf(optionLabels).find(
    (option) => option.value === repost.sourcePlatform,
  );
  const platformLabel =
    repost.sourcePlatform === "other" ? repost.sourcePlatformOther : platformOption?.label;
  if (!platformLabel || !repost.sourceTakenOn) {
    return wordsIn(COMPETITION_PAGE_WORDS, language).notStated;
  }
  const takenOn = formatCalendarDate(repost.sourceTakenOn, language);
  const words = wordsIn(COMPETITION_REPOST_WORDS, language);
  if (!repost.sourceAccount) return words.sourceLineWithoutAccount(platformLabel, takenOn);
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
  competitionId: string,
  repost: PublicRepostDetail,
  language: AppLanguage,
): Row[] => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const repostWords = wordsIn(COMPETITION_REPOST_WORDS, language);
  const onlyCabang = onlyCabangOf(repost.categories);
  const infoSourceRows: Row[] = repost.showsInfoSource
    ? [{ label: repostWords.infoSource, value: sourceLineOf(repost, language) }]
    : [];
  const rows: Row[] = [];
  if (onlyCabang) {
    rows.push(...singleCabangKetentuanRows(onlyCabang, language), {
      label: words.topic,
      value: topicsTextOf(onlyCabang.topics, language),
    });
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
    ...infoSourceRows,
    {
      label: repostWords.competitionDocuments,
      value: (
        <GuidebookValue
          competitionId={competitionId}
          guidebooks={repost.guidebooks}
          language={language}
        />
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
      cabang: teaser.categories,
      teamSizeValue,
    },
    language,
  );
};

export const signedOutLinimasaNodesOf = (
  competition: RepostTeaserCompetition,
  teaser: PublicRepostTeaser,
  now: Date,
  language: AppLanguage,
): LinimasaNode[] => {
  // Built key by key, so a submission deadline or a result date the read carries is never handed on.
  const openingDates = teaser.categories.map((category) => ({
    registrationStartAt: category.registrationStartAt,
    registrationEndAt: category.registrationEndAt,
    registrationEndHasTime: category.registrationEndHasTime,
    eventStartAt: category.eventStartAt,
    eventEndAt: category.eventEndAt,
  }));
  return repostTimelineNodesOf(
    openingDates,
    { now, phase: competition.phase },
    language,
    teaser.stages,
  );
};

export const signedOutSideDateOf = (
  competition: RepostTeaserCompetition,
  teaser: PublicRepostTeaser,
  now: Date,
  language: AppLanguage,
) => {
  const nextOpening = earliestOpeningAhead(teaser.categories, now);
  // The last known day can be a result date or a submission deadline, which wait behind sign in, so
  // a finished repost shows its close here.
  const datedPhase = competition.phase === "finished" ? "registration_closed" : competition.phase;
  const datesOnly = {
    registrationStartAt: nextOpening ?? competition.registrationStartAt,
    registrationEndAt: competition.registrationEndAt,
    eventStartAt: competition.eventStartAt,
    eventEndAt: competition.eventEndAt,
    resultAnnouncementAt: null,
    cancelledAt: null,
    cabang: [],
  };
  const phaseDate = getCompetitionPhaseDate(datedPhase, datesOnly, now);
  const sideDate = sideDateOf(datesOnly, datedPhase, phaseDate, false, language);
  const statedDate = sideDateWithStatedClockTimeOnly(sideDate, teaser.categories, language);
  return inWibWhenDayOnly(statedDate);
};

export const signedOutKetentuanRowsOf = (
  teaser: PublicRepostTeaser,
  language: AppLanguage,
): Row[] => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const repostWords = wordsIn(COMPETITION_REPOST_WORDS, language);
  const onlyCabang = onlyCabangOf(teaser.categories);
  const infoSourceRows = teaser.showsInfoSource
    ? [placeholderRow(repostWords.infoSource, language)]
    : [];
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
    ...infoSourceRows,
    placeholderRow(repostWords.competitionDocuments, language),
    placeholderRow(words.contact, language),
  );
  return rows;
};

// The line a listing card writes for a cabang whose prices in force today differ.
const severalPricesTextOf = (lowestAmount: number, language: AppLanguage): string =>
  competitionCardFeeText(
    {
      kind: "cabang",
      lowestPriceToday: lowestAmount,
      everyCabangStatesPrice: true,
      statedPricesAllEqual: false,
    },
    language,
  );

const todayFeeText = (category: RepostTeaserCategoryView, language: AppLanguage): string => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  if (category.feeState === "free") return words.free;
  if (category.feeState !== "stated" || category.todayPrice === null) return words.notStated;
  if (category.todayPrice === 0 && !category.hasOtherPricesToday) return words.free;
  const priceText = category.hasOtherPricesToday
    ? severalPricesTextOf(category.todayPrice, language)
    : formatRupiah(category.todayPrice, "IDR", language);
  return category.feeBasis ? `${priceText} ${words.feeBasis[category.feeBasis]}` : priceText;
};

// Every price row of a cabang, under the lowest one when the rows in force today differ.
function SignedInFeeValue({
  cabang,
  language,
}: {
  cabang: RepostCabangView;
  language: AppLanguage;
}) {
  const rows = <FeeValue category={cabang} kind="repost" language={language} />;
  if (!cabang.hasOtherPricesToday) return rows;
  return (
    <div className="stack-xs">
      <p>{todayFeeText(cabang, language)}</p>
      {rows}
    </div>
  );
}

// --------------------------------------------------------------------------------- Cabang tabs

// One date for an event of one WIB day or with one date stated, else its first and last day.
function EventDates({
  startAt,
  endAt,
  language,
}: {
  startAt: Date | null;
  endAt: Date | null;
  language: AppLanguage;
}) {
  const firstDay = startAt ?? endAt;
  const lastDay = endAt ?? startAt;
  const isOneDay =
    firstDay === null ||
    lastDay === null ||
    formatWibDateStamp(firstDay) === formatWibDateStamp(lastDay);
  if (isOneDay) return <DateOrNotStated at={firstDay} hasTime={false} language={language} />;
  return (
    <>
      <DateOrNotStated at={firstDay} hasTime={false} language={language} />
      {wordsIn(COMPETITION_PAGE_WORDS, language).dateRangeJoin}
      <DateOrNotStated at={lastDay} hasTime={false} language={language} />
    </>
  );
}

// What differs by who reads a cabang tab: the places that wait behind sign in and how the fee is
// written.
type ViewerValues = {
  submissionDeadline: ReactNode;
  results: ReactNode;
  teamSize: ReactNode;
  fee: ReactNode;
  description: ReactNode;
};

const cabangTabRowsOf = (
  cabang: RepostTeaserCategoryView,
  closeBadge: ReactNode,
  values: ViewerValues,
  language: AppLanguage,
): Row[] => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const { nodes } = wordsIn(COMPETITION_TIMELINE_WORDS, language);
  const { place: placeLabel } = wordsIn(COMPETITION_REPOST_WORDS, language);
  const audienceText = formatAudienceLabels(cabang.audience, language);
  const eventDateRows: Row[] =
    cabang.eventStartAt || cabang.eventEndAt
      ? [
          {
            label: words.eventDates,
            value: (
              <EventDates
                startAt={cabang.eventStartAt}
                endAt={cabang.eventEndAt}
                language={language}
              />
            ),
          },
        ]
      : [];
  const rows: Row[] = [
    {
      label: nodes.registrationStart,
      value: (
        <DateOrNotStated at={cabang.registrationStartAt} hasTime={false} language={language} />
      ),
    },
    {
      label: words.registrationCloses,
      value: (
        <>
          <DateOrNotStated
            at={cabang.registrationEndAt}
            hasTime={cabang.registrationEndHasTime}
            language={language}
          />
          {closeBadge}
        </>
      ),
    },
    { label: words.submissionDeadline, value: values.submissionDeadline },
    ...eventDateRows,
    { label: words.resultsAnnouncement, value: values.results },
    { label: words.location, value: locationTextOf(cabang.location, language) },
  ];
  if (cabang.location !== "online") {
    rows.push({ label: placeLabel, value: cabang.locationCity || words.notStated });
  }
  rows.push(
    { label: words.participants, value: audienceText || words.notStated },
    {
      label: words.type,
      value: cabang.mode ? getCompetitionModeLabel(cabang.mode, language) : words.notStated,
    },
  );
  if (isTeamMode(cabang)) rows.push({ label: words.teamSizeLabel, value: values.teamSize });
  rows.push(
    { label: words.fee, value: values.fee },
    { label: words.topic, value: topicsTextOf(cabang.topics, language) },
    { label: words.description, value: values.description },
  );
  return rows;
};

/** The rows of one cabang tab for a signed-in viewer. */
export const signedInCabangTabRowsOf = (
  cabang: RepostCabangView,
  closeBadge: ReactNode,
  language: AppLanguage,
): Row[] => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const teamSizeText = formatTeamSizeText(cabang.minTeamSize, cabang.maxTeamSize, language);
  const values: ViewerValues = {
    submissionDeadline: (
      <DateOrNotStated
        at={cabang.submissionDeadlineAt}
        hasTime={cabang.submissionDeadlineHasTime}
        language={language}
      />
    ),
    results: (
      <DateOrNotStated at={cabang.resultAnnouncementAt} hasTime={false} language={language} />
    ),
    teamSize: teamSizeText || words.notStated,
    fee: <SignedInFeeValue cabang={cabang} language={language} />,
    description: <DescriptionOrNotStated description={cabang.description} language={language} />,
  };
  return cabangTabRowsOf(cabang, closeBadge, values, language);
};

/** The rows of one cabang tab for a visitor who is not signed in, with the hidden places blurred. */
export const signedOutCabangTabRowsOf = (
  category: RepostTeaserCategoryView,
  closeBadge: ReactNode,
  language: AppLanguage,
): Row[] => {
  const placeholder = <SignInPlaceholder language={language} />;
  const values: ViewerValues = {
    submissionDeadline: placeholder,
    results: placeholder,
    teamSize: placeholder,
    fee: todayFeeText(category, language),
    description: placeholder,
  };
  return cabangTabRowsOf(category, closeBadge, values, language);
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
