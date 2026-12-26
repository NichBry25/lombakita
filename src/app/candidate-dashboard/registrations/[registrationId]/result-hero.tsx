import { Icon } from "@/components/ui";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { CANDIDATE_DASHBOARD_WORDS } from "@/lib/language/words/candidate-dashboard-words";
import { HELD_REGISTRATION_WORDS } from "@/lib/language/words/held-registration-words";

// A result that ends in a number, such as Juara 1, shows that number in the accent colour.
function ResultLabel({ label }: { label: string }) {
  const match = /^(.*\S)\s+(\d+)$/.exec(label);
  if (!match) return <>{label}</>;
  return (
    <>
      {match[1]} <span className="result-hero-rank">{match[2]}</span>
    </>
  );
}

/** The published result of one registration, with the organizer's notes when there are any. */
export function ResultHero({
  resultLabel,
  resultNotes,
  language,
}: {
  resultLabel: string;
  resultNotes: string | null;
  language: AppLanguage;
}) {
  const { resultLead } = wordsIn(CANDIDATE_DASHBOARD_WORDS, language).results;
  const { organizerNotes } = wordsIn(HELD_REGISTRATION_WORDS, language);
  return (
    <section className="result-hero brand-band" data-has-notes={resultNotes ? true : undefined}>
      <div className="result-hero-main">
        <span className="result-hero-icon" aria-hidden="true">
          <Icon name="trophy" size="xl" />
        </span>
        <div className="stack-xs">
          <p className="result-hero-caption">{resultLead}</p>
          <p className="result-hero-label">
            <ResultLabel label={resultLabel} />
          </p>
        </div>
      </div>

      {resultNotes ? (
        <div className="result-hero-notes">
          <p className="result-hero-caption">{organizerNotes}</p>
          <p className="result-notes">{resultNotes}</p>
        </div>
      ) : null}
    </section>
  );
}
