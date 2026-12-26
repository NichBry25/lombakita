import { TablePageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function AdminModerationLoading() {
  return <TablePageSkeleton label={loadingNamePairOf("moderation")} />;
}
