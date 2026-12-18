import { COMPETITION_GUIDELINES } from "@/lib/competitions/competition-guidelines";

export const COMPETITION_GUIDELINES_INTRO =
  "Setiap lomba yang tayang di Lombakita harus memenuhi pedoman berikut. Staf memakai pedoman ini saat memeriksa lomba pertama penyelenggara dan saat menindaklanjuti laporan.";

export function CompetitionGuidelinesList() {
  return (
    <ol className="document-list prose-list">
      {COMPETITION_GUIDELINES.map((guideline) => (
        <li key={guideline.code}>{guideline.text}</li>
      ))}
    </ol>
  );
}
