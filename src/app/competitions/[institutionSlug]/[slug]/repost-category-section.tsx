import type { ReactNode } from "react";
import { DetailList } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { formatAudienceLabels } from "@/lib/competitions/audiences";
import {
  getCompetitionCancellationReasonLabel,
  getCompetitionParticipationStateLabel,
} from "@/lib/competitions/competition-participation";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { formatWib } from "@/lib/dates/date-format";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { PublicWinnerLine } from "@/server/competitions/public-winners-read";
import type { RepostCategoryView, RepostFeeWaveView } from "@/server/reposts/repost-public-read";
import { PrizeList } from "./prize-list";
import { formatTeamSizeText } from "./team-size-utils";
import { WinnerTeamMembers } from "./winner-team-members";

export const NOT_STATED_TEXT = "Tidak disebut";

export type CategoryKind = "repost" | "hosted";

export const PAYMENT_OUTSIDE_NOTE = "Pembayaran dilakukan di luar Lombakita.";

export const FEE_BASIS_TEXT = { per_person: "per orang", per_team: "per tim" } as const;

// A calendar day such as a fee wave end or the day a source was read. It is shown as that day in
// WIB for every reader, where LocalDate would move it with the reader's time zone.
export const formatCalendarDate = (dateStamp: string): string =>
  formatWib(new Date(`${dateStamp}T12:00:00+07:00`), "longDate");

export const moneyOrNotStated = (amount: number | null): string =>
  amount === null ? NOT_STATED_TEXT : formatRupiah(amount, "IDR");

export function DateOrNotStated({ at, hasTime }: { at: Date | null; hasTime: boolean | null }) {
  if (at === null) return <>{NOT_STATED_TEXT}</>;
  return <LocalDate value={at} format={hasTime === true ? "longDateTime" : "longDate"} />;
}

// The last price holds until registration closes (DEC-0354), whatever end date an older save gave it.
function FeeWaveLine({
  wave,
  isLast,
  basisText,
}: {
  wave: RepostFeeWaveView;
  isLast: boolean;
  basisText: string | null;
}) {
  const untilDate = isLast ? null : wave.endsOn;
  return (
    <li className="cluster">
      <span className="data-text">
        {formatRupiah(wave.amount, "IDR")}
        {untilDate === null ? null : (
          <>
            {" sampai "}
            <time dateTime={untilDate}>{formatCalendarDate(untilDate)}</time>
          </>
        )}
        {basisText ? ` ${basisText}` : ""}
      </span>
      {wave.isCurrent ? <span className="status-badge">Harga saat ini</span> : null}
    </li>
  );
}

export function FeeValue({ category, kind }: { category: RepostCategoryView; kind: CategoryKind }) {
  if (category.feeState === "free") return <>Gratis</>;
  if (category.feeState !== "stated") return <>{NOT_STATED_TEXT}</>;
  const basisText = category.feeBasis ? FEE_BASIS_TEXT[category.feeBasis] : null;
  return (
    <div className="stack-xs">
      <ul className="stack-xs">
        {category.feeWaves.map((wave, index) => (
          <FeeWaveLine
            key={index}
            wave={wave}
            isLast={index === category.feeWaves.length - 1}
            basisText={basisText}
          />
        ))}
      </ul>
      {kind === "repost" ? <p className="detail-rail-note">{PAYMENT_OUTSIDE_NOTE}</p> : null}
    </div>
  );
}

const hasPassed = (at: Date | null, now: Date): boolean =>
  at !== null && at.getTime() < now.getTime();

export function buildCategoryRows(
  category: RepostCategoryView,
  closeBadge: ReactNode,
  kind: CategoryKind,
): { label: string; value: ReactNode }[] {
  const isHosted = kind === "hosted";
  const showsTeamSize = category.mode === "team" || category.mode === "both";
  const teamSizeText = formatTeamSizeText(category.minTeamSize, category.maxTeamSize);
  const topicText = category.topics.map((topic) => getCompetitionTopicLabel(topic)).join(", ");
  const rows: { label: string; value: ReactNode }[] = [
    {
      label: "Pendaftaran ditutup",
      value: (
        <>
          <DateOrNotStated
            at={category.registrationEndAt}
            hasTime={category.registrationEndHasTime}
          />
          {closeBadge}
        </>
      ),
    },
    {
      label: "Batas pengumpulan karya",
      value: (
        <DateOrNotStated
          at={category.submissionDeadlineAt}
          hasTime={category.submissionDeadlineHasTime}
        />
      ),
    },
  ];
  if (isHosted) {
    rows.push({
      label: "Pengumuman hasil",
      value: <DateOrNotStated at={category.resultAnnouncementAt} hasTime={false} />,
    });
  }
  rows.push(
    { label: "Peserta", value: formatAudienceLabels(category.audience) || NOT_STATED_TEXT },
    {
      label: "Jenis",
      value: category.mode ? getCompetitionModeLabel(category.mode) : NOT_STATED_TEXT,
    },
  );
  if (showsTeamSize) {
    rows.push({ label: "Ukuran tim", value: teamSizeText || NOT_STATED_TEXT });
  }
  if (isHosted && (category.minimumParticipantEntries ?? 0) >= 1) {
    rows.push({
      label: "Minimum peserta",
      value: `${category.minimumParticipantEntries} pendaftaran`,
    });
  }
  rows.push(
    { label: "Biaya", value: <FeeValue category={category} kind={kind} /> },
    { label: "Total hadiah", value: moneyOrNotStated(category.prizeTotalAmount) },
    { label: "Hadiah juara 1", value: moneyOrNotStated(category.prizeFirstAmount) },
    { label: "Topik", value: topicText || NOT_STATED_TEXT },
    { label: "Deskripsi", value: category.description || NOT_STATED_TEXT },
  );
  if (isHosted && category.cancelledAt !== null) {
    rows.unshift({
      label: "Pembatalan",
      value: getCompetitionCancellationReasonLabel(category.cancellationReason) ?? NOT_STATED_TEXT,
    });
  }
  return rows;
}

export function CancelledBadge() {
  return (
    <span className="status-badge" data-status="closed">
      {getCompetitionParticipationStateLabel("cancelled")}
    </span>
  );
}

function CategoryHeading({
  heading,
  isCancelled,
}: {
  heading: string | null;
  isCancelled: boolean;
}) {
  if (!isCancelled) return heading ? <h3 className="section-title">{heading}</h3> : null;
  return (
    <div className="cluster">
      {heading ? <h3 className="section-title">{heading}</h3> : null}
      <CancelledBadge />
    </div>
  );
}

// A cabang whose registration closed while the competition still takes registrations elsewhere.
export function cabangCloseBadgeOf(
  category: Pick<RepostCategoryView, "registrationEndAt">,
  isLombaClosed: boolean,
  now: Date,
): ReactNode {
  const closedWhileLombaOpen = hasPassed(category.registrationEndAt, now) && !isLombaClosed;
  return closedWhileLombaOpen ? <span className="status-badge">Pendaftaran ditutup</span> : null;
}

function WinnerLineItem({ line }: { line: PublicWinnerLine }) {
  return (
    <li className="cluster">
      <strong>{line.resultLabel}</strong>
      <span aria-hidden="true">·</span>
      {line.kind === "individual" ? (
        line.name
      ) : (
        <WinnerTeamMembers teamName={line.teamName} memberNames={line.memberNames} />
      )}
    </li>
  );
}

/** The winners of one cabang, in the order their results rank them. */
export function WinnerList({ winners }: { winners: PublicWinnerLine[] }) {
  return (
    <ul className="stack-xs">
      {winners.map((line, index) => (
        <WinnerLineItem key={index} line={line} />
      ))}
    </ul>
  );
}

/**
 * One cabang lomba of a repost or of a hosted competition. With a heading it is one block of
 * several. Without one, its fields stand alone because the competition has a single cabang.
 */
export function RepostCategorySection({
  category,
  heading,
  isLombaClosed,
  now,
  kind = "repost",
  winners = [],
}: {
  category: RepostCategoryView;
  heading: string | null;
  isLombaClosed: boolean;
  now: Date;
  kind?: CategoryKind;
  winners?: PublicWinnerLine[];
}) {
  const closeBadge = cabangCloseBadgeOf(category, isLombaClosed, now);
  const isHosted = kind === "hosted";
  const isCancelledHosted = isHosted && category.cancelledAt !== null;
  return (
    <div className="stack-md">
      {isHosted ? (
        <CategoryHeading heading={heading} isCancelled={isCancelledHosted} />
      ) : heading ? (
        <h3 className="section-title">{heading}</h3>
      ) : null}
      <DetailList rows={buildCategoryRows(category, closeBadge, kind)} />
      {isHosted && category.prizes.length > 0 ? (
        <div className="stack-sm">
          <h4 className="section-title">Hadiah</h4>
          <PrizeList prizes={category.prizes} />
        </div>
      ) : null}
      {isHosted && winners.length > 0 ? (
        <div className="stack-sm">
          <h4 className="section-title">Pemenang</h4>
          <WinnerList winners={winners} />
        </div>
      ) : null}
    </div>
  );
}

export function CategoriesPart({
  categories,
  isLombaClosed,
  now,
  kind = "repost",
  winnerLinesByCategoryId = {},
}: {
  categories: RepostCategoryView[];
  isLombaClosed: boolean;
  now: Date;
  kind?: CategoryKind;
  winnerLinesByCategoryId?: Record<string, PublicWinnerLine[]>;
}) {
  const [only] = categories;
  if (categories.length === 1 && only) {
    return (
      <section className="stack-md">
        <h2 className="section-title">Detail lomba</h2>
        <RepostCategorySection
          category={only}
          heading={null}
          isLombaClosed={isLombaClosed}
          now={now}
          kind={kind}
          winners={winnerLinesByCategoryId[only.id] ?? []}
        />
      </section>
    );
  }
  return (
    <section className="stack-md">
      <h2 className="section-title">Cabang lomba</h2>
      {categories.map((category, index) => (
        <RepostCategorySection
          key={index}
          category={category}
          heading={category.title}
          isLombaClosed={isLombaClosed}
          now={now}
          kind={kind}
          winners={winnerLinesByCategoryId[category.id] ?? []}
        />
      ))}
    </section>
  );
}
