import { DashboardPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function RecruiterDashboardLoading() {
  return <DashboardPageSkeleton label={loadingNamePairOf("organizerDashboard")} />;
}
