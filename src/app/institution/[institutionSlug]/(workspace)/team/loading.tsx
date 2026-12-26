import { TablePageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function InstitutionTeamLoading() {
  return (
    <TablePageSkeleton
      label={loadingNamePairOf("institutionMembers")}
      columns={5}
      withFilters={false}
      tileHeader={{ backArrow: true }}
    />
  );
}
