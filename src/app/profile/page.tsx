import { redirect } from "next/navigation";
import { getCurrentSession } from "@/server/auth/session";
import { readRequestLanguage } from "@/server/language/request-language";
import { getOwnerProfile } from "@/server/user-profile/profile-service";
import type { ProfileFieldValue } from "@/server/user-profile/profile-core";
import { deriveProfileHeader } from "@/server/user-profile/profile-collections-core";
import { ProfileDetailSections } from "@/components/profile/profile-detail-sections";
import { ProfileHero } from "@/components/profile/profile-hero";

// Extracts a set value, or null when the field is empty.
function populatedValue<T>(field: ProfileFieldValue<T>): T | null {
  return field.status === "populated" ? field.value : null;
}

export default async function OwnerProfilePage() {
  const session = await getCurrentSession();

  if (!session?.user?.id) {
    redirect("/auth/login?callbackUrl=/profile");
  }

  const profile = await getOwnerProfile(session.user.id);

  const displayName = populatedValue(profile.displayName) ?? `@${profile.username}`;
  const { affiliation, websiteUrl } = deriveProfileHeader(profile.collections);

  // The download shows only while the resume is public, as visitors see it.
  const publicResumeUrl = profile.resume?.isPublic ? (profile.resume.downloadUrl ?? null) : null;
  const language = await readRequestLanguage();

  return (
    <main className="page-shell app-page pf-page">
      <ProfileHero
        displayName={displayName}
        username={profile.username}
        bio={populatedValue(profile.bio)}
        avatarUrl={populatedValue(profile.avatarUrl)}
        bannerUrl={populatedValue(profile.bannerUrl)}
        affiliation={affiliation}
        location={populatedValue(profile.location)}
        websiteUrl={websiteUrl}
        candidateVerified={profile.candidateVerified}
        trustedRecruiter={profile.trustedRecruiter}
        resumeDownloadUrl={publicResumeUrl}
        email={profile.email}
        editHref="/profile/edit"
        language={language}
      />
      <ProfileDetailSections
        collections={profile.collections}
        variant="owner"
        language={language}
      />
    </main>
  );
}
