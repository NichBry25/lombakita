import Link from "next/link";
import { COMPETITION_GUIDELINES } from "@/lib/competitions/competition-guidelines";
import { CompetitionGuidelinesList } from "@/components/competitions/competition-guidelines-list";

// The guidelines on step 5 of the editor, folded behind their count so the step stays short. The
// line under the heading says what they are without the list.
export function CompetitionGuidelinesCard() {
  return (
    <section className="content-section stack-md" aria-labelledby="competition-guidelines-heading">
      <details className="guidelines-fold">
        <summary>
          <h2 id="competition-guidelines-heading" className="section-title">
            Pedoman kompetisi
          </h2>
          <span className="guidelines-fold-count">{`${COMPETITION_GUIDELINES.length} pedoman`}</span>
        </summary>
        <CompetitionGuidelinesList />
      </details>
      <p>
        Wajib dipenuhi setiap kompetisi. Staf memakainya saat memeriksa kompetisi pertama Anda dan
        saat menindaklanjuti laporan.
      </p>
      <p>
        <Link href="/panduan#pedoman">Baca panduan lengkap</Link>
      </p>
    </section>
  );
}
