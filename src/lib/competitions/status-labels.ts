// Labels for the competition lifecycle status, shared by every surface that shows a status to an
// organizer or an operator: the organizer dashboard, the institution competition list and editor,
// and the institution competition detail page.
import type { CompetitionStatus } from "@/server/db/schema";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { ORGANIZER_DASHBOARD_WORDS } from "@/lib/language/words/organizer-dashboard-words";
import { formatDisplayToken } from "@/lib/text/capitalize";

export const COMPETITION_STATUS_LABELS: Record<CompetitionStatus, string> =
  ORGANIZER_DASHBOARD_WORDS.id.competitionStatuses;

export type CompetitionHeaderPillTone = "cancelled" | "open" | "awaiting";

export const getCompetitionHeaderPillTone = (competition: {
  status: string;
  isCancelled: boolean;
}): CompetitionHeaderPillTone => {
  if (competition.isCancelled) return "cancelled";
  if (competition.status === "published") return "open";
  return "awaiting";
};

// Resolve a stored status to its label, falling back to the raw value for any unrecognized string.
export const getCompetitionStatusLabel = (
  value: string | null | undefined,
  language: AppLanguage,
): string => {
  if (!value) return "";
  const labels = wordsIn(ORGANIZER_DASHBOARD_WORDS, language).competitionStatuses;
  return labels[value as CompetitionStatus] ?? formatDisplayToken(value);
};
