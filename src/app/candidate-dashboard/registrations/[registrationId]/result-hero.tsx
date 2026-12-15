import { Icon } from "@/components/ui";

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
}: {
  resultLabel: string;
  resultNotes: string | null;
}) {
  return (
    <section className="result-hero brand-band" data-has-notes={resultNotes ? true : undefined}>
      <div className="result-hero-main">
        <span className="result-hero-icon" aria-hidden="true">
          <Icon name="trophy" size="xl" />
        </span>
        <div className="stack-xs">
          <p className="result-hero-caption">Hasil</p>
          <p className="result-hero-label">
            <ResultLabel label={resultLabel} />
          </p>
        </div>
      </div>

      {resultNotes ? (
        <div className="result-hero-notes">
          <p className="result-hero-caption">Catatan penyelenggara</p>
          <span className="result-hero-quote" aria-hidden="true">
            “
          </span>
          <p className="result-notes">{resultNotes}</p>
        </div>
      ) : null}
    </section>
  );
}
