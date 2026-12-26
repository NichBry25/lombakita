import { TablePageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function AuditLogLoading() {
  return (
    <TablePageSkeleton
      label={loadingNamePairOf("auditLog")}
      rows={8}
      columns={5}
      tileHeader={{ backArrow: true, subLine: true }}
    />
  );
}
