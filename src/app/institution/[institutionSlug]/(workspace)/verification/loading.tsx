import { FormPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function InstitutionVerificationLoading() {
  return (
    <FormPageSkeleton
      label={loadingNamePairOf("institutionVerification")}
      fields={4}
      className="institution-verification-page"
      tileHeader={{ backArrow: true, subLine: true }}
    />
  );
}
