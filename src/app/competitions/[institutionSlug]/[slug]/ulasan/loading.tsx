import { ListPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function CompetitionReviewsLoading() {
  return <ListPageSkeleton label={loadingNamePairOf("reviews")} withFilters={false} />;
}
