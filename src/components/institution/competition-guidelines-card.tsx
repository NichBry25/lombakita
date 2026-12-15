import Link from "next/link";

export const COMPETITION_GUIDELINES_SHORT_LINE =
  "Wajib dipenuhi setiap kompetisi. Staf memakainya saat memeriksa kompetisi pertama Anda dan saat menindaklanjuti laporan.";

// The guidelines on step 5 of the editor: one line and the way to the full guide, so the step
// stays about filling in the competition.
export function CompetitionGuidelinesCard() {
  return (
    <section className="content-section stack-sm" aria-labelledby="competition-guidelines-heading">
      <h2 id="competition-guidelines-heading" className="section-title">
        Pedoman kompetisi
      </h2>
      <p>
        {COMPETITION_GUIDELINES_SHORT_LINE}{" "}
        <Link href="/panduan#pedoman">Baca panduan lengkap</Link>.
      </p>
    </section>
  );
}
