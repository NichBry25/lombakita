import { Icon, type IconName } from "@/components/ui";
import { DATE_LOCALES, spellShortMonth } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PROFILE_WORDS } from "@/lib/language/words/profile-words";
import type {
  CertificationEntry,
  EducationEntry,
  ExperienceEntry,
  ProfileCollections,
  SkillEntry,
  SocialLinkEntry,
  SocialPlatform,
} from "@/server/user-profile/profile-collections-core";

// Shared, read-only rendering of the five profile detail collections. Used by both the public
// ([username]) and owner (/profile) pages so the two stay visually identical. On the owner view
// empty sections render an "add via edit" hint; on the public view empty sections are hidden.

const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  linkedin: "LinkedIn",
  github: "GitHub",
  instagram: "Instagram",
  x: "X",
  website: "Website",
};

// Education and experience dates are stored as calendar days at UTC midnight, so they are read in UTC.
const MONTH_YEAR: Intl.DateTimeFormatOptions = {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
};

// Formats a stored "YYYY-MM-DD" string as "Mmm YYYY" (month granularity in the UI).
function formatMonthYear(value: string | null, language: AppLanguage): React.ReactNode {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  const format = new Intl.DateTimeFormat(DATE_LOCALES[language], MONTH_YEAR);
  const monthYear = spellShortMonth(format.format(date), language);
  return <time dateTime={date.toISOString()}>{monthYear}</time>;
}

function experienceRange(entry: ExperienceEntry, language: AppLanguage): React.ReactNode {
  const words = wordsIn(PROFILE_WORDS, language);
  const start = formatMonthYear(entry.startDate, language);
  const end = entry.isCurrent
    ? words.currentExperienceEnd
    : formatMonthYear(entry.endDate, language);
  if (start && end) {
    return (
      <>
        {start} – {end}
      </>
    );
  }
  return start ?? end ?? null;
}

function educationRange(entry: EducationEntry): string | null {
  if (entry.startYear && entry.endYear) return `${entry.startYear} – ${entry.endYear}`;
  if (entry.endYear) return `${entry.endYear}`;
  if (entry.startYear) return `${entry.startYear}`;
  return null;
}

function certificationDates(entry: CertificationEntry, language: AppLanguage): React.ReactNode {
  const words = wordsIn(PROFILE_WORDS, language);
  const issued = formatMonthYear(entry.issueDate, language);
  const expires = formatMonthYear(entry.expiryDate, language);
  if (issued && expires) {
    return (
      <>
        {words.issueDateLead} {issued} · {words.expiryDateLead} {expires}
      </>
    );
  }
  if (issued) {
    return (
      <>
        {words.issueDateLead} {issued}
      </>
    );
  }
  if (expires) {
    return (
      <>
        {words.expiryDateLead} {expires}
      </>
    );
  }
  return null;
}

function linkHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="page-card">
      <div className="page-card-head profile-section-head">
        <h2>{title}</h2>
      </div>
      {children}
    </section>
  );
}

function EmptyHint({ label, language }: { label: string; language: AppLanguage }) {
  const words = wordsIn(PROFILE_WORDS, language);
  return <p className="pf-empty">{words.emptyHint(label)}</p>;
}

// One entry: the section's icon, the title with its date on the same line, then the sub line and
// the description.
function EntryRow({
  icon,
  title,
  date,
  children,
}: {
  icon: IconName;
  title: string;
  date: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <li className="profile-entry">
      <span className="file-row-tile" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <div className="profile-entry-text">
        <p className="profile-entry-title-row">
          <span className="pf-entry-title">{title}</span>
          {date ? <span className="pf-entry-meta">{date}</span> : null}
        </p>
        {children}
      </div>
    </li>
  );
}

function ExperienceList({ items, language }: { items: ExperienceEntry[]; language: AppLanguage }) {
  return (
    <ul className="profile-entries">
      {items.map((entry) => {
        const subLine = [entry.organizationName, entry.location].filter(Boolean).join(" · ");
        return (
          <EntryRow
            key={entry.id}
            icon="briefcase"
            title={entry.title}
            date={experienceRange(entry, language)}
          >
            {subLine !== "" && <p className="pf-entry-sub">{subLine}</p>}
            {entry.description && <p className="pf-entry-body">{entry.description}</p>}
          </EntryRow>
        );
      })}
    </ul>
  );
}

function EducationList({ items }: { items: EducationEntry[] }) {
  return (
    <ul className="profile-entries">
      {items.map((entry) => {
        const sub = [entry.degree, entry.fieldOfStudy].filter(Boolean).join(" · ");
        return (
          <EntryRow
            key={entry.id}
            icon="graduation-cap"
            title={entry.school}
            date={educationRange(entry)}
          >
            {sub && <p className="pf-entry-sub">{sub}</p>}
            {entry.description && <p className="pf-entry-body">{entry.description}</p>}
          </EntryRow>
        );
      })}
    </ul>
  );
}

// The skills shown before Tampilkan semua: the first three in the order their owner saved.
const SHOWN_SKILL_COUNT = 3;

function SkillRow({ entry, language }: { entry: SkillEntry; language: AppLanguage }) {
  const words = wordsIn(PROFILE_WORDS, language);
  return (
    <li className="pf-skill-row">
      <span className="pf-entry-title">{entry.name}</span>
      {entry.links.length > 0 ? (
        <ul className="pf-skill-links" aria-label={words.linkedToName(entry.name)}>
          {entry.links.map((link) => (
            <li key={link.id} className="pf-skill-link">
              <Icon
                name={link.kind === "experience" ? "briefcase" : "award"}
                size="sm"
                aria-hidden="true"
              />
              <span>{link.title}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function SkillList({ items, language }: { items: SkillEntry[]; language: AppLanguage }) {
  const words = wordsIn(PROFILE_WORDS, language);
  const shown = items.slice(0, SHOWN_SKILL_COUNT);
  const folded = items.slice(SHOWN_SKILL_COUNT);
  return (
    <div className="pf-skill-list">
      <ul className="pf-skill-rows">
        {shown.map((entry) => (
          <SkillRow key={entry.id} entry={entry} language={language} />
        ))}
      </ul>
      {folded.length > 0 ? (
        <details className="pf-skill-more">
          <summary className="ui-table-link">
            <span>{words.foldedSkillsSummary(items.length)}</span>
            <Icon name="chevron-down" size="sm" aria-hidden="true" />
          </summary>
          <ul className="pf-skill-rows">
            {folded.map((entry) => (
              <SkillRow key={entry.id} entry={entry} language={language} />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function CertificationList({
  items,
  language,
}: {
  items: CertificationEntry[];
  language: AppLanguage;
}) {
  const words = wordsIn(PROFILE_WORDS, language);
  return (
    <ul className="profile-entries">
      {items.map((entry) => (
        <EntryRow
          key={entry.id}
          icon="award"
          title={entry.name}
          date={certificationDates(entry, language)}
        >
          {entry.issuer !== null && <p className="pf-entry-sub">{entry.issuer}</p>}
          {entry.credentialId && (
            <p className="pf-entry-meta">{words.credentialIdLine(entry.credentialId)}</p>
          )}
          {entry.credentialUrl || entry.fileUrl ? (
            <p className="profile-entry-links">
              {entry.credentialUrl && (
                <a
                  className="pf-website"
                  href={entry.credentialUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Icon name="link" size="sm" aria-hidden="true" />
                  {words.credentialLink}
                </a>
              )}
              {entry.fileUrl && (
                <a
                  className="pf-website"
                  href={entry.fileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Icon name="download" size="sm" aria-hidden="true" />
                  {words.certificationFileLink}
                </a>
              )}
            </p>
          ) : null}
        </EntryRow>
      ))}
    </ul>
  );
}

// The whole row is the link: the platform name, its domain under it, and an arrow at the end.
function SocialLinkList({ items }: { items: SocialLinkEntry[] }) {
  return (
    <ul className="profile-entries">
      {items.map((entry) => (
        <li key={entry.id}>
          <a
            className="profile-link-row"
            href={entry.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="file-row-tile" aria-hidden="true">
              <Icon name="link" />
            </span>
            <span className="profile-entry-text">
              <span className="pf-entry-title">{PLATFORM_LABELS[entry.platform]}</span>
              <span className="pf-entry-sub">{linkHost(entry.url)}</span>
            </span>
            <Icon name="arrow-up-right" size="sm" aria-hidden="true" />
          </a>
        </li>
      ))}
    </ul>
  );
}

export function ProfileDetailSections({
  collections,
  variant,
  language,
}: {
  collections: ProfileCollections;
  variant: "owner" | "public";
  language: AppLanguage;
}) {
  const words = wordsIn(PROFILE_WORDS, language);
  const isOwner = variant === "owner";
  const { experiences, educations, skills, certifications, socialLinks } = collections;

  const showsLinks = socialLinks.length > 0 || isOwner;

  return (
    <div className="profile-columns" data-has-side={showsLinks ? "true" : undefined}>
      <div className="profile-main">
        {(experiences.length > 0 || isOwner) && (
          <Section title={words.experienceHeading}>
            {experiences.length > 0 ? (
              <ExperienceList items={experiences} language={language} />
            ) : (
              <EmptyHint label={words.collectionNames.experience} language={language} />
            )}
          </Section>
        )}

        {(educations.length > 0 || isOwner) && (
          <Section title={words.educationHeading}>
            {educations.length > 0 ? (
              <EducationList items={educations} />
            ) : (
              <EmptyHint label={words.collectionNames.education} language={language} />
            )}
          </Section>
        )}

        {(certifications.length > 0 || isOwner) && (
          <Section title={words.certificationsHeading}>
            {certifications.length > 0 ? (
              <CertificationList items={certifications} language={language} />
            ) : (
              <EmptyHint label={words.collectionNames.certifications} language={language} />
            )}
          </Section>
        )}

        {(skills.length > 0 || isOwner) && (
          <Section title={words.skillsHeading}>
            {skills.length > 0 ? (
              <SkillList items={skills} language={language} />
            ) : (
              <EmptyHint label={words.collectionNames.skills} language={language} />
            )}
          </Section>
        )}
      </div>

      {showsLinks && (
        <aside className="profile-side">
          <Section title={words.socialLinksHeading}>
            {socialLinks.length > 0 ? (
              <SocialLinkList items={socialLinks} />
            ) : (
              <EmptyHint label={words.collectionNames.socialLinks} language={language} />
            )}
          </Section>
        </aside>
      )}
    </div>
  );
}
