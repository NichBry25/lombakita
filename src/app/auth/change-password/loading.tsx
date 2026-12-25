import { AuthPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function ChangePasswordLoading() {
  return <AuthPageSkeleton label={loadingNamePairOf("changePasswordPage")} fields={3} />;
}
