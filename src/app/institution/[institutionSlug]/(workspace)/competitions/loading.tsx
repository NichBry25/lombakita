import { ListPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function InstitutionCompetitionsLoading() {
  return <ListPageSkeleton label={loadingNamePairOf("institutionCompetitions")} />;
}
