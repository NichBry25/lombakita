import { TablePageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function InboxLoading() {
  return (
    <TablePageSkeleton
      label={loadingNamePairOf("inbox")}
      rows={6}
      columns={3}
      withFilters={false}
    />
  );
}
