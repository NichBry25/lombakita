import { AuthPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function AuthLoading() {
  return <AuthPageSkeleton label={loadingNamePairOf("auth")} fields={1} />;
}
