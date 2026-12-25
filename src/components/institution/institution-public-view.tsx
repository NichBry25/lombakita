import type { ReactNode } from "react";
import { EmptyState, Feedback, Icon, type IconName } from "@/components/ui";
import {
  CompetitionCard,
  type CompetitionCardItem,
} from "@/components/competitions/competition-card";
import { IdentityBanner } from "@/components/media/identity-banner";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_LIST_WORDS } from "@/lib/language/words/competition-list-words";
import { ORGANIZER_PUBLIC_WORDS } from "@/lib/language/words/organizer-public-words";
import { formatDisplayToken } from "@/lib/text/capitalize";
import type { PublicInstitution } from "@/server/institution-workspace/institution-public-service";

// Renders a validated http(s) URL as its bare host for compact display.
function displayUrl(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const SOCIAL_ICONS: Partial<Record<string, IconName>> = {
  website: "globe",
  instagram: "instagram",
};

const SOCIAL_LABELS: Record<string, string> = {
  website: "Website",
  linkedin: "LinkedIn",
  instagram: "Instagram",
  x: "X",
  github: "GitHub",
};

// The organizer's public face: who they are, what they are running, and how to reach them. Shares
// the profile card's banner/avatar geometry so a person and an organization read as the same kind
// of page.
export function InstitutionPublicView({
  institution,
  competitions,
  listingControls,
  listingPagination,
  clearFiltersHref,
  language,
}: {
  institution: PublicInstitution;
  // One page of the organizer's competitions, as the listing's address asks for it.
  competitions: CompetitionCardItem[];
  // The search box and the filter row above the cards, and the page links under them.
  listingControls?: ReactNode;
  listingPagination?: ReactNode;
  // Set while a search term or a filter narrows the list: where the empty state's link clears them.
  clearFiltersHref?: string;
  language: AppLanguage;
}) {
  const words = wordsIn(ORGANIZER_PUBLIC_WORDS, language);
  const listWords = wordsIn(COMPETITION_LIST_WORDS, language);
  const typeLabel = words.institutionTypes[institution.institutionType] ?? null;
  const { contactDisclosure } = institution;

  // The notice states exist to SAY something, so they keep the section alive even when the contact
  // fields themselves were nulled on the server — otherwise the members-only notice would be
  // dropped for an institution whose only public detail is a social link, and the preview notice
  // would never render at all.
  const showContactSection =
    contactDisclosure.kind === "members_only" ||
    contactDisclosure.kind === "preview_hidden" ||
    Boolean(
      institution.contactName ||
      institution.contactEmail ||
      institution.contactPhone ||
      institution.socialLinks.length > 0,
    );

  return (
    <main className="page-shell app-page pf-page">
      <article className="pf-card">
        <IdentityBanner bannerUrl={institution.bannerUrl} />

        <div className="pf-identity">
          <div className="pf-identity-head">
            <span className="pf-avatar">
              {institution.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={institution.logoUrl} alt="" />
              ) : (
                <Icon name="building" size="xl" aria-hidden="true" />
              )}
            </span>
          </div>

          <div className="pf-name-block">
            <h1 className="pf-name">{institution.name}</h1>
            <p className="pf-handle">@{institution.slug}</p>

            {institution.description && <p className="pf-headline">{institution.description}</p>}

            <div className="pf-meta">
              {typeLabel && (
                <span className="pf-meta-item">
                  <Icon name="building" size="sm" className="pf-meta-icon" />
                  {typeLabel}
                </span>
              )}
            </div>

            {institution.websiteUrl && (
              <a
                className="pf-website"
                href={institution.websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="link" size="sm" aria-hidden="true" />
                {displayUrl(institution.websiteUrl)}
              </a>
            )}

            {institution.isVerified && (
              <div className="pf-badges">
                <span className="status-badge" data-status="verified">
                  <Icon name="check" size="sm" aria-hidden="true" />
                  {words.verifiedBadge}
                </span>
              </div>
            )}
          </div>
        </div>
      </article>

      {institution.about && (
        <section className="content-section">
          <div className="section-heading">
            <div>
              <h2>{words.aboutHeading(institution.name)}</h2>
            </div>
          </div>
          <p className="detail-description">{institution.about}</p>
        </section>
      )}

      <section className="content-section stack-lg">
        <div className="section-heading">
          <div>
            <h2>{words.competitionsHeading}</h2>
          </div>
        </div>
        {listingControls}
        {competitions.length > 0 ? (
          <div className="competition-grid competition-grid--roomy">
            {competitions.map((competition) => (
              <CompetitionCard key={competition.id} competition={competition} />
            ))}
          </div>
        ) : clearFiltersHref ? (
          <EmptyState
            kind="no-match"
            size="compact"
            title={listWords.noMatchTitle}
            description={words.noMatchDescription}
            action={{ label: listWords.clearFiltersAction, href: clearFiltersHref }}
          />
        ) : (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title={words.noCompetitionsTitle}
            description={words.noCompetitionsDescription}
          />
        )}
        {listingPagination}
      </section>

      {showContactSection && (
        <section className="page-card contact-card">
          <div className="page-card-head">
            <h2>{words.contactHeading}</h2>
          </div>
          {contactDisclosure.kind === "members_only" && (
            <Feedback tone="info">
              {/* Two different reasons one section is visible: a relationship with the institution,
                  or a platform-ops account looking in without one. The second is not a member, so
                  the members-only sentence would be false to them. */}
              <p>
                {contactDisclosure.viewerIsPlatformOps
                  ? words.contactSeenByPlatformTeam
                  : words.contactSeenByMembers}
              </p>
            </Feedback>
          )}
          {contactDisclosure.kind === "preview_hidden" && (
            <Feedback tone="info">{words.contactHiddenFromPublic}</Feedback>
          )}
          <ul className="contact-card-rows">
            {institution.contactEmail && (
              <li>
                <Icon name="mail" />
                <a href={`mailto:${institution.contactEmail}`}>{institution.contactEmail}</a>
              </li>
            )}
            {institution.contactPhone && (
              <li>
                <Icon name="phone" />
                <span>{institution.contactPhone}</span>
              </li>
            )}
            {institution.socialLinks.map((link) => (
              <li key={link.platform}>
                <Icon name={SOCIAL_ICONS[link.platform] ?? "link"} />
                <a href={link.url} target="_blank" rel="noopener noreferrer">
                  {SOCIAL_LABELS[link.platform] ?? formatDisplayToken(link.platform)}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
