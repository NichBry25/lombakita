import type { ReactNode } from "react";
import { DetailList, Tabs } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { daysFromToday } from "@/app/candidate-dashboard/dashboard-dates";
import { formatAudienceLabels } from "@/lib/competitions/audiences";
import { getCompetitionCancellationReasonLabel } from "@/lib/competitions/competition-participation";
import {
  resolveResultAnnouncement,
  type CompetitionPhase,
} from "@/lib/competitions/competition-phase";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { PublicWinnerLine } from "@/server/competitions/public-winners-read";
import type { PublicPrizeView, RepostCategoryView } from "@/server/reposts/repost-public-read";
import { DetailPrizeCards } from "./detail-prize-cards";
import { LINIMASA_LABELS, type LinimasaNode } from "./linimasa-nodes";
import {
  buildCategoryRows,
  cabangCloseBadgeOf,
  CancelledBadge,
  NOT_STATED_TEXT,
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

const eventNodesOf = (competition: Detail): DatedNode[] => [
  node("event-start", LINIMASA_LABELS.eventStart, competition.eventStartAt),
  node("event-end", LINIMASA_LABELS.eventEnd, competition.eventEndAt),
];

const closeNodeOf = (
  competition: Detail,
  onlyCabang: RepostCategoryView | null,
  nearestClose: Date | null,
  now: Date,
): DatedNode => {
  const at = onlyCabang?.registrationEndAt ?? nearestClose ?? competition.registrationEndAt;
  const label =
    nearestClose !== null ? "Cabang terdekat ditutup" : LINIMASA_LABELS.registrationClose;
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
): LinimasaNode[] {
  const onlyCabang = competition.cabang.length === 1 ? (competition.cabang[0] ?? null) : null;
  const nodes: DatedNode[] = [
    node("registration-start", LINIMASA_LABELS.registrationStart, competition.registrationStartAt, {
      hasTime: true,
    }),
    closeNodeOf(competition, onlyCabang, nearestClose, now),
    ...(competition.rounds.length > 0 ? roundNodesOf(competition) : eventNodesOf(competition)),
    node("submission", "Batas karya", onlyCabang?.submissionDeadlineAt ?? null, {
      hasTime: onlyCabang?.submissionDeadlineHasTime === true,
    }),
    node(
      "results",
      LINIMASA_LABELS.results,
      onlyCabang?.resultAnnouncementAt ?? competition.resultAnnouncementAt,
      { isLate: competition.phase === "results_overdue" },
    ),
  ];
  const isRound = (entry: DatedNode) => entry.key.startsWith("round-");
  return nodes
    .filter((entry) => entry.at !== null || isRound(entry))
    .sort(byDate)
    .map((entry) => ({
      ...entry,
      at: entry.at?.toISOString() ?? null,
      endsAt: entry.endsAt?.toISOString() ?? null,
    }));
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
    | "cancelledAt"
    | "cabang"
  >,
  now: Date,
) {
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
export const detailLinimasaNodes = (competition: Detail, now: Date): LinimasaNode[] => {
  const nearestClose = holdsCabangWithDifferentCloses(competition.cabang)
    ? earliestCloseAhead(competition.cabang, now)
    : null;
  return linimasaNodesOf(competition, nearestClose, now);
};

// ------------------------------------------------------------------------------ Facts card

export type FactCell = { label: string; value: ReactNode };

/** The figures under the hero: three large ones, then the smaller ones in a row. */
export function DetailFacts({ main, more }: { main: FactCell[]; more: FactCell[] }) {
  return (
    <section className="detail-facts" aria-label="Ringkasan lomba">
      <dl className="detail-facts-main">
        {main.map((cell) => (
          <div key={cell.label}>
            <dt>{cell.label}</dt>
            <dd>{cell.value}</dd>
          </div>
        ))}
      </dl>
      {more.length > 0 ? (
        <dl className="detail-facts-more">
          {more.map((cell) => (
            <div key={cell.label}>
              <dt>{cell.label}</dt>
              <dd>{cell.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

// ------------------------------------------------------------------------------ Ketentuan

export function KetentuanSection({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="stack-md detail-ketentuan" aria-labelledby="ketentuan-heading">
      <h2 id="ketentuan-heading" className="section-title">
        Ketentuan
      </h2>
      <DetailList rows={rows} />
    </section>
  );
}

/** The Ketentuan rows a single cabang carries: who may join, its description and a cancellation. */
export const singleCabangKetentuanRows = (
  cabang: RepostCategoryView,
): { label: string; value: ReactNode }[] => {
  const rows: { label: string; value: ReactNode }[] = [
    { label: "Peserta", value: formatAudienceLabels(cabang.audience) || NOT_STATED_TEXT },
  ];
  if (cabang.cancelledAt !== null) {
    rows.unshift({
      label: "Pembatalan",
      value: getCompetitionCancellationReasonLabel(cabang.cancellationReason) ?? NOT_STATED_TEXT,
    });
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
}: {
  cabang: RepostCategoryView;
  isLombaClosed: boolean;
  now: Date;
  winners: PublicWinnerLine[];
  kind: CategoryKind;
}) {
  const closeBadge = cabangCloseBadgeOf(cabang, isLombaClosed, now);
  return (
    <div className="stack-md">
      {cabang.cancelledAt !== null ? <CancelledBadge /> : null}
      <DetailList rows={buildCategoryRows(cabang, closeBadge, kind)} />
      {cabang.prizes.length > 0 ? (
        <div className="stack-sm">
          <h3 className="detail-subheading">Hadiah</h3>
          <DetailPrizeCards prizes={cabang.prizes} />
        </div>
      ) : null}
      {winners.length > 0 ? (
        <div className="stack-sm">
          <h3 className="detail-subheading">Pemenang</h3>
          <WinnerList winners={winners} />
        </div>
      ) : null}
    </div>
  );
}

type CabangTab = { id: string; label: string; panel: ReactNode };

/** The Cabang lomba heading over one tab per cabang, so several cabang do not stack up. */
export function CabangTabsSection({ tabs }: { tabs: CabangTab[] }) {
  const [first] = tabs;
  if (!first) return null;
  return (
    <section className="stack-md" aria-labelledby="cabang-heading">
      <h2 id="cabang-heading" className="section-title">
        Cabang lomba
      </h2>
      <Tabs
        label="Cabang lomba"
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
}: {
  cabang: RepostCategoryView[];
  isLombaClosed: boolean;
  now: Date;
  winnerLinesByCategoryId: Record<string, PublicWinnerLine[]>;
  kind?: CategoryKind;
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
      />
    ),
  }));
  return <CabangTabsSection tabs={tabs} />;
}

// -------------------------------------------------------------------------------- Prize section

/** The Hadiah heading over the prize cards. */
export function PrizesSection({ prizes }: { prizes: PublicPrizeView[] }) {
  return (
    <section className="stack-md" aria-labelledby="prizes-heading">
      <h2 id="prizes-heading" className="section-title">
        Hadiah
      </h2>
      <DetailPrizeCards prizes={prizes} />
    </section>
  );
}

// ------------------------------------------------------------------------- Side card date

type SideDate = { label: string; at: Date | null; hasTime: boolean };

type SideDateSource = Pick<Detail, "resultAnnouncementAt" | "eventEndAt">;

const resultSideDateOf = (competition: SideDateSource): SideDate => {
  const announcement = resolveResultAnnouncement(competition);
  // A date the organizer typed is a commitment; one inferred from the event end is an estimate.
  const label = announcement.source === "declared" ? "Pengumuman hasil" : "Perkiraan hasil";
  return { label, at: announcement.at ? new Date(announcement.at) : null, hasTime: false };
};

const closeLabelOf = (hasSeveralCloses: boolean): string =>
  hasSeveralCloses ? "Cabang terdekat ditutup" : "Batas pendaftaran";

/** The one date the side card leads with, by where the competition is in its lifecycle. */
export function sideDateOf(
  competition: SideDateSource,
  phase: CompetitionPhase,
  phaseDate: Date | string | null,
  hasSeveralCloses: boolean,
): SideDate {
  const phaseMoment = phaseDate ? new Date(phaseDate) : null;
  if (phase === "cancelled") return { label: "Dibatalkan", at: phaseMoment, hasTime: false };
  if (phase === "upcoming") return { label: "Pendaftaran dibuka", at: phaseMoment, hasTime: true };
  if (phase === "registration_open" || phase === "registration_closing") {
    return { label: closeLabelOf(hasSeveralCloses), at: phaseMoment, hasTime: true };
  }
  if (phase === "registration_closed") {
    return { label: "Batas pendaftaran", at: phaseMoment, hasTime: true };
  }
  if (phase === "results_announced") {
    const at = competition.resultAnnouncementAt ?? competition.eventEndAt;
    return { label: "Pengumuman hasil", at, hasTime: false };
  }
  return resultSideDateOf(competition);
}

const daysLeftLabelOf = (days: number): string => {
  if (days <= 0) return "Hari ini";
  if (days === 1) return "Besok";
  return `${days} hari lagi`;
};

/** The side card's date: what it is, the day large, then the time and how far away it is. */
export function SideCardDate({
  date,
  now,
  isLate,
}: {
  date: SideDate;
  now: Date;
  isLate: boolean;
}) {
  const isAhead = date.at !== null && date.at.getTime() > now.getTime();
  return (
    <div className="detail-side-date">
      <p className="detail-side-label">{date.label}</p>
      <p className="detail-side-day">
        {date.at ? <LocalDate value={date.at} format="shortDate" /> : "Belum dijadwalkan"}
      </p>
      {date.at ? (
        <p className="detail-side-meta">
          {date.hasTime ? <LocalDate value={date.at} format="timeOfDay" /> : null}
          {isAhead ? (
            <strong className="detail-side-countdown">
              {daysLeftLabelOf(daysFromToday(date.at, now))}
            </strong>
          ) : null}
          {isLate ? <strong className="detail-side-late">Belum diumumkan</strong> : null}
        </p>
      ) : null}
    </div>
  );
}
