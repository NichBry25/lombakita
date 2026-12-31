import { FROZEN_LIST_PATH } from "@/app/admin/host-checks/queue-sections";
import { LinkCard } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { MODERATION_WORDS } from "@/lib/language/words/moderation-words";
import { STAFF_FRAME_WORDS } from "@/lib/language/words/staff-frame-words";
import type { StillFrozenCompetition } from "@/server/competitions/competition-report-service";

const frozenListHrefOf = (institutionSlug: string): string =>
  `${FROZEN_LIST_PATH}?${new URLSearchParams({ institusi: institutionSlug })}`;

// The competitions that stay frozen after their institution is restored. With none it shows nothing.
export function StillFrozenCompetitions({
  competitions,
  language,
}: {
  competitions: StillFrozenCompetition[];
  language: AppLanguage;
}) {
  if (competitions.length === 0) return null;
  const words = wordsIn(MODERATION_WORDS, language).stillFrozen;
  const { frozenLead } = wordsIn(STAFF_FRAME_WORDS, language).deadline;

  return (
    <section className="content-section" aria-labelledby="still-frozen-heading">
      <div className="section-heading">
        <div>
          <h2 id="still-frozen-heading">{words.heading}</h2>
          <p>{words.sentence}</p>
        </div>
      </div>
      <ul className="record-list">
        {competitions.map((competition) => (
          <LinkCard
            key={competition.competitionId}
            as="li"
            href={frozenListHrefOf(competition.institutionSlug)}
            title={competition.title}
          >
            <span className="record-meta">
              {shownStoredText(competition.institutionDisplayName, language)}
            </span>
            <span className="record-meta">
              {frozenLead}
              <LocalDate value={competition.frozenAt} format="shortDate" />
            </span>
          </LinkCard>
        ))}
      </ul>
    </section>
  );
}
