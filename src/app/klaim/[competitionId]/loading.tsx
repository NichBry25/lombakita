import { TablePageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function Loading() {
  return <TablePageSkeleton label={loadingNamePairOf("repostClaim")} withFilters={false} />;
}
