import { FormPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function Loading() {
  return <FormPageSkeleton label={loadingNamePairOf("repostForm")} fields={8} />;
}
