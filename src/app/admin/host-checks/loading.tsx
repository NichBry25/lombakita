import { TablePageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function AdminHostChecksLoading() {
  return <TablePageSkeleton label={loadingNamePairOf("organizerChecks")} />;
}
