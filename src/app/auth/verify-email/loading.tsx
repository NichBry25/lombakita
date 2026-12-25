import { AuthPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function VerifyEmailLoading() {
  return <AuthPageSkeleton label={loadingNamePairOf("emailVerification")} variant="state" />;
}
