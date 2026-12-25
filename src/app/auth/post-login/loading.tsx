import { PageShellSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function PostLoginLoading() {
  return <PageShellSkeleton label={loadingNamePairOf("redirecting")} />;
}
