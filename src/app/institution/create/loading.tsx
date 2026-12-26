import { FormPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function InstitutionCreateLoading() {
  return <FormPageSkeleton label={loadingNamePairOf("institutionForm")} fields={4} />;
}
