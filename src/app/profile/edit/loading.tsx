import { FormPageSkeleton } from "@/components/ui";

export default function ProfileEditLoading() {
  return (
    <FormPageSkeleton
      label="Memuat editor profil"
      fields={6}
      className="profile-edit-page"
      tileHeader={{ subLine: true }}
    />
  );
}
