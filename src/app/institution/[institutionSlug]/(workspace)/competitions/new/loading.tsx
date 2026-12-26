import { FormPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function CompetitionCreateLoading() {
  return <FormPageSkeleton label={loadingNamePairOf("competitionForm")} fields={6} />;
}
