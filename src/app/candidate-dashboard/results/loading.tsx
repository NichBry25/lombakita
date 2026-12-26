import { ListPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function CandidateResultsLoading() {
  return <ListPageSkeleton label={loadingNamePairOf("results")} withFilters={false} />;
}
