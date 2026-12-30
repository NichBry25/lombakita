import { HostStatusCard } from "@/components/host/host-status-card";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import { EmptyState, IconButtonLink, LinkCard, PageHeader, PageSection } from "@/components/ui";
import { daysFromToday } from "@/app/candidate-dashboard/dashboard-dates";
import {
  DeadlineTimeline,
  type TimelineDeadline,
} from "@/app/candidate-dashboard/deadline-timeline";
import { NearestDeadline } from "@/app/candidate-dashboard/nearest-deadline";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { ORGANIZER_DASHBOARD_WORDS } from "@/lib/language/words/organizer-dashboard-words";
import { ROLE_LABEL_WORDS } from "@/lib/language/words/role-label-words";
import { greetingFirstNameOf } from "@/lib/text/first-name";
import { requireRolePage } from "@/server/auth/page-guard";
import { getCandidateProfile } from "@/server/candidate/candidate-profile-service";
import type { UpcomingDeadline } from "@/server/candidate-registrations/deadline-utils";
import { readHostDashboard } from "@/server/host-dashboard/host-dashboard-service";
import { readHostStatusForAccount } from "@/server/host-trust/host-check-service";
import { readRequestLanguage } from "@/server/language/request-language";
import type { UserInstitutionMembership } from "@/server/institution-workspace/institution-service";
import { readAccountNameByUserId } from "@/server/user-profile/profile-service";
import { hostDeadlinesOf, hostTasksOf, lombaRowsOf } from "./host-dashboard-view";
import { HostTaskList } from "./host-task-list";
import { LombaTable } from "./lomba-table";

// The opening sentence names the nearest deadline of the next two weeks.
const SUMMARY_WINDOW_DAYS = 14;

function HostSummary({
  taskCount,
  deadlines,
  now,
  language,
}: {
  taskCount: number;
  deadlines: UpcomingDeadline[];
  now: Date;
  language: AppLanguage;
}) {
  const words = wordsIn(ORGANIZER_DASHBOARD_WORDS, language);
  const nearest = deadlines.find(
    (deadline) => daysFromToday(deadline.date, now) <= SUMMARY_WINDOW_DAYS,
  );
  return (
    <p className="dashboard-summary">
      {taskCount > 0 ? (
        <>
          <strong>{words.taskCount(taskCount)}</strong>
          {words.taskCountTail(taskCount)}{" "}
        </>
      ) : null}
      {nearest ? (
        <>
          {words.nearestLead}
          <NearestDeadline deadline={nearest} now={now} language={language} />.
        </>
      ) : (
        words.noDeadlineSoon
      )}
    </p>
  );
}

function InstitutionCard({
  institution,
  language,
}: {
  institution: UserInstitutionMembership;
  language: AppLanguage;
}) {
  const words = wordsIn(ORGANIZER_DASHBOARD_WORDS, language);
  const roleNames = wordsIn(ROLE_LABEL_WORDS, language).institution;
  const roleName = institution.isOwner ? roleNames.institution_owner : roleNames.institution_staff;
  const href = institution.isSuspended
    ? `/institution/${institution.slug}`
    : `/institution/${institution.slug}/competitions`;
  return (
    <LinkCard
      as="li"
      href={addressInLanguage(language, href)}
      title={institution.displayName}
      leading={<InstitutionLogoTile logoUrl={institution.logoUrl} />}
    >
      <span className="record-meta">
        {roleName} · {words.institutions.memberCount(institution.staffCount)}
      </span>
      {institution.isSuspended ? (
        <span className="status-badge" data-status="closed">
          {words.suspendedStatus}
        </span>
      ) : null}
      {institution.hasFrozenCompetition ? (
        <span className="record-meta">{words.frozenCompetitionsStay}</span>
      ) : null}
    </LinkCard>
  );
}

export default async function RecruiterDashboardPage() {
  const session = await requireRolePage("recruiter", {
    callbackPath: "/recruiter-dashboard",
    missingRoleRedirect: "/auth/verify-role?as=recruiter",
  });
  const now = new Date();

  const [hostStatus, dashboard, profile] = await Promise.all([
    readHostStatusForAccount(session.user.id),
    readHostDashboard(session.user.id),
    getCandidateProfile(session.user.id),
  ]);

  const language = await readRequestLanguage();
  const words = wordsIn(ORGANIZER_DASHBOARD_WORDS, language);

  const tasks = hostTasksOf(dashboard, hostStatus, now, language);
  const deadlines = hostDeadlinesOf(dashboard, now);
  const timelineDeadlines: TimelineDeadline[] = deadlines.map((deadline) => ({
    kind: deadline.label,
    date: deadline.date.toISOString(),
    title: deadline.competitionTitle,
  }));
  const firstName = await greetingFirstNameOf(profile?.fullName, session.user.name, () =>
    readAccountNameByUserId(session.user.id),
  );

  return (
    <main className="page-shell app-page recruiter-dashboard">
      <div className="dashboard-intro">
        <PageHeader
          title={firstName ? words.greeting(firstName) : words.greetingWithoutName}
          className="dashboard-greeting"
        />
        <HostSummary taskCount={tasks.length} deadlines={deadlines} now={now} language={language} />
      </div>

      {tasks.length === 0 ? (
        <PageSection title={words.tasks.heading}>
          <EmptyState
            kind="queue-clear"
            size="compact"
            title={words.tasks.nothingWaitsTitle}
            description={words.tasks.nothingWaitsDescription}
          />
        </PageSection>
      ) : (
        <HostTaskList tasks={tasks} nowIso={now.toISOString()} />
      )}

      {deadlines.length === 0 ? (
        <PageSection title={words.deadlines.heading}>
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title={words.deadlines.emptyTitle}
            description={words.deadlines.emptyDescription}
          />
        </PageSection>
      ) : (
        <DeadlineTimeline deadlines={timelineDeadlines} nowIso={now.toISOString()} />
      )}

      <LombaTable rows={lombaRowsOf(dashboard, now, language)} nowIso={now.toISOString()} />

      <PageSection
        title={words.institutions.heading}
        action={
          <IconButtonLink
            href="/institution/create"
            icon="plus"
            variant="fill"
            label={words.institutions.createName}
          />
        }
      >
        {dashboard.institutions.length > 0 ? (
          <ul className="saved-card-grid">
            {dashboard.institutions.map((institution) => (
              <InstitutionCard
                key={institution.institutionId}
                institution={institution}
                language={language}
              />
            ))}
          </ul>
        ) : (
          <p className="muted-copy">{words.institutions.none}</p>
        )}
      </PageSection>

      <HostStatusCard expectedUserId={session.user.id} status={hostStatus} />
    </main>
  );
}
