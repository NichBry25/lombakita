import { DashboardPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function AdminLoading() {
  return <DashboardPageSkeleton label={loadingNamePairOf("platformOperations")} />;
}
