import Link from "next/link";
import { Panel } from "@/components/ui";
import {
  COMPETITION_GUIDELINES_INTRO,
  CompetitionGuidelinesList,
} from "@/components/competitions/competition-guidelines-list";

export function CompetitionGuidelinesPanel() {
  return (
    <Panel as="section" className="stack-sm" aria-labelledby="competition-guidelines-heading">
      <h3 id="competition-guidelines-heading">Pedoman kompetisi</h3>
      <p>{COMPETITION_GUIDELINES_INTRO}</p>
      <CompetitionGuidelinesList />
      <p>
        <Link href="/panduan#pedoman">Baca panduan lengkap</Link>
      </p>
    </Panel>
  );
}
