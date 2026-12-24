import { TablePageSkeleton } from "@/components/ui";

export default function InstitutionTeamLoading() {
  return (
    <TablePageSkeleton
      label="Memuat anggota institusi"
      columns={5}
      withFilters={false}
      tileHeader={{ backArrow: true }}
    />
  );
}
