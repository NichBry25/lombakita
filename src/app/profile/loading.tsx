import { DetailPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function ProfileLoading() {
  return <DetailPageSkeleton label={loadingNamePairOf("profile")} />;
}
