import Link from "next/link";
import { Panel } from "@/components/ui";
import { COMPETITION_GUIDELINES_SHORT_LINE } from "@/components/institution/competition-guidelines-card";

// The guidelines on the organizer's competition page: one line and the way to the full guide.
// The list itself lives on the guide page, so this page stays about editing.
export function CompetitionGuidelinesPanel() {
  return (
    <Panel as="section" className="stack-sm" aria-labelledby="competition-guidelines-heading">
      <h3 id="competition-guidelines-heading">Pedoman kompetisi</h3>
      <p>
        {COMPETITION_GUIDELINES_SHORT_LINE}{" "}
        <Link href="/panduan#pedoman">Baca panduan lengkap</Link>.
      </p>
    </Panel>
  );
}
