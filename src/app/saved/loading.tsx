import { ListPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function SavedLoading() {
  return <ListPageSkeleton label={loadingNamePairOf("savedCompetitions")} withFilters={false} />;
}
