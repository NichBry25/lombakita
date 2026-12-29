import Link from "next/link";
import {
  daysFromToday,
  countdownLabelOf,
  isNearDeadline,
} from "@/app/candidate-dashboard/dashboard-dates";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import { Card } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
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

function CloseLine({
  closesAt,
  now,
  language,
}: {
  closesAt: Date | null;
  now: Date;
  language: AppLanguage;
}) {
  const words = wordsIn(SAVED_WORDS, language).card;
  if (closesAt === null) {
    const { noActiveDeadline } = wordsIn(CANDIDATE_DASHBOARD_WORDS, language).days;
    return <span className="record-meta">{noActiveDeadline}</span>;
  }
  if (closesAt <= now) {
    return (
      <span className="record-meta">
        {words.closedLead} <LocalDate value={closesAt} format="shortDate" />{" "}
        <span
          className="status-badge"
          data-status={getCompetitionPhaseBadgeStatus("registration_closed")}
        >
          {getCompetitionPhaseLabel("registration_closed", language)}
        </span>
      </span>
    );
  }
  const days = daysFromToday(closesAt, now);
  return (
    <span className="record-meta">
      {words.closesLead} <LocalDate value={closesAt} format="shortDate" />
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
          <CloseLine closesAt={item.registrationEndAt} now={now} language={language} />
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
