import { DetailPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function CompetitionManageLoading() {
  return <DetailPageSkeleton label={loadingNamePairOf("organizerCompetition")} />;
}
