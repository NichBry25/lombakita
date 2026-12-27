import { DetailPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function Loading() {
  return <DetailPageSkeleton label={loadingNamePairOf("paymentDetail")} withRail={false} />;
}
