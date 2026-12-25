import { AuthPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function MfaEnrollLoading() {
  return <AuthPageSkeleton label={loadingNamePairOf("twoStepEnrolment")} fields={8} />;
}
