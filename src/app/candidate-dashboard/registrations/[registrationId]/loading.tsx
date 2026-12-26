import { DetailPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function RegistrationDetailLoading() {
  return <DetailPageSkeleton label={loadingNamePairOf("registration")} />;
}
