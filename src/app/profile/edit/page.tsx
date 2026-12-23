import { redirect } from "next/navigation";
import { sessionHasRole } from "@/lib/access/roles";
import { getCurrentSession } from "@/server/auth/session";
import { getCandidateProfile } from "@/server/candidate/candidate-profile-service";
import { getOwnerProfile } from "@/server/user-profile/profile-service";
import { TileHeader } from "@/components/ui";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import type { PersonalDataValues } from "./personal-data-card";
import { ProfileEditShell } from "./profile-edit-shell";

// The private fields are offered only to an account that may save them: one that holds the
// candidate role and has its candidate details.
const PAGE_TITLE = "Edit profil";

const readPersonalData = async (
  userId: string,
  holdsCandidateRole: boolean,
): Promise<PersonalDataValues | null> => {
  if (!holdsCandidateRole) return null;
  const candidateProfile = await getCandidateProfile(userId);
  if (!candidateProfile) return null;
  return {
    fullName: candidateProfile.fullName,
    phoneNumber: candidateProfile.phoneNumber,
    occupation: candidateProfile.occupation,
    dateOfBirth: candidateProfile.dateOfBirth,
  };
};

export default async function ProfileEditPage() {
  const session = await getCurrentSession();

  if (!session?.user?.id) {
    redirect("/auth/login?callbackUrl=/profile/edit");
  }

  const holdsCandidateRole = sessionHasRole(
    session.user.role,
    session.user.verifiedRoles,
    "candidate",
  );
  const [profile, personalData] = await Promise.all([
    getOwnerProfile(session.user.id),
    readPersonalData(session.user.id, holdsCandidateRole),
  ]);

  const avatarUrl = profile.avatarUrl.status === "populated" ? profile.avatarUrl.value : null;

  return (
    <main className="page-shell app-page card-stack-page profile-edit-page">
      <TileHeader
        tile={<InstitutionLogoTile logoUrl={avatarUrl} headerTileSeed={PAGE_TITLE} />}
        title={PAGE_TITLE}
        subLine="Perbarui identitas publik dan detail peran Anda. Bidang yang terkunci membutuhkan verifikasi peran terkait."
      />
      <ProfileEditShell
        profile={profile}
        expectedUserId={session.user.id}
        personalData={personalData}
      />
    </main>
  );
}
