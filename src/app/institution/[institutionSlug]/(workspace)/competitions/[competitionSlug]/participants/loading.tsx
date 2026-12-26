import { TablePageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function ParticipantsLoading() {
  return <TablePageSkeleton label={loadingNamePairOf("participants")} rows={8} columns={5} />;
}
