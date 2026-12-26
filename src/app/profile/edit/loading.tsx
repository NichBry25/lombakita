import { FormPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function ProfileEditLoading() {
  return (
    <FormPageSkeleton
      label={loadingNamePairOf("profileEditor")}
      fields={6}
      className="profile-edit-page"
      tileHeader={{ subLine: true }}
    />
  );
}
