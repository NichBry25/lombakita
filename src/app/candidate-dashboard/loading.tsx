import { DashboardPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function CandidateDashboardLoading() {
  return <DashboardPageSkeleton label={loadingNamePairOf("candidateDashboard")} sections={3} />;
}
