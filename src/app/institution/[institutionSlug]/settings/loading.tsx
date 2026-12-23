import { FormPageSkeleton } from "@/components/ui";

export default function InstitutionSettingsLoading() {
  return (
    <FormPageSkeleton
      label="Memuat pengaturan institusi"
      fields={5}
      className="institution-form-page"
      tileHeader={{}}
    />
  );
}
