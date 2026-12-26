import { redirect } from "next/navigation";
import { sessionHasRole } from "@/lib/access/roles";
import { wordsIn } from "@/lib/language/words";
import { PROFILE_EDIT_WORDS } from "@/lib/language/words/profile-edit-words";
import { PROFILE_WORDS } from "@/lib/language/words/profile-words";
import { getCurrentSession } from "@/server/auth/session";
import { getCandidateProfile } from "@/server/candidate/candidate-profile-service";
import { readRequestLanguage } from "@/server/language/request-language";
import { getOwnerProfile } from "@/server/user-profile/profile-service";
import { HeaderPictureTile, TileHeader } from "@/components/ui";
import type { PersonalDataValues } from "./personal-data-card";
import { ProfileEditShell } from "./profile-edit-shell";

// The picture of the title tile is drawn from this text, so it does not change with the language.
const TILE_SEED_TEXT = PROFILE_WORDS.id.editLinkName;

// The private fields are offered only to an account that may save them: one that holds the
// candidate role and has its candidate details.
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
  const language = await readRequestLanguage();
  const pageTitle = wordsIn(PROFILE_WORDS, language).editLinkName;
  const { pageSubLine } = wordsIn(PROFILE_EDIT_WORDS, language);

  return (
    <main className="page-shell app-page card-stack-page profile-edit-page">
      <TileHeader
        tile={<HeaderPictureTile pictureUrl={avatarUrl} motifSeedText={TILE_SEED_TEXT} />}
        title={pageTitle}
        subLine={pageSubLine}
      />
      <ProfileEditShell
        profile={profile}
        expectedUserId={session.user.id}
        personalData={personalData}
      />
    </main>
  );
}
