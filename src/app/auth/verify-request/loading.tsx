import { AuthPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function VerifyRequestLoading() {
  return <AuthPageSkeleton label={loadingNamePairOf("verificationRequest")} variant="state" />;
}
