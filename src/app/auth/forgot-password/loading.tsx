import { AuthPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function ForgotPasswordLoading() {
  return <AuthPageSkeleton label={loadingNamePairOf("forgotPasswordPage")} fields={1} />;
}
