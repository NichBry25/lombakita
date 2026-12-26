import { SavedCard } from "@/components/competitions/saved-card";
import {
  ButtonLink,
  EmptyState,
  Icon,
  IconButtonLink,
  PageHeader,
  PageSection,
} from "@/components/ui";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { CANDIDATE_DASHBOARD_WORDS } from "@/lib/language/words/candidate-dashboard-words";
import { HOME_WORDS } from "@/lib/language/words/home-words";
import { greetingFirstNameOf } from "@/lib/text/first-name";
import { requireRolePage } from "@/server/auth/page-guard";
import { getCandidateProfile } from "@/server/candidate/candidate-profile-service";
import {
  listCandidateRegistrationsPage,
  type CandidateRegistrationListItem,
  type CandidateRegistrationsPage,
  type IndividualRegistrationSummary,
} from "@/server/candidate-registrations/candidate-registration-service";
import {
  deriveUpcomingDeadlines,
  type UpcomingDeadline,
} from "@/server/candidate-registrations/deadline-utils";
import { readRequestLanguage } from "@/server/language/request-language";
import { logoUrlOf, resolveLogoUrls } from "@/server/institution-workspace/institution-logo-urls";
import {
  listSavedCompetitions,
  type SavedCompetitionItem,
} from "@/server/saved-competitions/saved-competition-service";
import { isSubmissionWindowOpen } from "@/server/submissions/submission-core";
import { readAccountNameByUserId } from "@/server/user-profile/profile-service";
import { daysFromToday } from "./dashboard-dates";
import { DeadlineTimeline, type TimelineDeadline } from "./deadline-timeline";
import { NearestDeadline } from "./nearest-deadline";
import { registrationActivityOf } from "./registration-activity";
import { registrationRowOpenHrefOf } from "./registration-row-links";
import {
  RegistrationTable,
  type DashboardRegistrationRow,
  type NextDateKind,
} from "./registration-table";
import { registrationTabHrefOf } from "./registrations/[registrationId]/registration-tabs";

// The summary sentence counts the deadlines of the next two weeks.
const SUMMARY_WINDOW_DAYS = 14;
// The dashboard shows this many saved competitions, the ones whose registration closes soonest.
const SAVED_CARD_COUNT = 4;
// Saved competitions read to find the soonest; the full list is one link away.
const SAVED_READ_LIMIT = 50;

type NextTimelineDate = { kind: NextDateKind; date: Date };

// The earliest of the three dates of the registration that is still ahead. A tie goes to the kind
// that comes first in the list below.
const nextTimelineDateOf = (
  reg: IndividualRegistrationSummary,
  now: Date,
): NextTimelineDate | null => {
  const timeline: { kind: NextDateKind; date: Date | null }[] = [
    { kind: "registration_closes", date: reg.registrationEndAt },
    { kind: "event_starts", date: reg.eventStartAt },
    { kind: "event_ends", date: reg.eventEndAt },
  ];
  let next: NextTimelineDate | null = null;
  for (const { kind, date } of timeline) {
    if (date === null || date <= now) continue;
    if (next === null || date < next.date) next = { kind, date };
  }
  return next;
};

// A cancelled registration blocks every submission operation on the server, so it is never open.
const isSubmissionOpenFor = (reg: IndividualRegistrationSummary): boolean =>
  reg.registrationStatus !== "cancelled" && isSubmissionWindowOpen(reg);

// Every own registration, read page by page so none is left out (DEC-0346: 10 to a page).
const readEveryOwnRegistration = async (userId: string): Promise<CandidateRegistrationsPage> => {
  const first = await listCandidateRegistrationsPage(userId, 1);
  const registrations = [...first.registrations];
  for (let page = 2; registrations.length < first.total; page += 1) {
    const next = await listCandidateRegistrationsPage(userId, page);
    if (next.registrations.length === 0) break;
    registrations.push(...next.registrations);
  }
  return { ...first, registrations };
};

const teamSubtitleOf = (reg: CandidateRegistrationListItem): string | null => {
  if (reg.cabangTitle !== null && reg.teamName !== null) {
    return `${reg.cabangTitle} · ${reg.teamName}`;
  }
  return reg.teamName ?? reg.cabangTitle;
};

const registrationRowOf = (
  reg: CandidateRegistrationListItem,
  now: Date,
  logoUrls: Map<string, string | null>,
  language: AppLanguage,
): DashboardRegistrationRow => {
  const words = wordsIn(CANDIDATE_DASHBOARD_WORDS, language).overview;
  const isTeam = reg.registrationType === "team";
  const activity = registrationActivityOf(reg, language);
  const next = nextTimelineDateOf(reg, now);
  return {
    id: reg.id,
    kind: isTeam ? "team" : "individual",
    competitionTitle: reg.competitionTitle,
    subtitle: isTeam ? teamSubtitleOf(reg) : reg.cabangTitle,
    teamRole: isTeam ? (reg.isCaptain ? words.captain : words.member) : null,
    cancelled: reg.registrationStatus === "cancelled",
    nextDate: next?.date.toISOString() ?? null,
    nextDateKind: next?.kind ?? null,
    openHref: registrationRowOpenHrefOf(reg),
    submissionHref: registrationTabHrefOf(reg.id, "karya"),
    submissionOpen: isSubmissionOpenFor(reg),
    logoUrl: logoUrlOf(logoUrls, reg.institutionLogoR2Key),
    activity: activity ? { label: activity.label, at: activity.at.toISOString() } : null,
    isNew: reg.unseen,
  };
};

const deadlineTitleOf = (deadline: UpcomingDeadline): string =>
  deadline.cabangTitle !== null
    ? `${deadline.competitionTitle} · ${deadline.cabangTitle}`
    : deadline.competitionTitle;

function DeadlineSummary({
  deadlines,
  now,
  language,
}: {
  deadlines: UpcomingDeadline[];
  now: Date;
  language: AppLanguage;
}) {
  const words = wordsIn(CANDIDATE_DASHBOARD_WORDS, language).overview;
  const soon = deadlines.filter(
    (deadline) => daysFromToday(deadline.date, now) <= SUMMARY_WINDOW_DAYS,
  );
  const nearest = soon[0];
  if (!nearest) {
    return <p className="dashboard-summary">{words.noDeadlineSoon}</p>;
  }
  return (
    <p className="dashboard-summary">
      {words.deadlinesSoonLead}
      <strong>{words.deadlineCount(soon.length)}</strong>
      {words.deadlinesSoonTail} <NearestDeadline deadline={nearest} now={now} language={language} />
      .
    </p>
  );
}

const hasActiveDeadline = (item: SavedCompetitionItem, now: Date): boolean =>
  item.registrationEndAt !== null && item.registrationEndAt > now;

// Soonest registration close first; a saved competition with no active deadline goes last.
const savedBySoonestClose =
  (now: Date) =>
  (first: SavedCompetitionItem, second: SavedCompetitionItem): number => {
    const firstActive = hasActiveDeadline(first, now);
    const secondActive = hasActiveDeadline(second, now);
    if (!firstActive && !secondActive) return 0;
    if (!firstActive) return 1;
    if (!secondActive) return -1;
    return (
      (first.registrationEndAt as Date).getTime() - (second.registrationEndAt as Date).getTime()
    );
  };

export default async function CandidateDashboardPage() {
  const session = await requireRolePage("candidate", {
    callbackPath: "/candidate-dashboard",
    missingRoleRedirect: "/auth/verify-role?as=candidate",
  });
  const language = await readRequestLanguage();
  const words = wordsIn(CANDIDATE_DASHBOARD_WORDS, language);
  const now = new Date();

  const [ownRegistrations, savedResult, profile] = await Promise.all([
    readEveryOwnRegistration(session.user.id),
    listSavedCompetitions(session.user.id, { limit: SAVED_READ_LIMIT }),
    getCandidateProfile(session.user.id),
  ]);
  const registrations = ownRegistrations.registrations;

  const upcomingDeadlines = deriveUpcomingDeadlines(registrations, now, Number.POSITIVE_INFINITY);
  const savedCards = [...savedResult.data]
    .sort(savedBySoonestClose(now))
    .slice(0, SAVED_CARD_COUNT);

  const logoUrls = await resolveLogoUrls([
    ...registrations.map((reg) => reg.institutionLogoR2Key),
    ...savedCards.map((item) => item.institutionLogoR2Key),
  ]);

  const registrationRows = registrations.map((reg) =>
    registrationRowOf(reg, now, logoUrls, language),
  );
  const timelineDeadlines: TimelineDeadline[] = upcomingDeadlines.map((deadline) => ({
    kind: deadline.label,
    date: deadline.date.toISOString(),
    title: deadlineTitleOf(deadline),
  }));
  const firstName = await greetingFirstNameOf(profile?.fullName, session.user.name, () =>
    readAccountNameByUserId(session.user.id),
  );

  return (
    <main className="page-shell app-page candidate-dashboard">
      {/* The greeting and its sentence are one block: the sentence sits under the title like a
          page description. */}
      <div className="dashboard-intro">
        <PageHeader
          title={
            firstName ? words.overview.greeting(firstName) : words.overview.greetingWithoutName
          }
          className="dashboard-greeting"
          action={{
            kind: "icon",
            control: (
              <IconButtonLink
                href="/profile/edit#data-pribadi"
                icon="user"
                variant="outline"
                label={words.overview.personalDetailsLink}
              />
            ),
          }}
        />
        <DeadlineSummary deadlines={upcomingDeadlines} now={now} language={language} />
      </div>

      {upcomingDeadlines.length === 0 ? (
        <PageSection title={words.timeline.heading}>
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title={words.overview.noUpcomingTitle}
            description={words.overview.noUpcomingDescription}
          />
        </PageSection>
      ) : (
        <DeadlineTimeline deadlines={timelineDeadlines} nowIso={now.toISOString()} />
      )}

      <RegistrationTable rows={registrationRows} nowIso={now.toISOString()} />

      <PageSection
        title={words.overview.savedHeading}
        action={
          savedResult.data.length > 0 ? (
            <ButtonLink href="/saved" variant="link" size="sm">
              {wordsIn(HOME_WORDS, language).allCompetitionsText}
              <Icon name="chevron-right" size="sm" />
            </ButtonLink>
          ) : null
        }
      >
        {savedResult.data.length === 0 ? (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title={words.overview.noSavedTitle}
            description={words.overview.noSavedDescription}
          />
        ) : (
          <>
            <p className="record-meta">{words.overview.savedCount(savedResult.meta.total)}</p>
            <ul className="saved-card-grid">
              {savedCards.map((item) => (
                <SavedCard
                  key={item.competitionId}
                  item={item}
                  logoUrl={logoUrlOf(logoUrls, item.institutionLogoR2Key)}
                  now={now}
                  language={language}
                />
              ))}
            </ul>
          </>
        )}
      </PageSection>
    </main>
  );
}
