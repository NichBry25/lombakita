import { TablePageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function AdminVerificationLoading() {
  return <TablePageSkeleton label={loadingNamePairOf("verificationQueue")} />;
}
