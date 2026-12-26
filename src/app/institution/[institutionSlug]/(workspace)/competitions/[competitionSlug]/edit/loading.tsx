import { FormPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function CompetitionEditLoading() {
  return <FormPageSkeleton label={loadingNamePairOf("competitionEditor")} fields={6} />;
}
