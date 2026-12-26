import { AuthPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function VerifyRoleLoading() {
  return <AuthPageSkeleton label={loadingNamePairOf("roleVerification")} fields={5} />;
}
