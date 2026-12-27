import { ListPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function Loading() {
  return <ListPageSkeleton label={loadingNamePairOf("financeOperations")} withFilters={false} />;
}
