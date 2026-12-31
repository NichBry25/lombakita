import type { ReactNode } from "react";
import { DetailList } from "@/components/ui";
import { LocalDate, WibDate } from "@/components/ui/local-date";
import { formatAudienceLabels } from "@/lib/competitions/audiences";
import {
  getCompetitionCancellationReasonLabel,
  getCompetitionParticipationStateLabel,
} from "@/lib/competitions/competition-participation";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { formatWib } from "@/lib/dates/date-format";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { COMPETITION_REPOST_WORDS } from "@/lib/language/words/competition-repost-words";
import type { PublicWinnerLine } from "@/server/competitions/public-winners-read";
import type { RepostCategoryView, RepostFeeWaveView } from "@/server/reposts/repost-public-read";
import { PrizeList } from "./prize-list";
import { formatTeamSizeText } from "./team-size-utils";
import { WinnerTeamMembers } from "./winner-team-members";

export type CategoryKind = "repost" | "hosted";

// A calendar day such as a fee wave end or the day a source was read. It is shown as that day in
// WIB for every reader, where LocalDate would move it with the reader's time zone.
export const formatCalendarDate = (dateStamp: string, language: AppLanguage): string =>
  formatWib(new Date(`${dateStamp}T12:00:00+07:00`), "longDate", language);

export const moneyOrNotStated = (amount: number | null, language: AppLanguage): string =>
  amount === null
    ? wordsIn(COMPETITION_PAGE_WORDS, language).notStated
    : formatRupiah(amount, "IDR", language);

export function DateOrNotStated({
  at,
  hasTime,
  language,
}: {
  at: Date | null;
  hasTime: boolean | null;
  language: AppLanguage;
}) {
  if (at === null) return <>{wordsIn(COMPETITION_PAGE_WORDS, language).notStated}</>;
  if (hasTime !== true) return <WibDate value={at} format="longDate" />;
  return (
    <span className="detail-date-with-time">
      <LocalDate value={at} format="longDateTime" />
    </span>
  );
}

export function DescriptionOrNotStated({
  description,
  language,
}: {
  description: string | null;
  language: AppLanguage;
}) {
  if (!description) return <>{wordsIn(COMPETITION_PAGE_WORDS, language).notStated}</>;
  return <span className="detail-cabang-description">{description}</span>;
}

// Every repost row says its own last day. The last hosted price holds until registration closes
// (DEC-0354), whatever end date an older save gave it.
const shownLastDayOf = (
  wave: RepostFeeWaveView,
  isLast: boolean,
  kind: CategoryKind,
): string | null => (kind === "repost" || !isLast ? wave.endsOn : null);

function FeeWaveLine({
  wave,
  isLast,
  kind,
  basisText,
  language,
}: {
  wave: RepostFeeWaveView;
  isLast: boolean;
  kind: CategoryKind;
  basisText: string | null;
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const untilDate = shownLastDayOf(wave, isLast, kind);
  const basisPart = basisText ? ` ${basisText}` : "";
  const untilPart =
    untilDate === null ? null : (
      <>
        {words.feeUntil}
        <time dateTime={untilDate}>{formatCalendarDate(untilDate, language)}</time>
      </>
    );
  return (
    <li className="cluster">
      {wave.name ? (
        <strong className={kind === "repost" ? "detail-fee-name" : undefined}>{wave.name}</strong>
      ) : null}
      <span className="data-text">
        {formatRupiah(wave.amount, "IDR", language)}
        {words.feeBasisPlace === "before_the_date" ? basisPart : null}
        {untilPart}
        {words.feeBasisPlace === "after_the_date" ? basisPart : null}
      </span>
      {wave.isCurrent ? <span className="status-badge">{words.currentPrice}</span> : null}
    </li>
  );
}

export function FeeValue({
  category,
  kind,
  showsPaymentNote = true,
  language,
}: {
  category: RepostCategoryView;
  kind: CategoryKind;
  // False where the caller writes the note on paying a repost itself.
  showsPaymentNote?: boolean;
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  if (category.feeState === "free") return <>{words.free}</>;
  if (category.feeState !== "stated") return <>{words.notStated}</>;
  const basisText = category.feeBasis ? words.feeBasis[category.feeBasis] : null;
  return (
    <div className="stack-xs">
      <ul className="stack-xs">
        {category.feeWaves.map((wave, index) => (
          <FeeWaveLine
            key={index}
            wave={wave}
            isLast={index === category.feeWaves.length - 1}
            kind={kind}
            basisText={basisText}
            language={language}
          />
        ))}
      </ul>
      {kind === "repost" && showsPaymentNote ? (
        <p className="detail-rail-note">
          {wordsIn(COMPETITION_REPOST_WORDS, language).paymentOutside}
        </p>
      ) : null}
    </div>
  );
}

const hasPassed = (at: Date | null, now: Date): boolean =>
  at !== null && at.getTime() < now.getTime();

export function buildCategoryRows(
  category: RepostCategoryView,
  closeBadge: ReactNode,
  kind: CategoryKind,
  language: AppLanguage,
): { label: string; value: ReactNode }[] {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const isHosted = kind === "hosted";
  const showsTeamSize = category.mode === "team" || category.mode === "both";
  const teamSizeText = formatTeamSizeText(category.minTeamSize, category.maxTeamSize, language);
  const topicText = category.topics
    .map((topic) => getCompetitionTopicLabel(topic, language))
    .join(", ");
  const rows: { label: string; value: ReactNode }[] = [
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
    {
      label: words.submissionDeadline,
      value: (
        <DateOrNotStated
          at={category.submissionDeadlineAt}
          hasTime={category.submissionDeadlineHasTime}
          language={language}
        />
      ),
    },
  ];
  if (isHosted) {
    rows.push({
      label: words.resultsAnnouncement,
      value: (
        <DateOrNotStated at={category.resultAnnouncementAt} hasTime={false} language={language} />
      ),
    });
  }
  rows.push(
    {
      label: words.participants,
      value: formatAudienceLabels(category.audience, language) || words.notStated,
    },
    {
      label: words.type,
      value: category.mode ? getCompetitionModeLabel(category.mode, language) : words.notStated,
    },
  );
  if (showsTeamSize) {
    rows.push({ label: words.teamSizeLabel, value: teamSizeText || words.notStated });
  }
  if (isHosted && (category.minimumParticipantEntries ?? 0) >= 1) {
    rows.push({
      label: words.minimumParticipants,
      value: words.entryCount(category.minimumParticipantEntries!),
    });
  }
  rows.push(
    { label: words.fee, value: <FeeValue category={category} kind={kind} language={language} /> },
    { label: words.totalPrizes, value: moneyOrNotStated(category.prizeTotalAmount, language) },
    { label: words.firstPrize, value: moneyOrNotStated(category.prizeFirstAmount, language) },
    { label: words.topic, value: topicText || words.notStated },
    {
      label: words.description,
      value: <DescriptionOrNotStated description={category.description} language={language} />,
    },
  );
  if (isHosted && category.cancelledAt !== null) {
    const reason = getCompetitionCancellationReasonLabel(
      category.cancellationReason,
      undefined,
      language,
    );
    rows.unshift({ label: words.cancellation, value: reason ?? words.notStated });
  }
  return rows;
}

export function CancelledBadge({ language }: { language: AppLanguage }) {
  return (
    <span className="status-badge" data-status="closed">
      {getCompetitionParticipationStateLabel("cancelled", language)}
    </span>
  );
}

function CategoryHeading({
  heading,
  isCancelled,
  language,
}: {
  heading: string | null;
  isCancelled: boolean;
  language: AppLanguage;
}) {
  if (!isCancelled) return heading ? <h3 className="section-title">{heading}</h3> : null;
  return (
    <div className="cluster">
      {heading ? <h3 className="section-title">{heading}</h3> : null}
      <CancelledBadge language={language} />
    </div>
  );
}

// A cabang whose registration closed while the competition still takes registrations elsewhere.
export function cabangCloseBadgeOf(
  category: Pick<RepostCategoryView, "registrationEndAt">,
  isLombaClosed: boolean,
  now: Date,
  language: AppLanguage,
): ReactNode {
  const closedWhileLombaOpen = hasPassed(category.registrationEndAt, now) && !isLombaClosed;
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return closedWhileLombaOpen ? (
    <span className="status-badge">{words.registrationClosed}</span>
  ) : null;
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
  language,
}: {
  category: RepostCategoryView;
  heading: string | null;
  isLombaClosed: boolean;
  now: Date;
  kind?: CategoryKind;
  winners?: PublicWinnerLine[];
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const closeBadge = cabangCloseBadgeOf(category, isLombaClosed, now, language);
  const isHosted = kind === "hosted";
  const isCancelledHosted = isHosted && category.cancelledAt !== null;
  return (
    <div className="stack-md">
      {isHosted ? (
        <CategoryHeading heading={heading} isCancelled={isCancelledHosted} language={language} />
      ) : heading ? (
        <h3 className="section-title">{heading}</h3>
      ) : null}
      <DetailList rows={buildCategoryRows(category, closeBadge, kind, language)} />
      {isHosted && category.prizes.length > 0 ? (
        <div className="stack-sm">
          <h4 className="section-title">{words.prizes}</h4>
          <PrizeList prizes={category.prizes} language={language} />
        </div>
      ) : null}
      {isHosted && winners.length > 0 ? (
        <div className="stack-sm">
          <h4 className="section-title">{words.winners}</h4>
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
  language,
}: {
  categories: RepostCategoryView[];
  isLombaClosed: boolean;
  now: Date;
  kind?: CategoryKind;
  winnerLinesByCategoryId?: Record<string, PublicWinnerLine[]>;
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const [only] = categories;
  if (categories.length === 1 && only) {
    return (
      <section className="stack-md">
        <h2 className="section-title">{words.competitionDetailsHeading}</h2>
        <RepostCategorySection
          category={only}
          heading={null}
          isLombaClosed={isLombaClosed}
          now={now}
          kind={kind}
          winners={winnerLinesByCategoryId[only.id] ?? []}
          language={language}
        />
      </section>
    );
  }
  return (
    <section className="stack-md">
      <h2 className="section-title">{words.cabangHeading}</h2>
      {categories.map((category, index) => (
        <RepostCategorySection
          key={index}
          category={category}
          heading={category.title}
          isLombaClosed={isLombaClosed}
          now={now}
          kind={kind}
          winners={winnerLinesByCategoryId[category.id] ?? []}
          language={language}
        />
      ))}
    </section>
  );
}
