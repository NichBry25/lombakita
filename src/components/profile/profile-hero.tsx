import { IdentityBanner } from "@/components/media/identity-banner";
import { ButtonLink, Icon, IconButtonLink, type IconName } from "@/components/ui";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PROFILE_WORDS } from "@/lib/language/words/profile-words";

// Renders a validated http(s) URL as its bare host for compact display.
function displayUrl(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

type ProfileHeroProps = {
  displayName: string;
  username: string;
  bio: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  affiliation: string | null;
  location: string | null;
  websiteUrl: string | null;
  candidateVerified: boolean;
  trustedRecruiter: boolean;
  // Present only while the resume is public and downloadable. No resume, no icon.
  resumeDownloadUrl: string | null;
  // Owner page only: the account email and the link to the editor.
  email?: string;
  editHref?: string;
  language: AppLanguage;
};

function HeroFact({ icon, children }: { icon: IconName; children: React.ReactNode }) {
  return (
    <li>
      <Icon name={icon} aria-hidden="true" />
      <span>{children}</span>
    </li>
  );
}

/** The top card of a user profile: cover, photo, name with its chips, handle, bio and the facts. */
export function ProfileHero({
  displayName,
  username,
  bio,
  avatarUrl,
  bannerUrl,
  affiliation,
  location,
  websiteUrl,
  candidateVerified,
  trustedRecruiter,
  resumeDownloadUrl,
  email,
  editHref,
  language,
}: ProfileHeroProps) {
  const words = wordsIn(PROFILE_WORDS, language);
  const hasFacts = Boolean(affiliation || location || websiteUrl || email);

  return (
    <article className="pf-card profile-hero">
      <IdentityBanner bannerUrl={bannerUrl} />
      <div className="profile-hero-body">
        {editHref ? (
          <span className="profile-hero-edit">
            <IconButtonLink
              href={editHref}
              icon="edit"
              label={words.editLinkName}
              variant="outline"
            />
          </span>
        ) : null}
        <div className="profile-hero-main">
          <span className="pf-avatar">
            {avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatarUrl} alt="" />
            ) : (
              <Icon name="user" size="xl" aria-hidden="true" />
            )}
          </span>
          <div className="profile-hero-name-row">
            <h1 className="pf-name">{displayName}</h1>
            {candidateVerified ? (
              <span className="status-badge" data-status="verified">
                <Icon name="check" size="sm" aria-hidden="true" />
                {words.candidateVerifiedBadge}
              </span>
            ) : null}
            {trustedRecruiter ? (
              <span className="status-badge" data-status="verified">
                <Icon name="check" size="sm" aria-hidden="true" />
                {words.trustedRecruiterBadge}
              </span>
            ) : null}
          </div>
          <p className="profile-hero-handle">
            <span className="pf-handle">@{username}</span>
            {resumeDownloadUrl ? (
              <ButtonLink
                href={resumeDownloadUrl}
                variant="link"
                size="sm"
                leadingIcon={<Icon name="download" size="sm" aria-hidden="true" />}
                aria-label={words.resumeLinkName}
                className="profile-hero-resume"
                target="_blank"
                rel="noopener noreferrer"
                prefetch={false}
              >
                {words.resumeLinkText}
              </ButtonLink>
            ) : null}
          </p>
          {bio ? <p className="pf-headline">{bio}</p> : null}
        </div>
        {hasFacts ? (
          <ul className="profile-hero-facts">
            {affiliation ? <HeroFact icon="building">{affiliation}</HeroFact> : null}
            {location ? <HeroFact icon="pin">{location}</HeroFact> : null}
            {websiteUrl ? (
              <HeroFact icon="globe">
                <a href={websiteUrl} target="_blank" rel="noopener noreferrer">
                  {displayUrl(websiteUrl)}
                </a>
              </HeroFact>
            ) : null}
            {email ? <HeroFact icon="mail">{email}</HeroFact> : null}
          </ul>
        ) : null}
      </div>
    </article>
  );
}
