import { ListPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

// A card list, not a table, and no filter row on this surface. The queue is one competition's
// proofs in full.
export default function CompetitionPaymentsLoading() {
  return (
    <ListPageSkeleton
      label={loadingNamePairOf("paymentVerification")}
      cards={4}
      withFilters={false}
    />
  );
}
