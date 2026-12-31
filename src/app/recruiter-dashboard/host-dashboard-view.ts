import { HOST_STATUS_ANCHOR } from "@/components/host/host-status-anchor";
import { resolveResultAnnouncement } from "@/lib/competitions/competition-phase";
import { getCompetitionStatusLabel } from "@/lib/competitions/status-labels";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { ORGANIZER_DASHBOARD_WORDS } from "@/lib/language/words/organizer-dashboard-words";
import {
  deriveUpcomingDeadlines,
  type UpcomingDeadline,
} from "@/server/candidate-registrations/deadline-utils";
import type {
  HostDashboard,
  HostDashboardCabang,
  HostDashboardLomba,
} from "@/server/host-dashboard/host-dashboard-service";
import type { HostStatus } from "@/server/host-trust/host-check-service";
import type { UserInstitutionMembership } from "@/server/institution-workspace/institution-service";

export type HostTaskKind =
  | "results_due"
  | "name_proof"
  | "draft_turned_down"
  | "transfer_proofs"
  | "documents"
  | "other_staff_needed"
  | "organization_email";

// One thing that waits on the organizer, with the page where it is done.
export type HostTask = {
  key: string;
  kind: HostTaskKind;
  text: string;
  // The lomba (with its cabang, for a lomba of several) or the institution the task belongs to.
  // Null for a task of the account itself.
  subject: string | null;
  href: string;
  // The date the task is due by, as an ISO string, when it has one.
  dueAt: string | null;
};

export type DashboardLombaRow = {
  id: string;
  title: string;
  institutionName: string;
  logoUrl: string | null;
  status: "draft" | "published";
  statusLabel: string;
  statusTone: "open" | "awaiting" | "closed";
  // The next date of the lomba that has not passed, as an ISO string.
  nextDate: string | null;
  participantCount: number;
  activity: { label: string; at: string } | null;
  // The activity is something that still waits on the organizer.
  isNew: boolean;
  manageHref: string;
};

// A task without a date keeps the order of this list, after every task that has a date.
const UNDATED_KIND_ORDER: readonly HostTaskKind[] = [
  "draft_turned_down",
  "transfer_proofs",
  "documents",
  "other_staff_needed",
  "organization_email",
];

const manageHrefOf = (institution: UserInstitutionMembership, lomba: HostDashboardLomba): string =>
  `/institution/${institution.slug}/competitions/${lomba.slug}`;

// Results are due once the announcement date has passed. A lomba whose organizer named no date owes
// them on the date the public page derives from the end of the event. A lomba nobody joined has no
// result to publish.
const resultDueDateOf = (lomba: HostDashboardLomba, now: Date): Date | null => {
  if (lomba.status !== "published" || lomba.cancelledAt !== null) return null;
  if (lomba.hasPublishedResult || lomba.participantCount === 0) return null;
  const due = resolveResultAnnouncement(lomba).at;
  return due !== null && due.getTime() < now.getTime() ? due : null;
};

// A cabang owes its results from its own announcement date, or the lomba's when it names none, and
// owes them until that cabang's own results are out.
const cabangResultDueDateOf = (
  lomba: HostDashboardLomba,
  cabang: HostDashboardCabang,
  now: Date,
): Date | null => {
  if (lomba.status !== "published" || lomba.cancelledAt !== null) return null;
  if (cabang.cancelledAt !== null) return null;
  if (cabang.hasPublishedResult || cabang.participantCount === 0) return null;
  const due = cabang.resultAnnouncementAt ?? resolveResultAnnouncement(lomba).at;
  return due !== null && due.getTime() < now.getTime() ? due : null;
};

// What a task waits in: the lomba as one, or each cabang of a lomba that has several, so a task
// names the cabang where the organizer acts.
type TaskScope = {
  key: string;
  subject: string;
  resultDueDate: Date | null;
  awaitingProofCount: number;
  submittedDocumentCount: number;
};

const taskScopesOf = (lomba: HostDashboardLomba, now: Date, language: AppLanguage): TaskScope[] => {
  const words = wordsIn(ORGANIZER_DASHBOARD_WORDS, language).tasks;
  if (lomba.cabang.length === 0) {
    return [
      {
        key: lomba.id,
        subject: lomba.title,
        resultDueDate: resultDueDateOf(lomba, now),
        awaitingProofCount: lomba.awaitingProofCount,
        submittedDocumentCount: lomba.submittedDocumentCount,
      },
    ];
  }
  return lomba.cabang.map((cabang) => ({
    key: `${lomba.id}:${cabang.id}`,
    subject: words.cabangSubject(lomba.title, cabang.title),
    resultDueDate: cabangResultDueDateOf(lomba, cabang, now),
    awaitingProofCount: cabang.awaitingProofCount,
    submittedDocumentCount: cabang.submittedDocumentCount,
  }));
};

// The work that judges a participant: publishing results and checking documents.
const hasJudgingWork = (scope: TaskScope): boolean =>
  scope.resultDueDate !== null || scope.submittedDocumentCount > 0;

const withoutJudgingWork = (scope: TaskScope): TaskScope => ({
  ...scope,
  resultDueDate: null,
  submittedDocumentCount: 0,
});

const tasksOfLomba = (
  lomba: HostDashboardLomba,
  institution: UserInstitutionMembership,
  hostStatus: HostStatus,
  now: Date,
  language: AppLanguage,
): HostTask[] => {
  const words = wordsIn(ORGANIZER_DASHBOARD_WORDS, language).tasks;
  const manageHref = manageHrefOf(institution, lomba);
  const taskOf = (
    scope: Pick<TaskScope, "key" | "subject">,
    kind: HostTaskKind,
    text: string,
    href: string,
    dueAt: Date | null = null,
  ): HostTask => ({
    key: `${kind}:${scope.key}`,
    kind,
    text,
    subject: scope.subject,
    href,
    dueAt: dueAt?.toISOString() ?? null,
  });

  const tasks: HostTask[] = [];
  const lombaScope = { key: lomba.id, subject: lomba.title };
  // A tepercaya account publishes without a staff check, so an old turn-down asks nothing of it. A
  // draft still in its check asks nothing of the organizer either, so it is no task.
  if (lomba.staffCheck === "turned_down" && hostStatus.state !== "trusted") {
    tasks.push(taskOf(lombaScope, "draft_turned_down", words.draftTurnedDown, manageHref));
  }
  const scopes = taskScopesOf(lomba, now, language);
  const ownScopes = lomba.hostHoldsEntry ? scopes.map(withoutJudgingWork) : scopes;
  for (const scope of ownScopes) {
    if (scope.resultDueDate !== null) {
      const href = `${manageHref}/participants`;
      tasks.push(taskOf(scope, "results_due", words.resultsDue, href, scope.resultDueDate));
    }
    if (scope.awaitingProofCount > 0) {
      const text = words.transferProofs(scope.awaitingProofCount);
      tasks.push(taskOf(scope, "transfer_proofs", text, `${manageHref}/payments`));
    }
    if (scope.submittedDocumentCount > 0) {
      const text = words.documents(scope.submittedDocumentCount);
      tasks.push(taskOf(scope, "documents", text, `${manageHref}/participants`));
    }
  }
  if (lomba.hostHoldsEntry && scopes.some(hasJudgingWork)) {
    const text = words.otherStaffNeeded;
    const teamHref = `/institution/${institution.slug}/team`;
    tasks.push(taskOf(lombaScope, "other_staff_needed", text, teamHref));
  }
  return tasks;
};

// Only the owner may send the documents, so staff of the institution get no task. Documents that
// are with staff already leave nothing for the owner to do.
const nameProofTaskOf = (
  institution: UserInstitutionMembership,
  hasDocumentsInReview: boolean,
  language: AppLanguage,
): HostTask | null => {
  if (institution.nameProofDueAt === null || !institution.isOwner) return null;
  if (hasDocumentsInReview) return null;
  return {
    key: `name_proof:${institution.institutionId}`,
    kind: "name_proof",
    text: wordsIn(ORGANIZER_DASHBOARD_WORDS, language).tasks.nameProof,
    subject: institution.displayName,
    href: `/institution/${institution.slug}/verification`,
    dueAt: institution.nameProofDueAt.toISOString(),
  };
};

// The Email organisasi field is on the status card of this page, so the task leads there.
const organizationEmailTaskOf = (
  hostStatus: HostStatus,
  language: AppLanguage,
): HostTask | null => {
  if (hostStatus.state !== "not_trusted" || hostStatus.organizationEmailConfirmed) return null;
  return {
    key: "organization_email",
    kind: "organization_email",
    text: wordsIn(ORGANIZER_DASHBOARD_WORDS, language).tasks.organizationEmail,
    subject: null,
    href: `#${HOST_STATUS_ANCHOR}`,
    dueAt: null,
  };
};

// Dated tasks first, the earliest date first, so an overdue result leads. Then the undated ones.
const byUrgency = (first: HostTask, second: HostTask): number => {
  if (first.dueAt !== null && second.dueAt !== null) {
    return Date.parse(first.dueAt) - Date.parse(second.dueAt);
  }
  if (first.dueAt !== null) return -1;
  if (second.dueAt !== null) return 1;
  return UNDATED_KIND_ORDER.indexOf(first.kind) - UNDATED_KIND_ORDER.indexOf(second.kind);
};

const workableInstitutionsOf = (dashboard: HostDashboard): Map<string, UserInstitutionMembership> =>
  new Map(
    dashboard.institutions
      .filter((institution) => !institution.isSuspended)
      .map((institution) => [institution.institutionId, institution]),
  );

const institutionsByIdOf = (dashboard: HostDashboard): Map<string, UserInstitutionMembership> =>
  new Map(dashboard.institutions.map((institution) => [institution.institutionId, institution]));

/**
 * What waits on the organizer, most urgent first. A suspended institution gives one kind of task,
 * the transfers of its lomba, because an organizer can still accept or reject a transfer that was
 * already sent. A canceled lomba of it gives none, because the server refuses to accept a transfer
 * of a canceled registration.
 */
export const hostTasksOf = (
  dashboard: HostDashboard,
  hostStatus: HostStatus,
  now: Date,
  language: AppLanguage,
): HostTask[] => {
  const tasks: HostTask[] = [];
  for (const institution of workableInstitutionsOf(dashboard).values()) {
    const hasDocumentsInReview = dashboard.institutionIdsWithDocumentsInReview.includes(
      institution.institutionId,
    );
    const nameProofTask = nameProofTaskOf(institution, hasDocumentsInReview, language);
    if (nameProofTask !== null) tasks.push(nameProofTask);
  }
  const institutionById = institutionsByIdOf(dashboard);
  for (const lomba of dashboard.lomba) {
    const institution = institutionById.get(lomba.institutionId);
    if (institution === undefined) continue;
    const lombaTasks = tasksOfLomba(lomba, institution, hostStatus, now, language);
    const openTasks = institution.isSuspended
      ? lombaTasks.filter((task) => task.kind === "transfer_proofs" && lomba.cancelledAt === null)
      : lombaTasks;
    tasks.push(...openTasks);
  }
  const organizationEmailTask = organizationEmailTaskOf(hostStatus, language);
  if (organizationEmailTask !== null) tasks.push(organizationEmailTask);
  return tasks.sort(byUrgency);
};

/** The coming dates of the lomba that are on the public site, nearest first. */
export const hostDeadlinesOf = (dashboard: HostDashboard, now: Date): UpcomingDeadline[] => {
  const workable = workableInstitutionsOf(dashboard);
  const liveLomba = dashboard.lomba.filter(
    (lomba) =>
      lomba.status === "published" &&
      lomba.cancelledAt === null &&
      workable.has(lomba.institutionId),
  );
  // Read one lomba at a time: read together, two lomba that close at the same minute count as one
  // date and the second is left out.
  const deadlines = liveLomba.flatMap((lomba) =>
    deriveUpcomingDeadlines(
      [
        {
          registrationStatus: "confirmed",
          registrationEndAt: lomba.registrationEndAt,
          eventStartAt: lomba.eventStartAt,
          competitionTitle: lomba.title,
          cabangTitle: null,
        },
      ],
      now,
      Number.POSITIVE_INFINITY,
    ),
  );
  return deadlines.sort((first, second) => first.date.getTime() - second.date.getTime());
};

const nextDateOf = (lomba: HostDashboardLomba, now: Date): Date | null => {
  if (lomba.registrationEndAt && lomba.registrationEndAt > now) return lomba.registrationEndAt;
  if (lomba.eventStartAt && lomba.eventStartAt > now) return lomba.eventStartAt;
  return null;
};

const statusOf = (
  lomba: HostDashboardLomba,
  institution: UserInstitutionMembership,
  now: Date,
  language: AppLanguage,
): Pick<DashboardLombaRow, "statusLabel" | "statusTone"> => {
  const words = wordsIn(ORGANIZER_DASHBOARD_WORDS, language);
  if (lomba.status === "draft") {
    return { statusLabel: getCompetitionStatusLabel("draft", language), statusTone: "awaiting" };
  }
  if (lomba.cancelledAt !== null) {
    return { statusLabel: words.canceledStatus, statusTone: "closed" };
  }
  if (lomba.eventEndAt !== null && lomba.eventEndAt < now) {
    return { statusLabel: words.finishedStatus, statusTone: "closed" };
  }
  if (institution.isSuspended) return { statusLabel: words.suspendedStatus, statusTone: "closed" };
  return { statusLabel: getCompetitionStatusLabel("published", language), statusTone: "open" };
};

type Activity = { label: string; at: Date };

const newestOf = (activities: Activity[]): Activity | null =>
  activities.reduce<Activity | null>(
    (newest, activity) => (newest === null || activity.at > newest.at ? activity : newest),
    null,
  );

// What still waits on the organizer outranks a registration that only came in.
const waitingActivityOf = (lomba: HostDashboardLomba, language: AppLanguage): Activity | null => {
  const words = wordsIn(ORGANIZER_DASHBOARD_WORDS, language).activities;
  const waiting: Activity[] = [];
  if (lomba.awaitingProofCount > 0 && lomba.newestAwaitingProofAt !== null) {
    waiting.push({ label: words.transferProof, at: lomba.newestAwaitingProofAt });
  }
  const ownsDocumentCheck = !lomba.hostHoldsEntry;
  if (
    ownsDocumentCheck &&
    lomba.submittedDocumentCount > 0 &&
    lomba.newestSubmittedDocumentAt !== null
  ) {
    waiting.push({ label: words.document, at: lomba.newestSubmittedDocumentAt });
  }
  return newestOf(waiting);
};

const activityOf = (
  lomba: HostDashboardLomba,
  language: AppLanguage,
): Pick<DashboardLombaRow, "activity" | "isNew"> => {
  const waiting = waitingActivityOf(lomba, language);
  if (waiting !== null) {
    return { activity: { label: waiting.label, at: waiting.at.toISOString() }, isNew: true };
  }
  if (lomba.newestRegistrationAt === null) return { activity: null, isNew: false };
  const at = lomba.newestRegistrationAt.toISOString();
  const { registration } = wordsIn(ORGANIZER_DASHBOARD_WORDS, language).activities;
  return { activity: { label: registration, at }, isNew: false };
};

/** The rows of Lomba Anda. A lomba whose institution the account no longer runs has no row. */
export const lombaRowsOf = (
  dashboard: HostDashboard,
  now: Date,
  language: AppLanguage,
): DashboardLombaRow[] => {
  const institutionById = institutionsByIdOf(dashboard);
  const rows: DashboardLombaRow[] = [];
  for (const lomba of dashboard.lomba) {
    const institution = institutionById.get(lomba.institutionId);
    if (institution === undefined) continue;
    rows.push({
      id: lomba.id,
      title: lomba.title,
      institutionName: institution.displayName,
      logoUrl: institution.logoUrl,
      status: lomba.status,
      ...statusOf(lomba, institution, now, language),
      nextDate: nextDateOf(lomba, now)?.toISOString() ?? null,
      participantCount: lomba.participantCount,
      ...activityOf(lomba, language),
      manageHref: manageHrefOf(institution, lomba),
    });
  }
  return rows;
};
