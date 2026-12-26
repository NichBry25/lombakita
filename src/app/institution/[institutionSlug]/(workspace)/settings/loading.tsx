import { FormPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function InstitutionSettingsLoading() {
  return (
    <FormPageSkeleton
      label={loadingNamePairOf("institutionSettings")}
      fields={5}
      className="institution-form-page"
      tileHeader={{}}
    />
  );
}
