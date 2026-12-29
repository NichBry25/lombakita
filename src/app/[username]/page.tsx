import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ProfileHero } from "@/components/profile/profile-hero";
import { ProfileDetailSections } from "@/components/profile/profile-detail-sections";
import { getCurrentSession } from "@/server/auth/session";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import { wordsIn } from "@/lib/language/words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { readRequestLanguage } from "@/server/language/request-language";
import { deriveProfileHeader } from "@/server/user-profile/profile-collections-core";
import { getPublicProfile, isUsernameOwnedBy } from "@/server/user-profile/profile-service";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  const profile = await getPublicProfile(username);
  const language = await readRequestLanguage();
  const titleWords = wordsIn(PAGE_TITLE_WORDS, language);
  if (!profile) {
    return { title: titleWords.notFoundTitle };
  }
  const name = shownStoredText(profile.displayName ?? `@${profile.username}`, language);
  return {
    title: `${name} · Lombakita`,
    description: profile.bio ?? titleWords.profileDescription(name),
  };
}

export default async function PublicProfilePage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;

  // If the current user is the owner of this username, redirect server-side
  // to /profile. This must be a server-side redirect — no client-side flash of public view.
  const session = await getCurrentSession();
  if (session?.user?.id) {
    const isOwner = await isUsernameOwnedBy(username, session.user.id);
    if (isOwner) {
      redirect("/profile");
    }
  }

  const profile = await getPublicProfile(username);
  if (!profile) notFound();

  const { affiliation, websiteUrl } = deriveProfileHeader(profile.collections);
  const language = await readRequestLanguage();
  const displayName = shownStoredText(profile.displayName ?? `@${profile.username}`, language);

  return (
    <main className="page-shell app-page pf-page">
      <ProfileHero
        displayName={displayName}
        username={profile.username}
        bio={profile.bio}
        avatarUrl={profile.avatarUrl}
        bannerUrl={profile.bannerUrl}
        affiliation={affiliation}
        location={profile.location}
        websiteUrl={websiteUrl}
        candidateVerified={profile.candidateVerified}
        trustedRecruiter={profile.trustedRecruiter}
        resumeDownloadUrl={profile.resume?.downloadUrl ?? null}
        language={language}
      />
      <ProfileDetailSections
        collections={profile.collections}
        variant="public"
        language={language}
      />
    </main>
  );
}
