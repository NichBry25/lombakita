import { DetailPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function ParticipantReviewLoading() {
  return <DetailPageSkeleton label={loadingNamePairOf("participantDetails")} withRail={false} />;
}
