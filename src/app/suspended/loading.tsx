import { PageShellSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function SuspendedLoading() {
  return <PageShellSkeleton label={loadingNamePairOf("page")} />;
}
