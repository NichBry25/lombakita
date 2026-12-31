import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-report-service");

import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import {
  competitionReports,
  competitions,
  institutions,
  platformOpsAuditLogs,
  users,
} from "@/server/db/schema";
import {
  assertCompetitionAccess,
  isCompetitionHost,
} from "@/server/competitions/competition-access";
import { listCompetitionContacts } from "@/server/competitions/competition-contacts-service";
import { buildPublicVisibilityCondition } from "@/server/competitions/competition-public-service";
import {
  COMPETITION_FROZEN_EVENT,
  COMPETITION_REPORTS_CLOSED_EVENT,
  CompetitionReportError,
  REPORT_OVERDUE_AFTER_DAYS,
  parseCompetitionReportInput,
  parseReportDecisionInput,
  type CompetitionReportReason,
} from "@/server/competitions/competition-report-core";
import { hasCompetitionPaymentInFlight } from "@/server/finance/paid-registration";
import type { CompetitionContactView } from "@/lib/competitions/competition-contacts";
import {
  isCompetitionGuidelineCode,
  type CompetitionGuidelineCode,
} from "@/lib/competitions/competition-guidelines";
import { NAME_CHECK_OPEN } from "@/server/institution-verification/name-check-service";
import {
  assertOperatorHasNoInstitutionRelationship,
  hasOperatorInstitutionRelationship,
  OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
} from "@/server/institution-verification/operator-institution-conflict";
import {
  recordOperatorAuditEntry,
  resolvePlatformOpsActor,
  type ResolvedPlatformOpsActor,
} from "@/server/platform-ops/operator-actor";
import { sliceToQueuePage } from "@/lib/pagination/queue-page";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

const DAY_MS = 24 * 60 * 60 * 1000;
const REPORT_ONCE_INDEX = "competition_reports_competition_id_reporter_user_id_unique_idx";

export type ReportQueueReport = {
  id: string;
  reason: CompetitionReportReason;
  note: string | null;
  reporterEmail: string | null;
  status: "open" | "closed" | "actioned";
  createdAt: Date;
};

export type ReportQueueGroup = {
  competitionId: string;
  title: string;
  competitionSlug: string;
  channel: (typeof competitions.$inferSelect)["channel"];
  claimedAt: Date | null;
  institutionId: string;
  institutionSlug: string;
  institutionDisplayName: string;
  competitionState: "live" | "frozen" | "cancelled" | "unavailable";
  // Whether the public page of the lomba opens for a visitor, by the same rule the public site uses.
  isPubliclyVisible: boolean;
  oldestOpenAt: Date;
  overdue: boolean;
  viewerConflicted: boolean;
  // The contact persons of a hosted competition, so staff can remove a number a report names.
  contacts: CompetitionContactView[];
  reports: ReportQueueReport[];
};

export type ReportQueueFrozen = {
  competitionId: string;
  title: string;
  institutionId: string;
  institutionSlug: string;
  institutionDisplayName: string;
  frozenAt: Date;
  // Null for a freeze that came with a suspension of the institution, which is never overdue.
  decisionDueAt: Date | null;
  overdue: boolean;
  frozenReason: string | null;
  transferInFlight: boolean;
  nameCheckPending: boolean;
  workspaceSuspended: boolean;
  frozenWithFraudOf: { competitionId: string; title: string } | null;
  frozenWithSuspension: boolean;
  frozenAutomatically: boolean;
  viewerConflicted: boolean;
  contacts: CompetitionContactView[];
  reports: ReportQueueReport[];
};

export type ReportQueue = { groups: ReportQueueGroup[]; frozen: ReportQueueFrozen[] };

export type StillFrozenCompetition = {
  competitionId: string;
  title: string;
  institutionSlug: string;
  institutionDisplayName: string;
  frozenAt: Date;
};

const isReportAlreadySent = (error: unknown): boolean => {
  const driverError = findPostgresDriverError(error);
  if (driverError?.code !== "23505") return false;

  const constraint = driverError.constraint_name ?? driverError.constraint ?? "";
  return constraint === REPORT_ONCE_INDEX;
};

const assertCompetitionIsVisibleToReport = async (
  tx: TransactionClient,
  competitionId: string,
): Promise<void> => {
  const [competition] = await tx
    .select({ id: competitions.id })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(and(eq(competitions.id, competitionId), buildPublicVisibilityCondition()))
    .limit(1);

  if (!competition) {
    throw new CompetitionReportError("report_competition_not_found", 404, "Competition not found");
  }
};

const assertReporterIsNotHost = async (
  tx: TransactionClient,
  reporterUserId: string,
  competitionId: string,
): Promise<void> => {
  const isHost = await isCompetitionHost(reporterUserId, competitionId, tx);
  if (!isHost) return;

  throw new CompetitionReportError(
    "report_by_host",
    403,
    "An owner or staff member of the competition's workspace cannot report it",
  );
};

/**
 * One report per account per competition. The session gate refuses a suspended account before this
 * runs, so the service reads no suspension of the reporter.
 */
export const createCompetitionReport = async (
  reporterUserId: string,
  competitionId: string,
  input: { reason: unknown; note: unknown },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ id: string }> => {
  const { reason, note } = parseCompetitionReportInput(input);

  try {
    return await db.transaction(async (tx) => {
      await assertCompetitionIsVisibleToReport(tx, competitionId);
      await assertReporterIsNotHost(tx, reporterUserId, competitionId);

      const [report] = await tx
        .insert(competitionReports)
        .values({ competitionId, reporterUserId, reason, note, createdAt: now })
        .returning({ id: competitionReports.id });

      if (!report) throw new Error("The report insert returned no row");
      return { id: report.id };
    });
  } catch (error) {
    if (!isReportAlreadySent(error)) throw error;

    throw new CompetitionReportError(
      "report_already_sent",
      409,
      "This account has already reported this competition",
    );
  }
};

export const hasViewerReportedCompetition = async (
  userId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const [report] = await db
    .select({ id: competitionReports.id })
    .from(competitionReports)
    .where(
      and(
        eq(competitionReports.competitionId, competitionId),
        eq(competitionReports.reporterUserId, userId),
      ),
    )
    .limit(1);

  return report !== undefined;
};

type ReportQueueRow = {
  id: string;
  reason: string;
  note: string | null;
  status: "open" | "closed" | "actioned";
  createdAt: Date;
  reporterEmail: string | null;
};

const reportColumns = {
  id: competitionReports.id,
  reason: competitionReports.reason,
  note: competitionReports.note,
  status: competitionReports.status,
  createdAt: competitionReports.createdAt,
  reporterEmail: users.email,
};

// The viewer's relationship to the workspace decides what the report shows: a staff member tied to
// the workspace sees the reason, the status and the date, and neither the reporter nor the note.
const toQueueReport = (row: ReportQueueRow, viewerConflicted: boolean): ReportQueueReport => ({
  id: row.id,
  reason: row.reason as CompetitionReportReason,
  note: viewerConflicted ? null : row.note,
  reporterEmail: viewerConflicted ? null : row.reporterEmail,
  status: row.status,
  createdAt: row.createdAt,
});

type ConflictReader = (institutionId: string) => Promise<boolean>;

const makeConflictReader = (
  tx: TransactionClient,
  actor: ResolvedPlatformOpsActor,
): ConflictReader => {
  const conflictByInstitution = new Map<string, boolean>();

  return async (institutionId) => {
    const known = conflictByInstitution.get(institutionId);
    if (known !== undefined) return known;

    const conflicted = await hasOperatorInstitutionRelationship(tx, actor, institutionId);
    conflictByInstitution.set(institutionId, conflicted);
    return conflicted;
  };
};

const isReportWindowOver = (since: Date, now: Date): boolean =>
  since.getTime() + REPORT_OVERDUE_AFTER_DAYS * DAY_MS <= now.getTime();

const freezeDecisionDueAtOf = (frozenAt: Date): Date =>
  new Date(frozenAt.getTime() + REPORT_OVERDUE_AFTER_DAYS * DAY_MS);

const competitionStateOf = (competition: {
  status: string;
  deletedAt: Date | null;
  cancelledAt: Date | null;
  frozenAt: Date | null;
}): ReportQueueGroup["competitionState"] => {
  if (competition.status !== "published" || competition.deletedAt !== null) return "unavailable";
  if (competition.cancelledAt !== null) return "cancelled";
  if (competition.frozenAt !== null) return "frozen";
  return "live";
};

const readContactsOfHostedCompetition = async (
  tx: TransactionClient,
  competitionId: string,
  channel: (typeof competitions.$inferSelect)["channel"],
): Promise<CompetitionContactView[]> => {
  if (channel !== "hosted") return [];
  return listCompetitionContacts(competitionId, tx);
};

// A list read in full, or one page of it. The reads per entry run only for the entries kept.
type ListedPage<T> = { entries: T[]; total: number };

const keepPage = <T>(rows: T[], page: number | undefined, pageSize?: number): ListedPage<T> =>
  page === undefined
    ? { entries: rows, total: rows.length }
    : sliceToQueuePage(rows, page, pageSize);

// The competitions with open reports in the order the queue shows them: the one whose oldest open
// report is newest first. The rows come oldest report first, so a competition's first row is its
// oldest open report.
const competitionIdsByNewestOldestReport = (
  rows: { competitionId: string; createdAt: Date }[],
): string[] => {
  const oldestByCompetition = new Map<string, Date>();
  for (const row of rows) {
    if (!oldestByCompetition.has(row.competitionId)) {
      oldestByCompetition.set(row.competitionId, row.createdAt);
    }
  }
  return [...oldestByCompetition.entries()]
    .sort(
      ([leftId, leftAt], [rightId, rightAt]) =>
        rightAt.getTime() - leftAt.getTime() || leftId.localeCompare(rightId),
    )
    .map(([competitionId]) => competitionId);
};

const readOpenReportGroups = async (
  tx: TransactionClient,
  readConflict: ConflictReader,
  now: Date,
  page?: number,
  pageSize?: number,
): Promise<ListedPage<ReportQueueGroup>> => {
  const rows = await tx
    .select({
      ...reportColumns,
      competitionId: competitions.id,
      title: competitions.title,
      competitionSlug: competitions.slug,
      channel: competitions.channel,
      claimedAt: competitions.claimedAt,
      competitionStatus: competitions.status,
      deletedAt: competitions.deletedAt,
      cancelledAt: competitions.cancelledAt,
      frozenAt: competitions.frozenAt,
      isPubliclyVisible: sql<boolean>`(${buildPublicVisibilityCondition()})`,
      institutionId: institutions.id,
      institutionSlug: institutions.slug,
      institutionDisplayName: institutions.displayName,
    })
    .from(competitionReports)
    .innerJoin(competitions, eq(competitions.id, competitionReports.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .leftJoin(users, eq(users.id, competitionReports.reporterUserId))
    .where(eq(competitionReports.status, "open"))
    .orderBy(asc(competitionReports.createdAt), asc(competitionReports.id));
  const { entries: competitionIdsOnPage, total } = keepPage(
    competitionIdsByNewestOldestReport(rows),
    page,
    pageSize,
  );
  const keptIds = new Set(competitionIdsOnPage);

  const groupByCompetition = new Map<string, ReportQueueGroup>();
  for (const row of rows) {
    if (!keptIds.has(row.competitionId)) continue;
    let group = groupByCompetition.get(row.competitionId);
    if (!group) {
      const viewerConflicted = await readConflict(row.institutionId);
      group = {
        competitionId: row.competitionId,
        title: row.title,
        competitionSlug: row.competitionSlug,
        channel: row.channel,
        claimedAt: row.claimedAt,
        institutionId: row.institutionId,
        institutionSlug: row.institutionSlug,
        institutionDisplayName: row.institutionDisplayName,
        competitionState: competitionStateOf({
          status: row.competitionStatus,
          deletedAt: row.deletedAt,
          cancelledAt: row.cancelledAt,
          frozenAt: row.frozenAt,
        }),
        isPubliclyVisible: row.isPubliclyVisible,
        oldestOpenAt: row.createdAt,
        overdue: isReportWindowOver(row.createdAt, now),
        viewerConflicted,
        contacts: await readContactsOfHostedCompetition(tx, row.competitionId, row.channel),
        reports: [],
      };
      groupByCompetition.set(row.competitionId, group);
    }
    group.reports.push(toQueueReport(row, group.viewerConflicted));
  }

  const groups = [...groupByCompetition.values()].sort(
    (left, right) =>
      right.oldestOpenAt.getTime() - left.oldestOpenAt.getTime() ||
      left.competitionId.localeCompare(right.competitionId),
  );
  return { entries: groups, total };
};

type FreezeAuditMetadata = {
  guidelineItem?: unknown;
  fraudCompetitionId?: unknown;
  withInstitutionSuspension?: unknown;
};

const isFreezeWithSuspension = (metadata: FreezeAuditMetadata | null): boolean =>
  metadata?.withInstitutionSuspension === true;

// The newest row is read because a later freeze of the same competition names its own guideline and its own cause.
const readNewestFreezeAuditMetadata = async (
  db: Database | TransactionClient,
  institutionId: string,
  competitionId: string,
): Promise<FreezeAuditMetadata | null> => {
  const [freezeRow] = await db
    .select({ metadata: platformOpsAuditLogs.metadata })
    .from(platformOpsAuditLogs)
    .where(
      and(
        eq(platformOpsAuditLogs.targetInstitutionId, institutionId),
        eq(platformOpsAuditLogs.eventType, COMPETITION_FROZEN_EVENT),
        sql`${platformOpsAuditLogs.metadata}->>'competitionId' = ${competitionId}`,
      ),
    )
    .orderBy(desc(platformOpsAuditLogs.createdAt), desc(platformOpsAuditLogs.id))
    .limit(1);

  return (freezeRow?.metadata as FreezeAuditMetadata | null | undefined) ?? null;
};

const readFrozenWithFraudOf = async (
  tx: TransactionClient,
  metadata: FreezeAuditMetadata | null,
): Promise<ReportQueueFrozen["frozenWithFraudOf"]> => {
  const fraudCompetitionId = metadata?.fraudCompetitionId;
  if (typeof fraudCompetitionId !== "string") return null;

  const [fraudCompetition] = await tx
    .select({ title: competitions.title })
    .from(competitions)
    .where(eq(competitions.id, fraudCompetitionId))
    .limit(1);

  if (!fraudCompetition) return null;
  return { competitionId: fraudCompetitionId, title: fraudCompetition.title };
};

// A freeze that came with a suspension of the institution or with the fraud of another competition,
// not one staff made for the reports of this competition.
const isFrozenAutomatically = (
  metadata: FreezeAuditMetadata | null,
  frozenWithFraudOf: ReportQueueFrozen["frozenWithFraudOf"],
): boolean => isFreezeWithSuspension(metadata) || frozenWithFraudOf !== null;

const readFrozenCompetitions = async (
  tx: TransactionClient,
  readConflict: ConflictReader,
  now: Date,
  page?: number,
  pageSize?: number,
  onlyInstitutionSlug?: string,
): Promise<ListedPage<ReportQueueFrozen>> => {
  const allFrozenRows = await tx
    .select({
      competitionId: competitions.id,
      title: competitions.title,
      channel: competitions.channel,
      frozenAt: competitions.frozenAt,
      frozenReason: competitions.frozenReason,
      institutionId: institutions.id,
      institutionSlug: institutions.slug,
      institutionDisplayName: institutions.displayName,
      workspaceSuspendedAt: institutions.suspendedAt,
      nameCheckPending: sql<boolean>`${NAME_CHECK_OPEN}`,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        isNotNull(competitions.frozenAt),
        onlyInstitutionSlug === undefined ? undefined : eq(institutions.slug, onlyInstitutionSlug),
      ),
    )
    .orderBy(asc(competitions.frozenAt), asc(competitions.id));
  const { entries: frozenRows, total } = keepPage(allFrozenRows, page, pageSize);

  if (frozenRows.length === 0) return { entries: [], total };

  const reportRows = await tx
    .select({ ...reportColumns, competitionId: competitionReports.competitionId })
    .from(competitionReports)
    .leftJoin(users, eq(users.id, competitionReports.reporterUserId))
    .where(
      and(
        inArray(
          competitionReports.competitionId,
          frozenRows.map((row) => row.competitionId),
        ),
        inArray(competitionReports.status, ["open", "actioned"]),
      ),
    )
    .orderBy(asc(competitionReports.createdAt), asc(competitionReports.id));

  const frozen: ReportQueueFrozen[] = [];
  for (const row of frozenRows) {
    if (row.frozenAt === null) continue;

    const viewerConflicted = await readConflict(row.institutionId);
    const freezeMetadata = await readNewestFreezeAuditMetadata(
      tx,
      row.institutionId,
      row.competitionId,
    );
    const frozenWithSuspension = isFreezeWithSuspension(freezeMetadata);
    const frozenWithFraudOf = await readFrozenWithFraudOf(tx, freezeMetadata);
    const decisionDueAt = frozenWithSuspension ? null : freezeDecisionDueAtOf(row.frozenAt);
    frozen.push({
      competitionId: row.competitionId,
      title: row.title,
      institutionId: row.institutionId,
      institutionSlug: row.institutionSlug,
      institutionDisplayName: row.institutionDisplayName,
      frozenAt: row.frozenAt,
      decisionDueAt,
      overdue: decisionDueAt !== null && decisionDueAt.getTime() <= now.getTime(),
      frozenReason: row.frozenReason,
      transferInFlight: await hasCompetitionPaymentInFlight(row.competitionId, tx),
      nameCheckPending: row.nameCheckPending,
      workspaceSuspended: row.workspaceSuspendedAt !== null,
      frozenWithFraudOf,
      frozenWithSuspension,
      frozenAutomatically: isFrozenAutomatically(freezeMetadata, frozenWithFraudOf),
      viewerConflicted,
      contacts: await readContactsOfHostedCompetition(tx, row.competitionId, row.channel),
      reports: reportRows
        .filter((report) => report.competitionId === row.competitionId)
        .map((report) => toQueueReport(report, viewerConflicted)),
    });
  }
  return { entries: frozen, total };
};

export const listReportQueue = async (
  viewerUserId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<ReportQueue> => {
  return db.transaction(async (tx) => {
    const actor = await resolvePlatformOpsActor(tx, viewerUserId);
    const readConflict = makeConflictReader(tx, actor);

    const groups = await readOpenReportGroups(tx, readConflict, now);
    const frozen = await readFrozenCompetitions(tx, readConflict, now);
    return { groups: groups.entries, frozen: frozen.entries };
  });
};

/**
 * The competitions frozen automatically whose institution is not suspended, oldest freeze first.
 */
export const listStillFrozenCompetitions = async (
  viewerUserId: string,
  db: Database = getDb(),
): Promise<StillFrozenCompetition[]> => {
  return db.transaction(async (tx) => {
    await resolvePlatformOpsActor(tx, viewerUserId);

    const frozenRows = await tx
      .select({
        competitionId: competitions.id,
        title: competitions.title,
        frozenAt: competitions.frozenAt,
        institutionId: institutions.id,
        institutionSlug: institutions.slug,
        institutionDisplayName: institutions.displayName,
      })
      .from(competitions)
      .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
      .where(and(isNotNull(competitions.frozenAt), isNull(institutions.suspendedAt)))
      .orderBy(asc(competitions.frozenAt), asc(competitions.id));

    const stillFrozen: StillFrozenCompetition[] = [];
    for (const { institutionId, frozenAt, ...row } of frozenRows) {
      if (frozenAt === null) continue;
      const metadata = await readNewestFreezeAuditMetadata(tx, institutionId, row.competitionId);
      const frozenWithFraudOf = await readFrozenWithFraudOf(tx, metadata);
      if (isFrozenAutomatically(metadata, frozenWithFraudOf))
        stillFrozen.push({ ...row, frozenAt });
    }
    return stillFrozen;
  });
};

export type ReportQueueSection = keyof ReportQueue;

export const isReportQueueSection = (value: unknown): value is ReportQueueSection =>
  value === "groups" || value === "frozen";

/**
 * One page of one list of the report queue, the other list left empty, and how many entries the
 * list holds. The reads per competition run only for the page. A slug narrows the frozen list to
 * that institution.
 */
export const listReportQueueSection = async (
  viewerUserId: string,
  section: ReportQueueSection,
  page: number,
  db: Database = getDb(),
  now: Date = new Date(),
  pageSize?: number,
  onlyInstitutionSlug?: string,
): Promise<{ reportQueue: ReportQueue; total: number }> => {
  return db.transaction(async (tx) => {
    const actor = await resolvePlatformOpsActor(tx, viewerUserId);
    const readConflict = makeConflictReader(tx, actor);
    if (section === "groups") {
      const groups = await readOpenReportGroups(tx, readConflict, now, page, pageSize);
      return { reportQueue: { groups: groups.entries, frozen: [] }, total: groups.total };
    }
    const frozen = await readFrozenCompetitions(
      tx,
      readConflict,
      now,
      page,
      pageSize,
      onlyInstitutionSlug,
    );
    return { reportQueue: { groups: [], frozen: frozen.entries }, total: frozen.total };
  });
};

/**
 * Closes the open reports of one competition that staff saw, named by id. A report filed after
 * their read is not in `reportIds` and stays open.
 */
export const closeCompetitionReports = async (
  actorUserId: string,
  competitionId: string,
  input: { reportIds: unknown; note: unknown },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ closedReportIds: string[] }> => {
  const { reportIds, note } = parseReportDecisionInput(input);

  return db.transaction(async (tx) => {
    const actor = await resolvePlatformOpsActor(tx, actorUserId);

    const [competition] = await tx
      .select({ institutionId: competitions.institutionId })
      .from(competitions)
      .where(eq(competitions.id, competitionId))
      .limit(1);

    if (!competition) {
      throw new CompetitionReportError(
        "report_competition_not_found",
        404,
        "Competition not found",
      );
    }

    await assertOperatorHasNoInstitutionRelationship(
      tx,
      actor,
      competition.institutionId,
      OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
    );

    const closedRows = await tx
      .update(competitionReports)
      .set({ status: "closed", handledByUserId: actor.userId, handledAt: now, handlingNote: note })
      .where(
        and(
          eq(competitionReports.competitionId, competitionId),
          inArray(competitionReports.id, reportIds),
          eq(competitionReports.status, "open"),
        ),
      )
      .returning({ id: competitionReports.id });

    if (closedRows.length === 0) {
      throw new CompetitionReportError(
        "report_nothing_open",
        409,
        "None of the given reports of this competition is still open",
      );
    }

    const closedReportIds = closedRows.map((row) => row.id);
    await recordOperatorAuditEntry(tx, actor, {
      targetInstitutionId: competition.institutionId,
      eventType: COMPETITION_REPORTS_CLOSED_EVENT,
      reason: note,
      metadata: { competitionId, reportIds: closedReportIds },
    });

    return { closedReportIds };
  });
};

// A freeze that came with a suspension of the institution has no decision date and no note: its
// stored note is the reason of the suspension, which no organizer reads.
export type OrganizerFreezeNotice = {
  decisionDueAt: Date | null;
  guidelineItem: CompetitionGuidelineCode | null;
  staffNote: string | null;
};

/**
 * The freeze as the workspace's owner and staff read it, or null while the competition is not
 * frozen. The staff note reaches no one else because the public competition read never selects it.
 */
export const getOrganizerFreezeNotice = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<OrganizerFreezeNotice | null> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  if (competition.frozenAt === null) return null;

  const [freezeRow] = await db
    .select({ frozenReason: competitions.frozenReason })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);
  const metadata = await readNewestFreezeAuditMetadata(
    db,
    competition.institutionId,
    competitionId,
  );
  const storedItem = metadata?.guidelineItem;
  const isListedItem = typeof storedItem === "string" && isCompetitionGuidelineCode(storedItem);
  const guidelineItem = isListedItem ? storedItem : null;

  if (isFreezeWithSuspension(metadata)) {
    return { decisionDueAt: null, guidelineItem, staffNote: null };
  }

  return {
    decisionDueAt: freezeDecisionDueAtOf(competition.frozenAt),
    guidelineItem,
    staffNote: freezeRow?.frozenReason ?? null,
  };
};
