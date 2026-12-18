import Link from "next/link";
import { HostStatusCard } from "@/components/host/host-status-card";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import {
  ButtonLink,
  Card,
  EmptyState,
  IconButtonLink,
  PageHeader,
  PageSection,
} from "@/components/ui";
import { daysFromToday } from "@/app/candidate-dashboard/dashboard-dates";
import {
  DeadlineTimeline,
  type TimelineDeadline,
} from "@/app/candidate-dashboard/deadline-timeline";
import { NearestDeadline } from "@/app/candidate-dashboard/nearest-deadline";
import { firstNameOf } from "@/lib/text/first-name";
import { requireRolePage } from "@/server/auth/page-guard";
import { getCandidateProfile } from "@/server/candidate/candidate-profile-service";
import type { UpcomingDeadline } from "@/server/candidate-registrations/deadline-utils";
import { readHostDashboard } from "@/server/host-dashboard/host-dashboard-service";
import { readHostStatusForAccount } from "@/server/host-trust/host-check-service";
import type { UserInstitutionMembership } from "@/server/institution-workspace/institution-service";
import { hostDeadlinesOf, hostTasksOf, lombaRowsOf } from "./host-dashboard-view";
import { HostTaskList } from "./host-task-list";
import { LombaTable } from "./lomba-table";

// The opening sentence names the nearest deadline of the next two weeks.
const SUMMARY_WINDOW_DAYS = 14;

function HostSummary({
  taskCount,
  deadlines,
  now,
}: {
  taskCount: number;
  deadlines: UpcomingDeadline[];
  now: Date;
}) {
  const nearest = deadlines.find(
    (deadline) => daysFromToday(deadline.date, now) <= SUMMARY_WINDOW_DAYS,
  );
  return (
    <p className="dashboard-summary">
      {taskCount > 0 ? (
        <>
          <strong>{`${taskCount} hal`}</strong> menunggu Anda.{" "}
        </>
      ) : null}
      {nearest ? (
        <>
          Paling dekat: <NearestDeadline deadline={nearest} now={now} />.
        </>
      ) : (
        "Tidak ada tenggat dalam dua minggu ke depan."
      )}
    </p>
  );
}

function InstitutionCard({ institution }: { institution: UserInstitutionMembership }) {
  return (
    <Card as="li" className="saved-card">
      <InstitutionLogoTile logoUrl={institution.logoUrl} />
      <span className="saved-card-text">
        <Link className="record-row-title" href={`/institution/${institution.slug}`}>
          {institution.displayName}
        </Link>
        <span className="record-meta">
          {institution.isOwner ? "Pemilik" : "Staf"} · {institution.staffCount} anggota
        </span>
        {institution.isSuspended ? (
          <span className="status-badge" data-status="closed">
            Ditangguhkan
          </span>
        ) : (
          <ButtonLink
            href={`/institution/${institution.slug}/competitions`}
            variant="link"
            size="sm"
            aria-label={`Kelola lomba ${institution.displayName}`}
          >
            Kelola lomba
          </ButtonLink>
        )}
      </span>
    </Card>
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

  const tasks = hostTasksOf(dashboard, hostStatus, now);
  const deadlines = hostDeadlinesOf(dashboard, now);
  const timelineDeadlines: TimelineDeadline[] = deadlines.map((deadline) => ({
    kind: deadline.label,
    date: deadline.date.toISOString(),
    title: deadline.competitionTitle,
  }));
  const firstName = firstNameOf(profile?.fullName ?? session.user.name);

  return (
    <main className="page-shell app-page recruiter-dashboard">
      <div className="dashboard-intro">
        <PageHeader
          title={firstName ? `Halo, ${firstName}.` : "Halo."}
          className="dashboard-greeting"
        />
        <HostSummary taskCount={tasks.length} deadlines={deadlines} now={now} />
      </div>

      {tasks.length === 0 ? (
        <PageSection title="Perlu tindakan">
          <EmptyState
            kind="queue-clear"
            size="compact"
            title="Tidak ada yang menunggu Anda"
            description="Bukti transfer, dokumen peserta dan hasil yang perlu Anda tangani akan muncul di sini."
          />
        </PageSection>
      ) : (
        <HostTaskList tasks={tasks} nowIso={now.toISOString()} />
      )}

      {deadlines.length === 0 ? (
        <PageSection title="Tenggat mendatang">
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title="Tidak ada tenggat mendatang"
            description="Terbitkan lomba untuk melihat tenggatnya di sini."
          />
        </PageSection>
      ) : (
        <DeadlineTimeline deadlines={timelineDeadlines} nowIso={now.toISOString()} />
      )}

      <LombaTable rows={lombaRowsOf(dashboard, now)} nowIso={now.toISOString()} />

      <PageSection
        title="Institusi Anda"
        action={
          <IconButtonLink
            href="/institution/create"
            icon="plus"
            variant="fill"
            label="Buat institusi"
          />
        }
      >
        {dashboard.institutions.length > 0 ? (
          <ul className="saved-card-grid">
            {dashboard.institutions.map((institution) => (
              <InstitutionCard key={institution.institutionId} institution={institution} />
            ))}
          </ul>
        ) : (
          <p className="muted-copy">Anda belum tergabung dalam institusi mana pun.</p>
        )}
      </PageSection>

      <HostStatusCard expectedUserId={session.user.id} status={hostStatus} />
    </main>
  );
}
