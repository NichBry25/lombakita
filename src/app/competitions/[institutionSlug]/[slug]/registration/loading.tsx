import { FormPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function RegistrationLoading() {
  return <FormPageSkeleton label={loadingNamePairOf("registrationForm")} fields={4} />;
}
