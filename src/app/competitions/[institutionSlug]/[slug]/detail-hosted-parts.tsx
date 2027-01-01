import type { ReactNode } from "react";
import { DetailList, Tabs } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { daysFromToday } from "@/app/candidate-dashboard/dashboard-dates";
import { formatAudienceLabels } from "@/lib/competitions/audiences";
import { getCompetitionCancellationReasonLabel } from "@/lib/competitions/competition-participation";
import { formatWib, formatWibDateStamp } from "@/lib/dates/date-format";
import {
  getCompetitionPhaseLabel,
  resolveResultAnnouncement,
  type CompetitionPhase,
} from "@/lib/competitions/competition-phase";
import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { COMPETITION_TIMELINE_WORDS } from "@/lib/language/words/competition-timeline-words";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { PublicWinnerLine } from "@/server/competitions/public-winners-read";
import type { PublicPrizeView, RepostCategoryView } from "@/server/reposts/repost-public-read";
import type { RepostStageInput } from "@/server/reposts/repost-stages";
import { DetailPrizeCards } from "./detail-prize-cards";
import type { LinimasaNode } from "./linimasa-nodes";
import { withStageNodes } from "./repost-timeline";
import {
  buildCategoryRows,
  cabangCloseBadgeOf,
  CancelledBadge,
  WinnerList,
  type CategoryKind,
} from "./repost-category-section";

type Detail = PublicCompetitionDetail;

// --------------------------------------------------------------------------------- Linimasa

type DatedNode = Omit<LinimasaNode, "at" | "endsAt"> & { at: Date | null; endsAt: Date | null };

const node = (
  key: string,
  label: string,
  at: Date | null,
  extra: Partial<Omit<DatedNode, "key" | "label" | "at">> = {},
): DatedNode => ({
  key,
  label,
  at,
  endsAt: null,
  hasTime: false,
  badge: null,
  note: null,
  isKeyDate: false,
  isLate: false,
  ...extra,
});

const roundNodesOf = (competition: Detail): DatedNode[] =>
  competition.rounds.map((round, index) =>
    node(`round-${index}`, round.title, round.startsAt ?? round.endsAt, {
      endsAt: round.startsAt ? round.endsAt : null,
      badge: round.platformLabel,
      note: round.description,
    }),
  );

const eventNodesOf = (competition: Detail, language: AppLanguage): DatedNode[] => {
  const labels = wordsIn(COMPETITION_TIMELINE_WORDS, language).nodes;
  return [
    node("event-start", labels.eventStart, competition.eventStartAt),
    node("event-end", labels.eventEnd, competition.eventEndAt),
  ];
};

// A hosted competition shows its rounds in place of the event dates. The rounds of a repost are its
// stages, which join the other dates afterwards (repostStagesOf).
const roundAndEventNodesOf = (competition: Detail, language: AppLanguage): DatedNode[] => {
  if (competition.channel !== "hosted") return eventNodesOf(competition, language);
  const roundNodes = roundNodesOf(competition);
  return roundNodes.length > 0 ? roundNodes : eventNodesOf(competition, language);
};

// The stages of a claimed repost in the order its public page reads them. A repost writes every
// round with a first day.
const repostStagesOf = (competition: Detail): RepostStageInput[] => {
  const stages = competition.rounds.map(({ title, startsAt, endsAt }) => ({
    title,
    startDate: formatWibDateStamp(startsAt!),
    endDate: endsAt ? formatWibDateStamp(endsAt) : null,
  }));
  return stages.sort((first, second) => first.startDate.localeCompare(second.startDate));
};

const closeNodeOf = (
  competition: Detail,
  onlyCabang: RepostCategoryView | null,
  nearestClose: Date | null,
  now: Date,
  language: AppLanguage,
): DatedNode => {
  const at = onlyCabang?.registrationEndAt ?? nearestClose ?? competition.registrationEndAt;
  const words = wordsIn(COMPETITION_TIMELINE_WORDS, language);
  const label = nearestClose !== null ? words.nearestCabangClose : words.nodes.registrationClose;
  const hasTime = onlyCabang ? onlyCabang.registrationEndHasTime === true : true;
  const isAhead = at !== null && at.getTime() > now.getTime();
  return node("registration-close", label, at, {
    hasTime,
    isKeyDate: isAhead && competition.cancelledAt === null,
  });
};

// Dated nodes in date order, then the rounds without a date in the organiser's order.
const byDate = (first: DatedNode, second: DatedNode): number => {
  if (first.at === null || second.at === null) return first.at === null ? 1 : -1;
  return first.at.getTime() - second.at.getTime();
};

/**
 * Every date of a hosted competition for the Linimasa. A competition with one cabang shows that
 * cabang's close, submission deadline and announcement. `nearestClose` is set only when several
 * cabang close on different days, and is the soonest close still ahead.
 */
export function linimasaNodesOf(
  competition: Detail,
  nearestClose: Date | null,
  now: Date,
  language: AppLanguage = DEFAULT_APP_LANGUAGE,
): LinimasaNode[] {
  const words = wordsIn(COMPETITION_TIMELINE_WORDS, language);
  const onlyCabang = competition.cabang.length === 1 ? (competition.cabang[0] ?? null) : null;
  const nodes: DatedNode[] = [
    node("registration-start", words.nodes.registrationStart, competition.registrationStartAt, {
      hasTime: true,
    }),
    closeNodeOf(competition, onlyCabang, nearestClose, now, language),
    ...roundAndEventNodesOf(competition, language),
    node("submission", words.submissionDeadline, onlyCabang?.submissionDeadlineAt ?? null, {
      hasTime: onlyCabang?.submissionDeadlineHasTime === true,
    }),
    node(
      "results",
      words.nodes.results,
      onlyCabang?.resultAnnouncementAt ?? competition.resultAnnouncementAt,
      { isLate: competition.phase === "results_overdue" },
    ),
  ];
  const isRound = (entry: DatedNode) => entry.key.startsWith("round-");
  const dateNodes = nodes
    .filter((entry) => entry.at !== null || isRound(entry))
    .sort(byDate)
    .map((entry) => ({
      ...entry,
      at: entry.at?.toISOString() ?? null,
      endsAt: entry.endsAt?.toISOString() ?? null,
    }));
  if (competition.channel === "hosted") return dateNodes;
  return withStageNodes(dateNodes, repostStagesOf(competition));
}

type CabangCloses = Pick<PublicCompetitionDetail, "cabang">["cabang"];

// The closes of the cabang that still take registrations, which are the ones not cancelled.
const closesOfOpenCabang = (cabang: CabangCloses): Date[] =>
  cabang.flatMap((entry) =>
    entry.cancelledAt === null && entry.registrationEndAt !== null ? [entry.registrationEndAt] : [],
  );

// The earliest close of a cabang that has not cancelled and has not passed, which is the one a
// candidate still has to act on.
export const earliestCloseAhead = (cabang: CabangCloses, now: Date): Date | null => {
  const closesAhead = closesOfOpenCabang(cabang).filter((close) => close.getTime() > now.getTime());
  if (closesAhead.length === 0) return null;
  return new Date(Math.min(...closesAhead.map((close) => close.getTime())));
};

export const holdsCabangWithDifferentCloses = (cabang: CabangCloses): boolean =>
  new Set(closesOfOpenCabang(cabang).map((close) => close.getTime())).size >= 2;

const isRegistrationOpenPhase = (phase: CompetitionPhase): boolean =>
  phase === "registration_open" || phase === "registration_closing";

export function getCompetitionPhaseDate(
  phase: CompetitionPhase,
  competition: Pick<
    PublicCompetitionDetail,
    | "registrationStartAt"
    | "registrationEndAt"
    | "eventStartAt"
    | "eventEndAt"
    | "resultAnnouncementAt"
    | "lastKnownDayAt"
    | "cancelledAt"
    | "cabang"
  >,
  now: Date,
) {
  if (phase === "finished") return competition.lastKnownDayAt ?? null;
  if (phase === "cancelled") return competition.cancelledAt;
  if (phase === "upcoming") return competition.registrationStartAt;
  if (isRegistrationOpenPhase(phase)) {
    return earliestCloseAhead(competition.cabang, now) ?? competition.registrationEndAt;
  }
  if (phase === "registration_closed") return competition.registrationEndAt;
  if (phase === "in_progress") return competition.eventStartAt;
  if (phase === "awaiting_results" || phase === "results_overdue") {
    return resolveResultAnnouncement(competition).at;
  }
  return competition.resultAnnouncementAt ?? competition.eventEndAt;
}

/** The Linimasa of a competition as its public page shows it, the nearest close included. */
export const detailLinimasaNodes = (
  competition: Detail,
  now: Date,
  language: AppLanguage = DEFAULT_APP_LANGUAGE,
): LinimasaNode[] => {
  const nearestClose = holdsCabangWithDifferentCloses(competition.cabang)
    ? earliestCloseAhead(competition.cabang, now)
    : null;
  return linimasaNodesOf(competition, nearestClose, now, language);
};

// ------------------------------------------------------------------------------ Facts card

export type FactCell = { label: string; value: ReactNode };

/** The figures under the hero: three large ones, then the smaller ones as stacked label and value pairs. */
export function DetailFacts({
  main,
  more,
  language,
}: {
  main: FactCell[];
  more: FactCell[];
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return (
    <section className="detail-facts" aria-label={words.factsName}>
      <dl className="detail-facts-main">
        {main.map((cell) => (
          <div key={cell.label}>
            <dt>{cell.label}</dt>
            <dd>{cell.value}</dd>
          </div>
        ))}
      </dl>
      {more.length > 0 ? (
        <DetailList className="detail-facts-more" layout="stacked" rows={more} />
      ) : null}
    </section>
  );
}

// ------------------------------------------------------------------------------ Ketentuan

export function KetentuanSection({
  rows,
  language,
}: {
  rows: { label: string; value: ReactNode }[];
  language: AppLanguage;
}) {
  if (rows.length === 0) return null;
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return (
    <section className="stack-md detail-ketentuan" aria-labelledby="ketentuan-heading">
      <h2 id="ketentuan-heading" className="section-title">
        {words.termsHeading}
      </h2>
      <DetailList rows={rows} />
    </section>
  );
}

/** The Ketentuan rows a single cabang carries: who may join, its description and a cancellation. */
export const singleCabangKetentuanRows = (
  cabang: RepostCategoryView,
  language: AppLanguage,
): { label: string; value: ReactNode }[] => {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const rows: { label: string; value: ReactNode }[] = [
    {
      label: words.participants,
      value: formatAudienceLabels(cabang.audience, language) || words.notStated,
    },
  ];
  if (cabang.cancelledAt !== null) {
    const reason = getCompetitionCancellationReasonLabel(
      cabang.cancellationReason,
      undefined,
      language,
    );
    rows.unshift({ label: words.cancellation, value: reason ?? words.notStated });
  }
  return rows;
};

// ------------------------------------------------------------------------ Cabang lomba tabs

function CabangPanel({
  cabang,
  isLombaClosed,
  now,
  winners,
  kind,
  language,
}: {
  cabang: RepostCategoryView;
  isLombaClosed: boolean;
  now: Date;
  winners: PublicWinnerLine[];
  kind: CategoryKind;
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const closeBadge = cabangCloseBadgeOf(cabang, isLombaClosed, now, language);
  return (
    <div className="stack-md">
      {cabang.cancelledAt !== null ? <CancelledBadge language={language} /> : null}
      <DetailList rows={buildCategoryRows(cabang, closeBadge, kind, language)} />
      {cabang.prizes.length > 0 ? (
        <div className="stack-sm">
          <h3 className="detail-subheading">{words.prizes}</h3>
          <DetailPrizeCards prizes={cabang.prizes} language={language} />
        </div>
      ) : null}
      {winners.length > 0 ? (
        <div className="stack-sm">
          <h3 className="detail-subheading">{words.winners}</h3>
          <WinnerList winners={winners} />
        </div>
      ) : null}
    </div>
  );
}

type CabangTab = { id: string; label: string; panel: ReactNode };

/** The Cabang lomba heading over one tab per cabang, so several cabang do not stack up. */
export function CabangTabsSection({
  tabs,
  language,
}: {
  tabs: CabangTab[];
  language: AppLanguage;
}) {
  const [first] = tabs;
  if (!first) return null;
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return (
    <section className="stack-md" aria-labelledby="cabang-heading">
      <h2 id="cabang-heading" className="section-title">
        {words.cabangHeading}
      </h2>
      <Tabs
        label={words.cabangHeading}
        queryKey="cabang"
        selectedId={first.id}
        keepsHiddenPanels
        tabs={tabs}
      />
    </section>
  );
}

/** Cabang lomba of a competition with several: one tab per cabang, so they do not stack up. */
export function CabangLombaTabs({
  cabang,
  isLombaClosed,
  now,
  winnerLinesByCategoryId,
  kind = "hosted",
  language,
}: {
  cabang: RepostCategoryView[];
  isLombaClosed: boolean;
  now: Date;
  winnerLinesByCategoryId: Record<string, PublicWinnerLine[]>;
  kind?: CategoryKind;
  language: AppLanguage;
}) {
  const tabs = cabang.map((entry) => ({
    id: entry.id,
    label: entry.title,
    panel: (
      <CabangPanel
        cabang={entry}
        isLombaClosed={isLombaClosed}
        now={now}
        winners={winnerLinesByCategoryId[entry.id] ?? []}
        kind={kind}
        language={language}
      />
    ),
  }));
  return <CabangTabsSection tabs={tabs} language={language} />;
}

// -------------------------------------------------------------------------------- Prize section

/** The Hadiah heading over the prize cards. */
export function PrizesSection({
  prizes,
  language,
}: {
  prizes: PublicPrizeView[];
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return (
    <section className="stack-md" aria-labelledby="prizes-heading">
      <h2 id="prizes-heading" className="section-title">
        {words.prizes}
      </h2>
      <DetailPrizeCards prizes={prizes} language={language} />
    </section>
  );
}

// ------------------------------------------------------------------------- Side card date

// A day that ends at midnight WIB, such as a last known day, is written in WIB: a device east of
// that zone would show the next day.
type SideDate = { label: string; at: Date | null; hasTime: boolean; isWibDay?: true };

type SideDateSource = Pick<Detail, "resultAnnouncementAt" | "eventEndAt">;

const resultSideDateOf = (competition: SideDateSource, language: AppLanguage): SideDate => {
  const announcement = resolveResultAnnouncement(competition);
  const words = wordsIn(COMPETITION_TIMELINE_WORDS, language);
  // A date the organizer typed is a commitment; one inferred from the event end is an estimate.
  const label = announcement.source === "declared" ? words.nodes.results : words.expectedResults;
  return { label, at: announcement.at ? new Date(announcement.at) : null, hasTime: false };
};

const closeLabelOf = (hasSeveralCloses: boolean, language: AppLanguage): string => {
  const words = wordsIn(COMPETITION_TIMELINE_WORDS, language);
  return hasSeveralCloses ? words.nearestCabangClose : words.nodes.registrationClose;
};

/** The one date the side card leads with, by where the competition is in its lifecycle. */
export function sideDateOf(
  competition: SideDateSource,
  phase: CompetitionPhase,
  phaseDate: Date | string | null,
  hasSeveralCloses: boolean,
  language: AppLanguage,
): SideDate {
  const words = wordsIn(COMPETITION_TIMELINE_WORDS, language);
  const phaseMoment = phaseDate ? new Date(phaseDate) : null;
  if (phase === "cancelled") return { label: words.canceled, at: phaseMoment, hasTime: false };
  if (phase === "upcoming") {
    return { label: words.nodes.registrationStart, at: phaseMoment, hasTime: true };
  }
  if (phase === "registration_open" || phase === "registration_closing") {
    return { label: closeLabelOf(hasSeveralCloses, language), at: phaseMoment, hasTime: true };
  }
  if (phase === "registration_closed") {
    return { label: words.nodes.registrationClose, at: phaseMoment, hasTime: true };
  }
  if (phase === "finished") {
    const label = getCompetitionPhaseLabel("finished", language);
    return { label, at: phaseMoment, hasTime: false, isWibDay: true };
  }
  if (phase === "results_announced") {
    const at = competition.resultAnnouncementAt ?? competition.eventEndAt;
    return { label: words.nodes.results, at, hasTime: false };
  }
  return resultSideDateOf(competition, language);
}

const daysLeftLabelOf = (days: number, language: AppLanguage): string => {
  const words = wordsIn(COMPETITION_TIMELINE_WORDS, language);
  if (days <= 0) return words.today;
  if (days === 1) return words.tomorrow;
  return words.daysLeft(days);
};

function SideDay({ date, at, language }: { date: SideDate; at: Date; language: AppLanguage }) {
  if (!date.isWibDay) return <LocalDate value={at} format="shortDate" />;
  return <time dateTime={at.toISOString()}>{formatWib(at, "shortDate", language)}</time>;
}

/** The side card's date: what it is, the day large, then the time and how far away it is. */
export function SideCardDate({
  date,
  now,
  isLate,
  language,
}: {
  date: SideDate;
  now: Date;
  isLate: boolean;
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_TIMELINE_WORDS, language);
  const isAhead = date.at !== null && date.at.getTime() > now.getTime();
  return (
    <div className="detail-side-date">
      <p className="detail-side-label">{date.label}</p>
      <p className="detail-side-day">
        {date.at ? <SideDay date={date} at={date.at} language={language} /> : words.notScheduled}
      </p>
      {date.at ? (
        <p className="detail-side-meta">
          {date.hasTime ? <LocalDate value={date.at} format="timeOfDay" /> : null}
          {isAhead ? (
            <strong className="detail-side-countdown">
              {daysLeftLabelOf(daysFromToday(date.at, now), language)}
            </strong>
          ) : null}
          {isLate ? <strong className="detail-side-late">{words.notAnnounced}</strong> : null}
        </p>
      ) : null}
    </div>
  );
}
