import { FormPageSkeleton } from "@/components/ui";

export default function InstitutionVerificationLoading() {
  return (
    <FormPageSkeleton
      label="Memuat verifikasi institusi"
      fields={4}
      className="institution-verification-page"
      tileHeader={{ backArrow: true, subLine: true }}
    />
  );
}
