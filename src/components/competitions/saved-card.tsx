import Link from "next/link";
import {
  daysFromToday,
  countdownLabelOf,
  isNearDeadline,
} from "@/app/candidate-dashboard/dashboard-dates";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import { Card } from "@/components/ui";
import { LocalDate, WibDate } from "@/components/ui/local-date";
import {
  getCompetitionPhaseBadgeStatus,
  getCompetitionPhaseLabel,
} from "@/lib/competitions/competition-phase";
import type { AppLanguage } from "@/lib/language/app-languages";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { CANDIDATE_DASHBOARD_WORDS } from "@/lib/language/words/candidate-dashboard-words";
import { SAVED_WORDS } from "@/lib/language/words/saved-words";
import type { SavedCompetitionItem } from "@/server/saved-competitions/saved-competition-service";

// A close with no clock time is the same day for a reader in every zone.
function CloseDay({ closesAt, isDayOnly }: { closesAt: Date; isDayOnly: boolean }) {
  const DateText = isDayOnly ? WibDate : LocalDate;
  return <DateText value={closesAt} format="shortDate" />;
}

// The line of a competition that takes no more registrations: its close, when it has one, and where
// it stands.
function ClosedLine({
  closesAt,
  isDayOnly,
  phase,
  language,
}: {
  closesAt: Date | null;
  isDayOnly: boolean;
  phase: "registration_closed" | "finished";
  language: AppLanguage;
}) {
  const words = wordsIn(SAVED_WORDS, language).card;
  return (
    <span className="record-meta">
      {closesAt ? (
        <>
          {words.closedLead} <CloseDay closesAt={closesAt} isDayOnly={isDayOnly} />{" "}
        </>
      ) : null}
      <span className="status-badge" data-status={getCompetitionPhaseBadgeStatus(phase)}>
        {getCompetitionPhaseLabel(phase, language)}
      </span>
    </span>
  );
}

function CloseLine({
  closesAt,
  isDayOnly,
  isFinished,
  now,
  language,
}: {
  closesAt: Date | null;
  isDayOnly: boolean;
  isFinished: boolean;
  now: Date;
  language: AppLanguage;
}) {
  const words = wordsIn(SAVED_WORDS, language).card;
  if (isFinished) {
    return (
      <ClosedLine closesAt={closesAt} isDayOnly={isDayOnly} phase="finished" language={language} />
    );
  }
  if (closesAt === null) {
    const { noActiveDeadline } = wordsIn(CANDIDATE_DASHBOARD_WORDS, language).days;
    return <span className="record-meta">{noActiveDeadline}</span>;
  }
  if (closesAt <= now) {
    return (
      <ClosedLine
        closesAt={closesAt}
        isDayOnly={isDayOnly}
        phase="registration_closed"
        language={language}
      />
    );
  }
  const days = daysFromToday(closesAt, now);
  return (
    <span className="record-meta">
      {words.closesLead} <CloseDay closesAt={closesAt} isDayOnly={isDayOnly} />
      {" · "}
      <strong className="saved-card-countdown" data-near={isNearDeadline(days) || undefined}>
        {countdownLabelOf(days, language)}
      </strong>
    </span>
  );
}

/** A saved competition: logo, title, organizer and when registration closes. The whole card is one link. */
export function SavedCard({
  item,
  logoUrl,
  now,
  language,
}: {
  item: SavedCompetitionItem;
  logoUrl: string | null;
  now: Date;
  language: AppLanguage;
}) {
  const body = (
    <>
      <InstitutionLogoTile logoUrl={logoUrl} />
      <span className="saved-card-text">
        <span className="saved-card-title">{item.title}</span>
        <span className="record-meta">{shownStoredText(item.institutionName, language)}</span>
        {item.savedStatus === "available" ? (
          <CloseLine
            closesAt={item.registrationEndAt}
            isDayOnly={item.registrationEndHasTime === false}
            isFinished={item.isFinished}
            now={now}
            language={language}
          />
        ) : (
          <span className="status-badge" data-status="closed">
            {wordsIn(SAVED_WORDS, language).card.unavailable}
          </span>
        )}
      </span>
    </>
  );
  if (item.savedStatus !== "available") {
    return (
      <Card as="li" className="saved-card">
        {body}
      </Card>
    );
  }
  return (
    <li>
      <Link
        className="ui-card saved-card saved-card-link"
        href={addressInLanguage(language, `/competitions/${item.institutionSlug}/${item.slug}`)}
      >
        {body}
      </Link>
    </li>
  );
}
