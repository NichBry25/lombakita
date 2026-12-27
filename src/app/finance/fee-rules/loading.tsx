import { TablePageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function FinanceFeeRulesLoading() {
  return <TablePageSkeleton label={loadingNamePairOf("feeRules")} />;
}
