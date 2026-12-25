import { AuthPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function ResetPasswordLoading() {
  return <AuthPageSkeleton label={loadingNamePairOf("newPasswordPage")} fields={2} />;
}
