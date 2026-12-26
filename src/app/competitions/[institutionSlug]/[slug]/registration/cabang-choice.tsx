import { ButtonLink, Card } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { getCompetitionParticipationStateLabel } from "@/lib/competitions/competition-participation";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { REGISTRATION_PAGE_WORDS } from "@/lib/language/words/registration-page-words";
import type { RepostCategoryView } from "@/server/reposts/repost-public-read";

const hasClosed = (cabang: RepostCategoryView, now: Date): boolean => {
  const close = cabang.registrationEndAt;
  return close !== null && close.getTime() < now.getTime();
};

const closedBadgeTextOf = (
  cabang: RepostCategoryView,
  now: Date,
  language: AppLanguage,
): string | null => {
  if (cabang.cancelledAt !== null) {
    return getCompetitionParticipationStateLabel("cancelled", language);
  }
  if (hasClosed(cabang, now)) return wordsIn(COMPETITION_PAGE_WORDS, language).registrationClosed;
  return null;
};

function CabangChoiceCard({
  cabang,
  registrationPath,
  now,
  language,
}: {
  cabang: RepostCategoryView;
  registrationPath: string;
  now: Date;
  language: AppLanguage;
}) {
  const words = wordsIn(REGISTRATION_PAGE_WORDS, language);
  const pageWords = wordsIn(COMPETITION_PAGE_WORDS, language);
  const modeText = cabang.mode
    ? getCompetitionModeLabel(cabang.mode, language)
    : pageWords.notStated;
  const closeWord = hasClosed(cabang, now)
    ? pageWords.registrationClosed
    : pageWords.registrationCloses;
  const badgeText = closedBadgeTextOf(cabang, now, language);
  return (
    <Card as="li" className="content-section stack-md">
      <div className="ui-link-card-main">
        <span className="record-row-title">{cabang.title}</span>
        <span className="record-meta">
          {cabang.registrationEndAt ? (
            <>
              {`${modeText} · ${closeWord} `}
              <LocalDate value={cabang.registrationEndAt} format="longDateTime" />
            </>
          ) : (
            `${modeText} · ${words.closeDateNotStated}`
          )}
        </span>
      </div>
      <div className="cluster">
        {badgeText ? (
          <span className="status-badge" data-status="closed">
            {badgeText}
          </span>
        ) : null}
        <ButtonLink
          href={`${registrationPath}?cabang=${encodeURIComponent(cabang.id)}`}
          variant="outline"
          size="sm"
          aria-label={words.chooseBranchName(cabang.title)}
        >
          {words.chooseBranch}
        </ButtonLink>
      </div>
    </Card>
  );
}

// Each cabang is entered on its own page of the same address, so a candidate can come back and
// enter another.
export function CabangChoiceList({
  cabang,
  registrationPath,
  now,
  language,
}: {
  cabang: RepostCategoryView[];
  registrationPath: string;
  now: Date;
  language: AppLanguage;
}) {
  return (
    <ul className="record-list">
      {cabang.map((entry) => (
        <CabangChoiceCard
          key={entry.id}
          cabang={entry}
          registrationPath={registrationPath}
          now={now}
          language={language}
        />
      ))}
    </ul>
  );
}
