// Participant document verification.
//
// An organizer asks ONE named participant for ONE named document by a named date. Everything here
// is orthogonal to participation: no function in this file reads or writes
// competition_registrations.status, competition_registrations.internal_review_status, submissions,
// or results. A request never gates anything.
//
// Two access chains guard the surface, and every entry point walks one of them end to end:
//   organizer  institution -> competition -> registration -> request -> file
//   candidate  session user -> request's registration (their own, or their live team's for a
//              once-per-team request) -> request -> file
// Any break in either chain collapses to the same not-found error, so a cross-institution or
// cross-candidate id is indistinguishable from one that does not exist.

import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/registration-documents/registration-document-service");

import { and, asc, desc, eq, exists, inArray, isNotNull, lt, ne, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionDocumentRequestFiles,
  competitionDocumentRequests,
  competitionRegistrations,
  competitionRequiredDocuments,
  competitions,
  institutionAuditLogs,
  institutions,
  teamMemberships,
  teams,
  userProfiles,
  users,
  type CompetitionDocumentRequestFileRecord,
  type CompetitionDocumentRequestRecord,
  type CompetitionDocumentScope,
  type RegistrationDocumentRequestStatus,
} from "@/server/db/schema";
import { logger } from "@/lib/logger";
import { listActiveMemberIdsByTeamId } from "@/server/teams/team-membership-reads";
import { AccessError, staleSessionAccessError } from "@/server/auth/access-core";
import {
  assertCompetitionIsHosted,
  assertCompetitionNotFrozen,
  type CompetitionChannel,
} from "@/server/competitions/competition-access";
import {
  enqueueRegistrationDocumentRequested,
  enqueueRegistrationDocumentReviewed,
  enqueueRegistrationDocumentsRequested,
} from "@/server/async/enqueue";
import { finishAfterResponse } from "@/server/async/finish-after-response";
import { recordOrganizerActivityQuietly } from "@/server/notifications/organizer-activity-batch";
import { assertHostHoldsNoEntry } from "@/server/participants/competition-entry-reads";
import { ownsCompetition } from "@/server/participants/export-service";
import {
  allowedSourceStatesForVerdict,
  candidateMayModifyFiles,
  deriveRequestDisplayStatus,
  isOpenRequestStatus,
  type RegistrationDocumentDisplayState,
} from "@/lib/registration-documents/request-status";
import {
  DOCUMENT_RETENTION_GRACE_DAYS,
  RegistrationDocumentError,
  buildCompetitionObjectPrefix,
  buildRequestObjectPrefix,
  isDocumentAskingPausedUntilStart,
  isRequestClosedByEventStart,
  type DocumentAskingPauseInput,
  type DocumentFileDeclaration,
  type DocumentFileFinalizeInput,
  type DocumentRequestInput,
  type DocumentReviewInput,
} from "@/server/registration-documents/registration-document-core";
import {
  VERIFICATION_DOCUMENT_MAX_BYTES,
  buildContentDisposition,
  extensionMatchesMimeType,
  getFileExtension,
  isAllowedDocumentMimeType,
  mimeTypeForExtension,
  sanitizeFileName,
} from "@/lib/recruiter-verification/verification-document";
import { detectFileType } from "@/server/storage/file-signature";
import {
  deleteObject,
  generatePresignedGetUrl,
  generatePresignedPutUrl,
  headObject,
  isR2Available,
  listObjects,
  readObjectHead,
} from "@/server/storage/r2.client";

const PRESIGNED_UPLOAD_EXPIRY_SECONDS = 300;
const PRESIGNED_DOWNLOAD_EXPIRY_SECONDS = 300;
const SIGNATURE_READ_BYTES = 4096;

const assertStorageAvailable = (): void => {
  if (!isR2Available()) {
    throw new RegistrationDocumentError(
      "document_request_storage_unavailable",
      503,
      "Document storage is unavailable",
    );
  }
};

const notFound = (): never => {
  throw new RegistrationDocumentError("document_request_not_found", 404, "Request not found");
};

// Serializes concurrent creates against one participant. The one-open-request rule counts rows
// that do not exist yet, so an optimistic compare-and-set has no shared row to serialize on; the
// partial unique index sits behind this as a second line of defence.
const acquireRequestLock = async (
  tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
  registrationId: string,
): Promise<void> => {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${`reg_doc_request:${registrationId}`}))`,
  );
};

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export type DocumentRequestFileView = {
  id: string;
  originalFileName: string;
  fileSizeBytes: number;
  contentType: string;
  createdAt: Date;
  uploaderName: string | null;
};

export type DocumentRequestView = {
  id: string;
  registrationId: string;
  title: string;
  instructions: string | null;
  dueAt: Date;
  status: RegistrationDocumentRequestStatus;
  scope: CompetitionDocumentScope;
  display: RegistrationDocumentDisplayState;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  revisionCount: number;
  createdAt: Date;
  files: DocumentRequestFileView[];
};

const REQUEST_COLUMNS = {
  id: competitionDocumentRequests.id,
  registrationId: competitionDocumentRequests.registrationId,
  title: competitionDocumentRequests.title,
  instructions: competitionDocumentRequests.instructions,
  dueAt: competitionDocumentRequests.dueAt,
  status: competitionDocumentRequests.status,
  scope: competitionDocumentRequests.scope,
  submittedAt: competitionDocumentRequests.submittedAt,
  reviewedAt: competitionDocumentRequests.reviewedAt,
  reviewNote: competitionDocumentRequests.reviewNote,
  revisionCount: competitionDocumentRequests.revisionCount,
  createdAt: competitionDocumentRequests.createdAt,
} as const;

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

type RequestRow = {
  id: string;
  registrationId: string;
  title: string;
  instructions: string | null;
  dueAt: Date;
  status: RegistrationDocumentRequestStatus;
  scope: CompetitionDocumentScope;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  revisionCount: number;
  createdAt: Date;
};

const loadFilesByRequestIds = async (
  requestIds: string[],
  db: Database,
): Promise<Map<string, DocumentRequestFileView[]>> => {
  const byRequest = new Map<string, DocumentRequestFileView[]>();
  if (requestIds.length === 0) return byRequest;

  const rows = await db
    .select({
      id: competitionDocumentRequestFiles.id,
      requestId: competitionDocumentRequestFiles.requestId,
      originalFileName: competitionDocumentRequestFiles.originalFileName,
      fileSizeBytes: competitionDocumentRequestFiles.fileSizeBytes,
      contentType: competitionDocumentRequestFiles.contentType,
      createdAt: competitionDocumentRequestFiles.createdAt,
      uploaderName: sql<string | null>`coalesce(${userProfiles.displayName}, ${users.username})`,
    })
    .from(competitionDocumentRequestFiles)
    .leftJoin(users, eq(users.id, competitionDocumentRequestFiles.uploadedByUserId))
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(inArray(competitionDocumentRequestFiles.requestId, requestIds))
    .orderBy(competitionDocumentRequestFiles.createdAt);

  for (const row of rows) {
    const list = byRequest.get(row.requestId) ?? [];
    list.push({
      id: row.id,
      originalFileName: row.originalFileName,
      fileSizeBytes: row.fileSizeBytes,
      contentType: row.contentType,
      createdAt: row.createdAt,
      uploaderName: row.uploaderName,
    });
    byRequest.set(row.requestId, list);
  }
  return byRequest;
};

const toRequestView = <File>(
  row: RequestRow,
  files: File[],
  now: Date,
): Omit<DocumentRequestView, "files"> & { files: File[] } => ({
  ...row,
  display: deriveRequestDisplayStatus(row, now),
  files,
});

// Walks institution -> competition -> registration -> request. Returns null on any break.
const loadRequestForInstitution = async (
  institutionId: string,
  requestId: string,
  db: Database,
): Promise<{ row: RequestRow; competitionId: string; candidateUserId: string } | null> => {
  const [found] = await db
    .select({
      ...REQUEST_COLUMNS,
      competitionId: competitions.id,
      candidateUserId: competitionRegistrations.studentId,
    })
    .from(competitionDocumentRequests)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionDocumentRequests.registrationId),
    )
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .where(
      and(
        eq(competitionDocumentRequests.id, requestId),
        eq(competitions.institutionId, institutionId),
      ),
    )
    .limit(1);

  if (!found) return null;
  const { competitionId, candidateUserId, ...row } = found;
  return { row, competitionId, candidateUserId };
};

const allOf = (conditions: SQL[]): SQL => sql`(${sql.join(conditions, sql` and `)})`;

const callerRegistration = alias(competitionRegistrations, "caller");
const callerMembership = alias(teamMemberships, "membership");

// The id of the caller's own live registration on the team that holds the request's registration,
// or null. Reads the anchor registration (competitionRegistrations) of the enclosing query, whose
// team and competition it must share. The membership is read in the same statement, so a member
// removed a moment ago is refused by this very read.
// Mirrors isActiveTeamMember (team-membership-reads.ts) as a correlated subquery.
const callerLiveTeamRegistrationId = (db: Database, userId: string): SQL<string | null> => {
  const activeMembershipOnAnchorTeam = db
    .select({ id: callerMembership.id })
    .from(callerMembership)
    .where(
      and(
        eq(callerMembership.teamId, competitionRegistrations.teamId),
        eq(callerMembership.userId, userId),
        eq(callerMembership.status, "active"),
      ),
    );
  const liveRegistrationOnAnchorTeam = db
    .select({ id: callerRegistration.id })
    .from(callerRegistration)
    .where(
      and(
        eq(callerRegistration.studentId, userId),
        ne(callerRegistration.status, "cancelled"),
        eq(callerRegistration.teamId, competitionRegistrations.teamId),
        eq(callerRegistration.competitionId, competitionRegistrations.competitionId),
        exists(activeMembershipOnAnchorTeam),
      ),
    )
    .limit(1);
  return sql<string | null>`${liveRegistrationOnAnchorTeam}`;
};

// Who may act on a request, written once for every candidate read and write. The query must join
// competitionDocumentRequests to competitionRegistrations on the request's registration (the
// anchor row). Access holds on either rule:
//   owner  the caller owns the anchor registration, which must be live for a once-per-team request
//   team   the request is once-per-team, the anchor is a live team registration, and the caller
//          holds a live registration and an active membership on that same team
// The team is always read from the anchor row on the server. With `registrationId` set, the rule
// that grants access must also be the one that reaches that registration.
const requestAccessCondition = (db: Database, userId: string, registrationId?: string): SQL => {
  const callerTeamRegistrationId = callerLiveTeamRegistrationId(db, userId);
  const anchorLiveWhenOncePerTeam = sql`(${ne(competitionDocumentRequests.scope, "once_per_team")} or ${ne(competitionRegistrations.status, "cancelled")})`;
  const ownerRule = allOf([
    eq(competitionRegistrations.studentId, userId),
    anchorLiveWhenOncePerTeam,
    ...(registrationId ? [eq(competitionRegistrations.id, registrationId)] : []),
  ]);
  const teamRule = allOf([
    ne(competitionRegistrations.status, "cancelled"),
    isNotNull(competitionRegistrations.teamId),
    eq(competitionDocumentRequests.scope, "once_per_team"),
    registrationId
      ? sql`${callerTeamRegistrationId} = ${registrationId}`
      : sql`${callerTeamRegistrationId} is not null`,
  ]);
  return sql`(${ownerRule} or ${teamRule})`;
};

// The caller's own registration through which access was granted.
const callerRegistrationIdColumn = (db: Database, userId: string): SQL<string> => sql<string>`(
  case
    when ${competitionRegistrations.studentId} = ${userId} then ${competitionRegistrations.id}
    else ${callerLiveTeamRegistrationId(db, userId)}
  end
)`;

type CandidateRequestRow = RequestRow & {
  competitionId: string;
  registrationStatus: "confirmed" | "cancelled" | "pending_payment";
  eventStartAt: Date | null;
  callerRegistrationId: string;
};

// Walks session user -> request through requestAccessCondition. Returns null on any break, so a
// request the caller may not act on is indistinguishable from one that does not exist.
// Carries competitionId because the storage key is competition-scoped for retention.
const loadRequestForCandidate = async (
  userId: string,
  requestId: string,
  db: Database,
): Promise<CandidateRequestRow | null> => {
  const [found] = await db
    .select({
      ...REQUEST_COLUMNS,
      competitionId: competitionRegistrations.competitionId,
      registrationStatus: competitionRegistrations.status,
      eventStartAt: competitions.eventStartAt,
      callerRegistrationId: callerRegistrationIdColumn(db, userId),
    })
    .from(competitionDocumentRequests)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionDocumentRequests.registrationId),
    )
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .where(and(eq(competitionDocumentRequests.id, requestId), requestAccessCondition(db, userId)))
    .limit(1);

  return found ?? null;
};

const assertDocumentHostHoldsNoEntry = (
  db: Database,
  actorUserId: string,
  competitionId: string,
): Promise<void> =>
  assertHostHoldsNoEntry(
    db,
    actorUserId,
    competitionId,
    (code, message) => new RegistrationDocumentError(code, 403, message),
  );

// Organizer-side read. Scoped to one competition the institution owns, and optionally narrowed to
// a single participant for their detail page, to the listed registrations or to one cabang. Refuses
// a reader who holds an entry in the competition.
export const listDocumentRequestsForCompetition = async (
  institutionId: string,
  actorUserId: string,
  competitionId: string,
  options: { registrationId?: string; registrationIds?: string[]; categoryId?: string } = {},
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<DocumentRequestView[]> => {
  await assertDocumentHostHoldsNoEntry(db, actorUserId, competitionId);
  if (options.registrationIds?.length === 0) return [];
  const rows = await db
    .select(REQUEST_COLUMNS)
    .from(competitionDocumentRequests)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionDocumentRequests.registrationId),
    )
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .where(
      and(
        eq(competitions.id, competitionId),
        eq(competitions.institutionId, institutionId),
        ...(options.registrationId
          ? [eq(competitionDocumentRequests.registrationId, options.registrationId)]
          : []),
        ...(options.registrationIds
          ? [inArray(competitionDocumentRequests.registrationId, options.registrationIds)]
          : []),
        ...(options.categoryId
          ? [eq(competitionRegistrations.categoryId, options.categoryId)]
          : []),
      ),
    )
    .orderBy(desc(competitionDocumentRequests.createdAt));

  const files = await loadFilesByRequestIds(
    rows.map((row) => row.id),
    db,
  );
  return rows.map((row) => toRequestView(row, files.get(row.id) ?? [], now));
};

// Who may receive a new document request: every registration of the institution's own competition
// that is not cancelled, and only the cabang given when one is.
const documentRequestEligibilityConditions = (
  institutionId: string,
  competitionId: string,
  categoryId?: string,
): SQL =>
  allOf([
    eq(competitionRegistrations.competitionId, competitionId),
    eq(competitions.institutionId, institutionId),
    ne(competitionRegistrations.status, "cancelled"),
    ...(categoryId ? [eq(competitionRegistrations.categoryId, categoryId)] : []),
  ]);

// A candidate's file view never names the uploader: only the host sees who uploaded a file.
export type CandidateDocumentRequestFileView = Omit<DocumentRequestFileView, "uploaderName">;

// What a candidate sees of a request, plus whether the event start has closed its uploads.
export type CandidateDocumentRequestView = Omit<DocumentRequestView, "files"> & {
  files: CandidateDocumentRequestFileView[];
  uploadsClosedAtStart: boolean;
};

const CANDIDATE_REQUEST_COLUMNS = {
  ...REQUEST_COLUMNS,
  eventStartAt: competitions.eventStartAt,
} as const;

const toCandidateRequestView = (
  row: RequestRow & { eventStartAt: Date | null },
  files: DocumentRequestFileView[],
  now: Date,
): CandidateDocumentRequestView => {
  const { eventStartAt, ...request } = row;
  const filesWithoutUploader: CandidateDocumentRequestFileView[] = files.map((file) => ({
    id: file.id,
    originalFileName: file.originalFileName,
    fileSizeBytes: file.fileSizeBytes,
    contentType: file.contentType,
    createdAt: file.createdAt,
  }));
  return {
    ...toRequestView(request, filesWithoutUploader, now),
    uploadsClosedAtStart: isRequestClosedByEventStart(request.createdAt, eventStartAt, now),
  };
};

export const listDocumentRequestsForCandidate = async (
  userId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<CandidateDocumentRequestView[]> => {
  const rows = await db
    .select(CANDIDATE_REQUEST_COLUMNS)
    .from(competitionDocumentRequests)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionDocumentRequests.registrationId),
    )
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .where(requestAccessCondition(db, userId))
    .orderBy(desc(competitionDocumentRequests.createdAt));

  const files = await loadFilesByRequestIds(
    rows.map((row) => row.id),
    db,
  );
  return rows.map((row) => toCandidateRequestView(row, files.get(row.id) ?? [], now));
};

// Requests attached to one registration, for the candidate's own registration page.
export const listDocumentRequestsForRegistration = async (
  userId: string,
  registrationId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<CandidateDocumentRequestView[]> => {
  const rows = await db
    .select(CANDIDATE_REQUEST_COLUMNS)
    .from(competitionDocumentRequests)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionDocumentRequests.registrationId),
    )
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .where(requestAccessCondition(db, userId, registrationId))
    .orderBy(desc(competitionDocumentRequests.createdAt));

  const files = await loadFilesByRequestIds(
    rows.map((row) => row.id),
    db,
  );
  return rows.map((row) => toCandidateRequestView(row, files.get(row.id) ?? [], now));
};

// ---------------------------------------------------------------------------
// Organizer writes
// ---------------------------------------------------------------------------

export type BatchRequestOutcome = {
  created: Array<{ requestId: string; registrationId: string }>;
  // Participants the batch could not target, each with the reason. A skip is reported, never
  // thrown: one participant who already holds an open request must not cost the other ninety-five
  // theirs.
  skipped: Array<{ registrationId: string; reason: "already_open" | "not_in_competition" }>;
};

type CompetitionContext = {
  title: string;
  institutionName: string;
  eventStartAt: Date | null;
  channel: CompetitionChannel;
};

const loadCompetitionContext = async (
  institutionId: string,
  competitionId: string,
  db: Database,
): Promise<CompetitionContext | null> => {
  const [row] = await db
    .select({
      title: competitions.title,
      displayName: institutions.displayName,
      eventStartAt: competitions.eventStartAt,
      channel: competitions.channel,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(and(eq(competitions.id, competitionId), eq(competitions.institutionId, institutionId)))
    .limit(1);

  if (!row) return null;
  return {
    title: row.title,
    institutionName: row.displayName,
    eventStartAt: row.eventStartAt,
    channel: row.channel,
  };
};

const dueAfterEventStartError = (): RegistrationDocumentError =>
  new RegistrationDocumentError(
    "document_due_after_event_start",
    422,
    "Batas unggah tidak boleh setelah acara dimulai.",
  );

const uploadsClosedError = (): RegistrationDocumentError =>
  new RegistrationDocumentError(
    "document_uploads_closed",
    409,
    "Unggahan dokumen ditutup saat acara dimulai.",
  );

// A request asked before the event start may not carry a due date after it.
const assertDueDateNotAfterEventStart = (
  dueAt: Date,
  requestCreatedAt: Date,
  eventStartAt: Date | null,
): void => {
  if (eventStartAt === null) return;
  const askedBeforeStart = requestCreatedAt.getTime() < eventStartAt.getTime();
  if (askedBeforeStart && dueAt.getTime() > eventStartAt.getTime()) {
    throw dueAfterEventStartError();
  }
};

/**
 * True when any of the registrations is between its close and the event start, each judged on the
 * close of its cabang.
 */
export const isAnyRegistrationInAskingPause = async (
  db: DatabaseOrTransaction,
  competitionId: string,
  competition: DocumentAskingPauseInput,
  registrationIds: string[],
  now: Date,
): Promise<boolean> => {
  const askedRows = await db
    .select({ registrationEndAt: competitionCategories.registrationEndAt })
    .from(competitionRegistrations)
    .innerJoin(
      competitionCategories,
      and(
        eq(competitionCategories.id, competitionRegistrations.categoryId),
        eq(competitionCategories.competitionId, competitionRegistrations.competitionId),
      ),
    )
    .where(
      and(
        inArray(competitionRegistrations.id, registrationIds),
        eq(competitionRegistrations.competitionId, competitionId),
      ),
    );

  return askedRows.some((row) =>
    isDocumentAskingPausedUntilStart(
      {
        status: competition.status,
        registrationEndAt: row.registrationEndAt,
        eventStartAt: competition.eventStartAt,
      },
      now,
    ),
  );
};

export const assertAskingNotPausedUntilStart = async (
  tx: TransactionClient,
  competitionId: string,
  registrationIds: string[],
  now: Date,
): Promise<void> => {
  const [competition] = await tx
    .select({
      status: competitions.status,
      registrationEndAt: competitions.registrationEndAt,
      eventStartAt: competitions.eventStartAt,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);

  if (!competition) return notFound();

  if (
    !(await isAnyRegistrationInAskingPause(tx, competitionId, competition, registrationIds, now))
  ) {
    return;
  }
  throw new RegistrationDocumentError(
    "document_request_closed_until_start",
    409,
    "Dokumen baru tidak dapat diminta sejak pendaftaran ditutup sampai acara dimulai.",
  );
};

// Spreads the named team registrations over their team by the chosen scope: every non-cancelled
// member row, or the captain's row alone. Individuals, and every row when no scope is chosen, stay
// as named.
const applyTeamScopeToTargets = async (
  db: Database,
  competitionId: string,
  named: Array<{ id: string; studentId: string; teamId: string | null }>,
  teamScope: DocumentRequestInput["teamScope"],
): Promise<Array<{ id: string; studentId: string; teamId: string | null }>> => {
  const teamIds = [...new Set(named.flatMap((row) => (row.teamId ? [row.teamId] : [])))];
  if (teamScope === undefined || teamIds.length === 0) return named;

  const teamRows = await db
    .select({
      id: competitionRegistrations.id,
      studentId: competitionRegistrations.studentId,
      teamId: competitionRegistrations.teamId,
    })
    .from(competitionRegistrations)
    .innerJoin(teams, eq(teams.id, competitionRegistrations.teamId))
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        inArray(competitionRegistrations.teamId, teamIds),
        ne(competitionRegistrations.status, "cancelled"),
        ...(teamScope === "once_per_team"
          ? [eq(competitionRegistrations.studentId, teams.captainId)]
          : []),
      ),
    );

  const individuals = named.filter((row) => row.teamId === null);
  const byId = new Map([...individuals, ...teamRows].map((row) => [row.id, row]));
  return [...byId.values()];
};

type AskedRowToNotify = {
  studentId: string;
  teamId: string | null;
  scope: CompetitionDocumentScope;
};

// A once_per_team request sits on the captain's row, but any member may upload it, so every
// active member is told. An each_member request tells the student of its own row.
const loadNoticeRecipientsResolver = async (
  db: Database,
  askedRows: AskedRowToNotify[],
): Promise<(askedRow: AskedRowToNotify) => string[]> => {
  const wholeTeamIds = askedRows.flatMap((row) =>
    row.scope === "once_per_team" && row.teamId !== null ? [row.teamId] : [],
  );
  const activeMemberIdsByTeamId = await listActiveMemberIdsByTeamId(db, [...new Set(wholeTeamIds)]);

  return (askedRow) => {
    if (askedRow.scope !== "once_per_team" || askedRow.teamId === null) {
      return [askedRow.studentId];
    }
    return activeMemberIdsByTeamId.get(askedRow.teamId) ?? [];
  };
};

// Fire-and-forget: a failure of the member read or of an enqueue is logged and never reaches the
// organizer, whose rows are already committed.
const notifyRecipientsOfCreatedRequests = async (
  db: Database,
  context: CompetitionContext,
  input: DocumentRequestInput,
  createdRows: Array<{ requestId: string; askedRow: AskedRowToNotify }>,
  now: Date,
): Promise<void> => {
  try {
    const resolveRecipients = await loadNoticeRecipientsResolver(
      db,
      createdRows.map((row) => row.askedRow),
    );
    for (const { requestId, askedRow } of createdRows) {
      for (const userId of resolveRecipients(askedRow)) {
        finishAfterResponse(
          enqueueRegistrationDocumentRequested({
            requestId,
            userId,
            competitionTitle: context.title,
            institutionName: context.institutionName,
            title: input.title,
            instructions: input.instructions,
            dueAtIso: input.dueAt.toISOString(),
            epoch: now.getTime(),
          }).catch((error: unknown) => {
            logger.warn("registration.document.requested.enqueue_failed", {
              requestId,
              error: error instanceof Error ? error.message : String(error),
            });
          }),
        );
      }
    }
  } catch (error) {
    logger.warn("registration.document.requested.enqueue_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

/**
 * Creates one document request per named participant.
 *
 * Registration ids are locked in sorted order so two overlapping batches can never deadlock, and
 * the whole batch shares a transaction: every audit row lands with its request or none does. A
 * participant who already holds an open request with the same title, or who is not registered for
 * this competition, is reported in `skipped` rather than failing the batch.
 *
 * Notifications are enqueued after commit and are fire-and-forget — an enqueue failure must never
 * fail the organizer's request or roll back a committed row.
 */
export const createDocumentRequestsForRegistrations = async (
  institutionId: string,
  competitionId: string,
  actorUserId: string,
  registrationIds: string[],
  input: DocumentRequestInput,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<BatchRequestOutcome> => {
  const context = await loadCompetitionContext(institutionId, competitionId, db);
  if (!context) return notFound();
  await assertDocumentHostHoldsNoEntry(db, actorUserId, competitionId);
  assertCompetitionIsHosted(
    context,
    (code, message) => new RegistrationDocumentError(code, 409, message),
  );
  await assertCompetitionNotFrozen(
    db,
    competitionId,
    (code, message) => new RegistrationDocumentError(code, 409, message),
  );
  assertDueDateNotAfterEventStart(input.dueAt, now, context.eventStartAt);

  const registrations = await db
    .select({
      id: competitionRegistrations.id,
      studentId: competitionRegistrations.studentId,
      teamId: competitionRegistrations.teamId,
    })
    .from(competitionRegistrations)
    .where(
      and(
        inArray(competitionRegistrations.id, registrationIds),
        eq(competitionRegistrations.competitionId, competitionId),
      ),
    );

  const namedIds = new Set(registrations.map((row) => row.id));
  const outcome: BatchRequestOutcome = { created: [], skipped: [] };

  for (const registrationId of registrationIds) {
    if (!namedIds.has(registrationId)) {
      outcome.skipped.push({ registrationId, reason: "not_in_competition" });
    }
  }

  const askedRegistrations = await applyTeamScopeToTargets(
    db,
    competitionId,
    registrations,
    input.teamScope,
  );
  const candidateByRegistration = new Map(askedRegistrations.map((row) => [row.id, row.studentId]));
  const teamIdByRegistration = new Map(askedRegistrations.map((row) => [row.id, row.teamId]));
  const targets = [...candidateByRegistration.keys()].sort();
  if (targets.length === 0) return outcome;

  const scopeByRegistration = new Map<string, CompetitionDocumentScope>();

  await db.transaction(async (tx) => {
    await assertAskingNotPausedUntilStart(tx, competitionId, targets, now);

    for (const registrationId of targets) {
      await acquireRequestLock(tx, registrationId);

      const [open] = await tx
        .select({ id: competitionDocumentRequests.id })
        .from(competitionDocumentRequests)
        .where(
          and(
            eq(competitionDocumentRequests.registrationId, registrationId),
            eq(competitionDocumentRequests.title, input.title),
            inArray(competitionDocumentRequests.status, ["requested", "submitted"]),
          ),
        )
        .limit(1);

      if (open) {
        outcome.skipped.push({ registrationId, reason: "already_open" });
        continue;
      }

      const askedForWholeTeam =
        input.teamScope === "once_per_team" && Boolean(teamIdByRegistration.get(registrationId));

      const scope = askedForWholeTeam ? "once_per_team" : "each_member";

      const [inserted] = await tx
        .insert(competitionDocumentRequests)
        .values({
          registrationId,
          title: input.title,
          instructions: input.instructions,
          dueAt: input.dueAt,
          status: "requested",
          scope,
          requestedByUserId: actorUserId,
        })
        .returning({ id: competitionDocumentRequests.id });

      if (!inserted) throw new Error("document request insert returned no row");
      scopeByRegistration.set(registrationId, scope);

      await tx.insert(institutionAuditLogs).values({
        institutionId,
        actorUserId,
        action: "document_request.created",
        metadata: {
          competitionId,
          registrationId,
          requestId: inserted.id,
          title: input.title,
          dueAt: input.dueAt.toISOString(),
        },
      });

      outcome.created.push({ requestId: inserted.id, registrationId });
    }
  });

  const createdRows = outcome.created.flatMap((created) => {
    const studentId = candidateByRegistration.get(created.registrationId);
    const scope = scopeByRegistration.get(created.registrationId);
    if (!studentId || !scope) return [];
    const teamId = teamIdByRegistration.get(created.registrationId) ?? null;
    return [{ requestId: created.requestId, askedRow: { studentId, teamId, scope } }];
  });
  await notifyRecipientsOfCreatedRequests(db, context, input, createdRows, now);

  return outcome;
};

// Single-participant create. A skip is a 409 here, because the organizer named one person and is
// entitled to know the ask did not land.
export const createDocumentRequest = async (
  institutionId: string,
  competitionId: string,
  actorUserId: string,
  registrationId: string,
  input: DocumentRequestInput,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ requestId: string }> => {
  const outcome = await createDocumentRequestsForRegistrations(
    institutionId,
    competitionId,
    actorUserId,
    [registrationId],
    input,
    db,
    now,
  );

  const created = outcome.created[0];
  if (created) return { requestId: created.requestId };

  const skip = outcome.skipped[0];
  if (skip?.reason === "already_open") {
    throw new RegistrationDocumentError(
      "document_request_already_open",
      409,
      "This participant already has an open document request with this title",
    );
  }
  return notFound();
};

/**
 * Records the verdict on a request.
 *
 * The two verdicts have deliberately different source states. `accept` requires an upload to
 * accept. `reject` does not: a request that was never answered and a document that was answered
 * and judged insufficient are both legitimate grounds, and an institution running zero tolerance
 * must be able to refuse a file that is present, on time and perfectly legible. Nothing here
 * treats the existence of a file as an argument for accepting it.
 *
 * A rejection that allows another attempt returns the request to `requested` with a fresh
 * deadline, retains the reason so the candidate keeps seeing what was wrong, increments
 * revision_count, and clears submitted_at so the next upload stamps its own time.
 */
export const reviewDocumentRequest = async (
  institutionId: string,
  actorUserId: string,
  requestId: string,
  review: DocumentReviewInput,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<DocumentRequestView> => {
  const found = await loadRequestForInstitution(institutionId, requestId, db);
  if (!found) return notFound();
  await assertDocumentHostHoldsNoEntry(db, actorUserId, found.competitionId);
  await assertCompetitionNotFrozen(
    db,
    found.competitionId,
    (code, message) => new RegistrationDocumentError(code, 409, message),
  );

  const allowedFrom = allowedSourceStatesForVerdict(review.verdict);

  const reopening = review.verdict === "reject" && review.allowReupload;
  const nextStatus: RegistrationDocumentRequestStatus = reopening
    ? "requested"
    : review.verdict === "accept"
      ? "accepted"
      : "rejected";

  const context = await loadCompetitionContext(institutionId, found.competitionId, db);
  if (reopening) {
    const eventStartAt = context?.eventStartAt ?? null;
    if (isRequestClosedByEventStart(found.row.createdAt, eventStartAt, now)) {
      throw uploadsClosedError();
    }
    assertDueDateNotAfterEventStart(review.dueAt, found.row.createdAt, eventStartAt);
  }

  const updated = await db.transaction(async (tx) => {
    const rows = await tx
      .update(competitionDocumentRequests)
      .set({
        status: nextStatus,
        reviewNote: review.note,
        reviewedByUserId: actorUserId,
        reviewedAt: now,
        ...(reopening
          ? {
              dueAt: review.dueAt,
              submittedAt: null,
              revisionCount: sql`${competitionDocumentRequests.revisionCount} + 1`,
            }
          : {}),
        updatedAt: now,
      })
      .where(
        and(
          eq(competitionDocumentRequests.id, requestId),
          inArray(competitionDocumentRequests.status, allowedFrom),
        ),
      )
      .returning(REQUEST_COLUMNS);

    const row = rows[0];
    if (!row) {
      throw new RegistrationDocumentError(
        "document_request_wrong_status",
        409,
        review.verdict === "accept"
          ? "Only a request with an uploaded document can be accepted"
          : "This request has already been decided",
      );
    }

    await tx.insert(institutionAuditLogs).values({
      institutionId,
      actorUserId,
      action: "document_request.reviewed",
      metadata: {
        competitionId: found.competitionId,
        registrationId: found.row.registrationId,
        requestId,
        verdict: review.verdict,
        reopened: reopening,
        note: review.verdict === "reject" ? review.note : null,
      },
    });

    return row;
  });

  const files = await loadFilesByRequestIds([requestId], db);

  finishAfterResponse(
    enqueueRegistrationDocumentReviewed({
      requestId,
      userId: found.candidateUserId,
      competitionTitle: context?.title ?? "",
      title: found.row.title,
      outcome: reopening
        ? "revision_requested"
        : review.verdict === "accept"
          ? "accepted"
          : "rejected",
      reviewNote: review.note,
      dueAtIso: reopening ? review.dueAt.toISOString() : null,
      epoch: now.getTime(),
    }).catch((error: unknown) => {
      logger.warn("registration.document.reviewed.enqueue_failed", {
        requestId,
        error: error instanceof Error ? error.message : String(error),
      });
    }),
  );

  return toRequestView(updated, files.get(requestId) ?? [], now);
};

// Pushes an open request's deadline out. Reachable from `requested` and `submitted` — extending a
// request whose document is already in hand is harmless, and blocking it would only be a puzzle.
export const extendDocumentRequestDeadline = async (
  institutionId: string,
  actorUserId: string,
  requestId: string,
  dueAt: Date,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<DocumentRequestView> => {
  const found = await loadRequestForInstitution(institutionId, requestId, db);
  if (!found) return notFound();
  await assertDocumentHostHoldsNoEntry(db, actorUserId, found.competitionId);
  await assertCompetitionNotFrozen(
    db,
    found.competitionId,
    (code, message) => new RegistrationDocumentError(code, 409, message),
  );
  const context = await loadCompetitionContext(institutionId, found.competitionId, db);
  assertDueDateNotAfterEventStart(dueAt, found.row.createdAt, context?.eventStartAt ?? null);

  const updated = await db.transaction(async (tx) => {
    const rows = await tx
      .update(competitionDocumentRequests)
      .set({ dueAt, updatedAt: now })
      .where(
        and(
          eq(competitionDocumentRequests.id, requestId),
          inArray(competitionDocumentRequests.status, ["requested", "submitted"]),
        ),
      )
      .returning(REQUEST_COLUMNS);

    const row = rows[0];
    if (!row) {
      throw new RegistrationDocumentError(
        "document_request_wrong_status",
        409,
        "Only an open request can have its deadline extended",
      );
    }

    await tx.insert(institutionAuditLogs).values({
      institutionId,
      actorUserId,
      action: "document_request.deadline_extended",
      metadata: {
        competitionId: found.competitionId,
        registrationId: found.row.registrationId,
        requestId,
        dueAt: dueAt.toISOString(),
      },
    });

    return row;
  });

  const files = await loadFilesByRequestIds([requestId], db);
  return toRequestView(updated, files.get(requestId) ?? [], now);
};

// Withdraws a request the organizer no longer needs. Distinct from a rejection: nothing is being
// judged, so no reason is required and no verdict notification is sent.
export const cancelDocumentRequest = async (
  institutionId: string,
  actorUserId: string,
  requestId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<DocumentRequestView> => {
  const found = await loadRequestForInstitution(institutionId, requestId, db);
  if (!found) return notFound();
  await assertDocumentHostHoldsNoEntry(db, actorUserId, found.competitionId);
  await assertCompetitionNotFrozen(
    db,
    found.competitionId,
    (code, message) => new RegistrationDocumentError(code, 409, message),
  );

  const updated = await db.transaction(async (tx) => {
    const rows = await tx
      .update(competitionDocumentRequests)
      .set({ status: "cancelled", updatedAt: now })
      .where(
        and(
          eq(competitionDocumentRequests.id, requestId),
          inArray(competitionDocumentRequests.status, ["requested", "submitted"]),
        ),
      )
      .returning(REQUEST_COLUMNS);

    const row = rows[0];
    if (!row) {
      throw new RegistrationDocumentError(
        "document_request_wrong_status",
        409,
        "Only an open request can be withdrawn",
      );
    }

    await tx.insert(institutionAuditLogs).values({
      institutionId,
      actorUserId,
      action: "document_request.cancelled",
      metadata: {
        competitionId: found.competitionId,
        registrationId: found.row.registrationId,
        requestId,
      },
    });

    return row;
  });

  const files = await loadFilesByRequestIds([requestId], db);
  return toRequestView(updated, files.get(requestId) ?? [], now);
};

// One file of one request. A file of another request is not found, whatever else the caller may
// reach.
const findRequestFile = async (
  requestId: string,
  fileId: string,
  db: Database,
): Promise<{ r2Key: string; originalFileName: string; contentType: string }> => {
  const [file] = await db
    .select({
      r2Key: competitionDocumentRequestFiles.r2Key,
      originalFileName: competitionDocumentRequestFiles.originalFileName,
      contentType: competitionDocumentRequestFiles.contentType,
    })
    .from(competitionDocumentRequestFiles)
    .where(
      and(
        eq(competitionDocumentRequestFiles.id, fileId),
        eq(competitionDocumentRequestFiles.requestId, requestId),
      ),
    )
    .limit(1);

  if (!file) {
    throw new RegistrationDocumentError(
      "document_request_file_not_found",
      404,
      "Document not found",
    );
  }

  return file;
};

const presignRequestFile = (
  file: { r2Key: string; originalFileName: string; contentType: string },
  disposition: "inline" | "attachment",
): Promise<string> =>
  generatePresignedGetUrl(file.r2Key, PRESIGNED_DOWNLOAD_EXPIRY_SECONDS, {
    responseContentType: file.contentType,
    responseContentDisposition: buildContentDisposition(disposition, file.originalFileName),
  });

/**
 * Mints a short-lived presigned GET for one attached file, for an organizer who owns the
 * competition.
 *
 * The access is audited. Every other read in the app goes unrecorded, but this one hands an
 * organizer a student's identity document, and "who opened this person's ID card" has to be an
 * answerable question. The audit row is written before the URL is minted, so a storage failure
 * cannot produce an unrecorded read.
 */
export const resolveRequestFileUrlForInstitution = async (
  institutionId: string,
  actorUserId: string,
  requestId: string,
  fileId: string,
  disposition: "inline" | "attachment",
  db: Database = getDb(),
): Promise<{ url: string }> => {
  const found = await loadRequestForInstitution(institutionId, requestId, db);
  if (!found) return notFound();

  const file = await findRequestFile(requestId, fileId, db);
  await assertDocumentHostHoldsNoEntry(db, actorUserId, found.competitionId);
  assertStorageAvailable();

  await db.insert(institutionAuditLogs).values({
    institutionId,
    actorUserId,
    action: "document_request.file_accessed",
    metadata: {
      competitionId: found.competitionId,
      registrationId: found.row.registrationId,
      requestId,
      fileId,
      disposition,
    },
  });

  const url = await presignRequestFile(file, disposition);
  return { url };
};

// Mints a short-lived presigned GET for one file of a request the caller may act on, through the
// access every candidate read uses: their own request, or a once-per-team request of their live
// team. A candidate opening their own file writes no audit row, and the answer names no uploader.
export const resolveRequestFileUrlForCandidate = async (
  userId: string,
  requestId: string,
  fileId: string,
  disposition: "inline" | "attachment",
  db: Database = getDb(),
): Promise<{ url: string }> => {
  assertStorageAvailable();

  const found = await loadRequestForCandidate(userId, requestId, db);
  if (!found) return notFound();

  const file = await findRequestFile(requestId, fileId, db);
  const url = await presignRequestFile(file, disposition);
  return { url };
};

// ---------------------------------------------------------------------------
// Candidate writes
// ---------------------------------------------------------------------------

// Reclaims objects under a request's prefix that no file row references — an upload that was PUT
// but never finalized, or one replaced by a later attempt. Never throws: a storage hiccup must not
// break the upload it runs beside.
export const sweepOrphanedRequestObjects = async (
  competitionId: string,
  registrationId: string,
  requestId: string,
  options: { respectAge: boolean },
  db: Database = getDb(),
): Promise<void> => {
  if (!isR2Available()) return;

  const prefix = buildRequestObjectPrefix(competitionId, registrationId, requestId);
  try {
    const objects = await listObjects(prefix);
    if (objects.length === 0) return;

    const rows = await db
      .select({ r2Key: competitionDocumentRequestFiles.r2Key })
      .from(competitionDocumentRequestFiles)
      .where(eq(competitionDocumentRequestFiles.requestId, requestId));
    const referenced = new Set(rows.map((row) => row.r2Key));

    const cutoff = Date.now() - PRESIGNED_UPLOAD_EXPIRY_SECONDS * 1000;
    for (const object of objects) {
      if (referenced.has(object.key)) continue;
      if (options.respectAge && object.lastModified && object.lastModified.getTime() > cutoff) {
        continue;
      }
      await deleteObject(object.key);
    }
  } catch (error) {
    logger.warn("registration_document.orphan_sweep_failed", {
      requestId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

const requireOpenRequestForCandidate = async (
  userId: string,
  requestId: string,
  db: Database,
): Promise<CandidateRequestRow> => {
  const row = await loadRequestForCandidate(userId, requestId, db);
  if (!row) return notFound();
  if (!isOpenRequestStatus(row.status)) {
    throw new RegistrationDocumentError(
      "document_request_wrong_status",
      409,
      "This request is closed and no longer accepts uploads",
    );
  }
  return row;
};

// Why a request that is still open takes no upload: its place was cancelled, or the event started
// after the request was asked.
const findUploadRefusal = (
  request: {
    registrationStatus: CandidateRequestRow["registrationStatus"];
    createdAt: Date;
    eventStartAt: Date | null;
  },
  now: Date,
): RegistrationDocumentError | null => {
  if (request.registrationStatus === "cancelled") {
    return new RegistrationDocumentError(
      "document_registration_cancelled",
      409,
      "Pendaftaran ini sudah dibatalkan.",
    );
  }
  if (isRequestClosedByEventStart(request.createdAt, request.eventStartAt, now)) {
    return uploadsClosedError();
  }
  return null;
};

const assertRequestTakesUploads = (
  request: Parameters<typeof findUploadRefusal>[0],
  now: Date,
): void => {
  const refusal = findUploadRefusal(request, now);
  if (refusal) throw refusal;
};

// Serializes finalize and delete on one request, so a file added and the last file removed cannot
// interleave and leave a submitted request without a file or a requested one with one.
const lockRequestRow = async (
  tx: TransactionClient,
  requestId: string,
): Promise<{
  status: RegistrationDocumentRequestStatus;
  registrationId: string;
  scope: CompetitionDocumentScope;
} | null> => {
  const [locked] = await tx
    .select({
      status: competitionDocumentRequests.status,
      registrationId: competitionDocumentRequests.registrationId,
      scope: competitionDocumentRequests.scope,
    })
    .from(competitionDocumentRequests)
    .where(eq(competitionDocumentRequests.id, requestId))
    .for("update");
  return locked ?? null;
};

// Locks the caller's account row against the de-identification of that account, which takes the
// same row for update first. A finalize that began before the account was de-identified is refused
// with the refusal a deactivated session already gets.
export const assertAccountNotDeactivated = async (
  tx: TransactionClient,
  userId: string,
): Promise<void> => {
  const [account] = await tx
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .for("key share");
  if (account?.status === "deactivated") {
    throw staleSessionAccessError();
  }
};

// The request's own registration, read again inside the transaction: refused when it was cancelled after the access read.
const lockAnchorRegistrationOrRefuse = async (
  tx: TransactionClient,
  registrationId: string,
): Promise<{ teamId: string | null }> => {
  const [registration] = await tx
    .select({ status: competitionRegistrations.status, teamId: competitionRegistrations.teamId })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.id, registrationId))
    .for("share");
  if (registration?.status === "cancelled") {
    throw new RegistrationDocumentError(
      "document_registration_cancelled",
      409,
      "Pendaftaran ini sudah dibatalkan.",
    );
  }
  return { teamId: registration?.teamId ?? null };
};

// The access read ran before the object was inspected. Inside the transaction the caller's own
// registration is read again: it must still be live, and must either be the request's registration
// or, for a once-per-team request, sit on the same team as that registration.
const assertCallerRegistrationStillActsOnRequest = async (
  tx: TransactionClient,
  callerRegistrationId: string,
  request: { registrationId: string; scope: CompetitionDocumentScope },
  requestTeamId: string | null,
): Promise<void> => {
  const [callerRegistration] = await tx
    .select({
      id: competitionRegistrations.id,
      status: competitionRegistrations.status,
      teamId: competitionRegistrations.teamId,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.id, callerRegistrationId))
    .for("share");

  const isLive = callerRegistration !== undefined && callerRegistration.status !== "cancelled";
  const holdsRequest = callerRegistration?.id === request.registrationId;
  const sharesTeam =
    request.scope === "once_per_team" &&
    requestTeamId !== null &&
    callerRegistration?.teamId === requestTeamId;
  if (isLive && (holdsRequest || sharesTeam)) return;

  throw new RegistrationDocumentError(
    "document_registration_cancelled",
    409,
    "Pendaftaran ini sudah dibatalkan.",
  );
};

// A refused finalize leaves the object it was about to attach in storage, so the object at the
// declared key goes, but only when that key lies under this request's own prefix and no attached
// file already points at it: a key sent a second time must not delete a file the request keeps.
const discardDeclaredObject = async (
  db: Database,
  request: { competitionId: string; registrationId: string },
  requestId: string,
  declaredKey: string,
): Promise<void> => {
  const ownPrefix = buildRequestObjectPrefix(
    request.competitionId,
    request.registrationId,
    requestId,
  );
  if (!declaredKey.startsWith(ownPrefix)) return;
  const [attached] = await db
    .select({ id: competitionDocumentRequestFiles.id })
    .from(competitionDocumentRequestFiles)
    .where(eq(competitionDocumentRequestFiles.r2Key, declaredKey))
    .limit(1);
  if (attached) return;
  try {
    await deleteObject(declaredKey);
  } catch (error) {
    logger.warn("registration_document.object_delete_failed", {
      requestId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

// Presign step. Validates the declared file against the allowlist and returns a presigned PUT plus
// the server-chosen key. Writes no row — the row is created only once finalize has inspected the
// bytes that actually landed, so an abandoned or forged upload never becomes a visible document.
export const prepareRequestDocumentUpload = async (
  userId: string,
  requestId: string,
  file: DocumentFileDeclaration,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ uploadUrl: string; r2Key: string }> => {
  assertStorageAvailable();

  const mimeForExtension = mimeTypeForExtension(getFileExtension(file.originalFileName));
  if (!mimeForExtension) {
    throw new RegistrationDocumentError(
      "document_request_file_type_not_allowed",
      422,
      "Only PDF, JPG, PNG, or WebP files are accepted",
    );
  }
  if (!isAllowedDocumentMimeType(file.contentType) || file.contentType !== mimeForExtension) {
    throw new RegistrationDocumentError(
      "document_request_file_type_not_allowed",
      422,
      "The declared file type does not match its extension",
    );
  }
  if (!Number.isInteger(file.fileSizeBytes) || file.fileSizeBytes <= 0) {
    throw new RegistrationDocumentError("document_request_file_invalid", 422, "The file is empty");
  }
  if (file.fileSizeBytes > VERIFICATION_DOCUMENT_MAX_BYTES) {
    throw new RegistrationDocumentError(
      "document_request_file_too_large",
      422,
      "The file exceeds the 10 MB limit",
    );
  }

  const request = await requireOpenRequestForCandidate(userId, requestId, db);
  assertRequestTakesUploads(request, now);
  await assertCompetitionNotFrozen(
    db,
    request.competitionId,
    (code, message) => new RegistrationDocumentError(code, 409, message),
  );

  await sweepOrphanedRequestObjects(
    request.competitionId,
    request.registrationId,
    requestId,
    { respectAge: true },
    db,
  );

  const r2Key = `${buildRequestObjectPrefix(request.competitionId, request.registrationId, requestId)}${crypto.randomUUID()}`;
  const uploadUrl = await generatePresignedPutUrl(
    r2Key,
    file.contentType,
    PRESIGNED_UPLOAD_EXPIRY_SECONDS,
    file.fileSizeBytes,
  );
  return { uploadUrl, r2Key };
};

/**
 * Finalize step, run after the browser has PUT the file.
 *
 * Verifies the object against server-observed truth — its real size from a HEAD, and its
 * magic-byte-detected type from a ranged read of the header — and only then writes the row. The
 * persisted content type is the detected one, never the client's claim. A file that fails any
 * check is deleted from storage and no row is created.
 */
export const finalizeRequestDocumentUpload = async (
  userId: string,
  requestId: string,
  input: DocumentFileFinalizeInput,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<CompetitionDocumentRequestFileRecord> => {
  assertStorageAvailable();

  const request = await requireOpenRequestForCandidate(userId, requestId, db);
  const uploadRefusal = findUploadRefusal(request, now);
  if (uploadRefusal) {
    await discardDeclaredObject(db, request, requestId, input.r2Key);
    throw uploadRefusal;
  }
  await assertCompetitionNotFrozen(
    db,
    request.competitionId,
    (code, message) => new RegistrationDocumentError(code, 409, message),
  );

  const expectedPrefix = buildRequestObjectPrefix(
    request.competitionId,
    request.registrationId,
    requestId,
  );
  if (!input.r2Key.startsWith(expectedPrefix)) {
    throw new RegistrationDocumentError(
      "document_request_file_invalid",
      422,
      "The upload key is not scoped to this request",
    );
  }

  const head = await headObject(input.r2Key);
  if (!head) {
    throw new RegistrationDocumentError(
      "document_request_file_not_found",
      404,
      "The uploaded file was not found in storage",
    );
  }
  if (head.sizeBytes <= 0 || head.sizeBytes > VERIFICATION_DOCUMENT_MAX_BYTES) {
    await discardDeclaredObject(db, request, requestId, input.r2Key);
    throw new RegistrationDocumentError(
      "document_request_file_too_large",
      422,
      "The file exceeds the 10 MB limit",
    );
  }

  const headBytes = await readObjectHead(input.r2Key, SIGNATURE_READ_BYTES);
  const detected = detectFileType(headBytes);
  if (!detected || !extensionMatchesMimeType(input.originalFileName, detected)) {
    await discardDeclaredObject(db, request, requestId, input.r2Key);
    throw new RegistrationDocumentError(
      "document_request_file_invalid",
      422,
      "The file content does not match an accepted document type",
    );
  }

  const row = await db
    .transaction(async (tx) => {
      await assertAccountNotDeactivated(tx, userId);

      const locked = await lockRequestRow(tx, requestId);
      if (locked === null || !isOpenRequestStatus(locked.status)) {
        throw new RegistrationDocumentError(
          "document_request_wrong_status",
          409,
          "This request is closed and no longer accepts uploads",
        );
      }

      const anchor = await lockAnchorRegistrationOrRefuse(tx, locked.registrationId);
      await assertCallerRegistrationStillActsOnRequest(
        tx,
        request.callerRegistrationId,
        locked,
        anchor.teamId,
      );

      const [file] = await tx
        .insert(competitionDocumentRequestFiles)
        .values({
          requestId,
          uploadedByUserId: userId,
          r2Key: input.r2Key,
          originalFileName: sanitizeFileName(input.originalFileName),
          fileSizeBytes: head.sizeBytes,
          contentType: detected,
        })
        .returning();
      if (!file) throw new Error("document file insert returned no row");

      // The first file moves the request from awaiting-an-upload to awaiting-a-verdict. A late
      // upload still lands: submitted_at is recorded and compared against due_at at read time, so
      // the reviewer sees it was late rather than the candidate being locked out.
      await tx
        .update(competitionDocumentRequests)
        .set({ status: "submitted", submittedAt: now, updatedAt: now })
        .where(
          and(
            eq(competitionDocumentRequests.id, requestId),
            eq(competitionDocumentRequests.status, "requested"),
          ),
        );

      return file;
    })
    // A refusal inside the transaction rolled it back, so the uploaded object goes as it does for the refusals before the transaction.
    .catch(async (error: unknown) => {
      if (error instanceof RegistrationDocumentError || error instanceof AccessError) {
        await discardDeclaredObject(db, request, requestId, input.r2Key);
      }
      throw error;
    });

  await recordOrganizerActivityQuietly(db, {
    registrationId: request.registrationId,
    activityKind: "document",
  });

  await sweepOrphanedRequestObjects(
    request.competitionId,
    request.registrationId,
    requestId,
    { respectAge: true },
    db,
  );

  return row;
};

/**
 * Removes one attached file from a request the caller may act on: their own, or a once-per-team
 * request of their live team, whoever uploaded the file.
 *
 * Permitted only while the request is open — including after a rejection reopened it, so a photo
 * that could not be read can be swapped. Once a verdict lands the document is frozen either way:
 * it is the evidence that verdict rests on, and a record the organizer accepted is worth nothing if
 * the subject can remove it afterwards. Purging a document that has outlived its purpose is a
 * platform-side retention concern, not something either party reaches into by hand.
 *
 * The caller's place is read again inside the transaction, as in finalize.
 *
 * The row is deleted before the object, so a storage failure leaves an orphan the sweep reclaims
 * rather than a row pointing at bytes that are already gone.
 */
export const deleteRequestDocumentFile = async (
  userId: string,
  fileId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<void> => {
  const [file] = await db
    .select({
      id: competitionDocumentRequestFiles.id,
      r2Key: competitionDocumentRequestFiles.r2Key,
      requestId: competitionDocumentRequestFiles.requestId,
      status: competitionDocumentRequests.status,
      createdAt: competitionDocumentRequests.createdAt,
      competitionId: competitionRegistrations.competitionId,
      registrationStatus: competitionRegistrations.status,
      eventStartAt: competitions.eventStartAt,
      callerRegistrationId: callerRegistrationIdColumn(db, userId),
    })
    .from(competitionDocumentRequestFiles)
    .innerJoin(
      competitionDocumentRequests,
      eq(competitionDocumentRequests.id, competitionDocumentRequestFiles.requestId),
    )
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionDocumentRequests.registrationId),
    )
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .where(and(eq(competitionDocumentRequestFiles.id, fileId), requestAccessCondition(db, userId)))
    .limit(1);

  if (!file) {
    throw new RegistrationDocumentError(
      "document_request_file_not_found",
      404,
      "Document not found",
    );
  }

  if (!candidateMayModifyFiles(file.status)) {
    throw new RegistrationDocumentError(
      "document_request_wrong_status",
      409,
      "This document can no longer be removed",
    );
  }

  assertRequestTakesUploads(file, now);
  await assertCompetitionNotFrozen(
    db,
    file.competitionId,
    (code, message) => new RegistrationDocumentError(code, 409, message),
  );

  await db.transaction(async (tx) => {
    const locked = await lockRequestRow(tx, file.requestId);
    if (locked === null || !candidateMayModifyFiles(locked.status)) {
      throw new RegistrationDocumentError(
        "document_request_wrong_status",
        409,
        "This document can no longer be removed",
      );
    }

    const anchor = await lockAnchorRegistrationOrRefuse(tx, locked.registrationId);
    await assertCallerRegistrationStillActsOnRequest(
      tx,
      file.callerRegistrationId,
      locked,
      anchor.teamId,
    );

    await tx
      .delete(competitionDocumentRequestFiles)
      .where(eq(competitionDocumentRequestFiles.id, fileId));

    // Removing the last file while awaiting a verdict returns the request to awaiting-an-upload,
    // so a reviewer is never shown an empty submission to decide on.
    const [remaining] = await tx
      .select({ id: competitionDocumentRequestFiles.id })
      .from(competitionDocumentRequestFiles)
      .where(eq(competitionDocumentRequestFiles.requestId, file.requestId))
      .limit(1);

    if (!remaining) {
      await tx
        .update(competitionDocumentRequests)
        .set({ status: "requested", submittedAt: null, updatedAt: now })
        .where(
          and(
            eq(competitionDocumentRequests.id, file.requestId),
            eq(competitionDocumentRequests.status, "submitted"),
          ),
        );
    }
  });

  try {
    await deleteObject(file.r2Key);
  } catch (error) {
    logger.warn("registration_document.object_delete_failed", {
      fileId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

// ---------------------------------------------------------------------------
// The host's list of required documents: asking, moving and reading who has not met one
// ---------------------------------------------------------------------------

export type RegistrationRowToAsk = {
  id: string;
  studentId: string;
  teamId: string | null;
};

export type AskedRegistration = {
  registrationId: string;
  userId: string;
  teamId: string | null;
  requests: Array<{
    requestId: string;
    title: string;
    instructions: string | null;
    scope: CompetitionDocumentScope;
  }>;
};

export type AskRequiredDocumentsResult = {
  asked: AskedRegistration[];
  // Registrations that already held an open request with the title of a document they were to be asked for.
  skippedRegistrations: number;
  dueAt: Date | null;
};

const NOTHING_ASKED: AskRequiredDocumentsResult = {
  asked: [],
  skippedRegistrations: 0,
  dueAt: null,
};

type RequiredDocumentToAsk = {
  id: string;
  title: string;
  note: string | null;
  scope: "each_member" | "once_per_team";
};

type DatabaseOrTransaction = Database | TransactionClient;

const selectCaptainIdByTeamId = async (
  tx: DatabaseOrTransaction,
  teamIds: string[],
): Promise<Map<string, string>> => {
  if (teamIds.length === 0) return new Map();
  const rows = await tx
    .select({ id: teams.id, captainId: teams.captainId })
    .from(teams)
    .where(inArray(teams.id, teamIds));
  return new Map(rows.map((row) => [row.id, row.captainId]));
};

// An individual is asked for every document as their own. A team member is asked for the
// each_member documents, and the captain's row also takes the once_per_team ones.
const selectDocumentsForRegistration = (
  row: RegistrationRowToAsk,
  documents: RequiredDocumentToAsk[],
  captainIdByTeamId: Map<string, string>,
): RequiredDocumentToAsk[] => {
  if (row.teamId === null) return documents;
  const isCaptainRow = captainIdByTeamId.get(row.teamId) === row.studentId;
  return documents.filter((document) => document.scope === "each_member" || isCaptainRow);
};

/**
 * Creates the requests the host's list asks of the given registration rows, due at the event
 * start. The caller holds the competition participation lock, so the list read here cannot change
 * under it. A row that already holds an open request with a document's title is skipped.
 */
export const askRequiredDocumentsForRegistrations = async (
  tx: DatabaseOrTransaction,
  competitionId: string,
  registrationRows: RegistrationRowToAsk[],
  now: Date,
  options: { onlyDocumentIds?: string[]; requestedByUserId?: string } = {},
): Promise<AskRequiredDocumentsResult> => {
  if (registrationRows.length === 0) return NOTHING_ASKED;

  const [competition] = await tx
    .select({ eventStartAt: competitions.eventStartAt })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);
  const dueAt = competition?.eventStartAt ?? null;
  if (dueAt === null) return NOTHING_ASKED;

  const documents: RequiredDocumentToAsk[] = await tx
    .select({
      id: competitionRequiredDocuments.id,
      title: competitionRequiredDocuments.title,
      note: competitionRequiredDocuments.note,
      scope: competitionRequiredDocuments.scope,
    })
    .from(competitionRequiredDocuments)
    .where(
      and(
        eq(competitionRequiredDocuments.competitionId, competitionId),
        ...(options.onlyDocumentIds
          ? [inArray(competitionRequiredDocuments.id, options.onlyDocumentIds)]
          : []),
      ),
    )
    .orderBy(asc(competitionRequiredDocuments.position));
  if (documents.length === 0) return NOTHING_ASKED;

  const teamIds = [...new Set(registrationRows.flatMap((row) => (row.teamId ? [row.teamId] : [])))];
  const captainIdByTeamId = await selectCaptainIdByTeamId(tx, teamIds);

  const attempts = registrationRows.flatMap((row) =>
    selectDocumentsForRegistration(row, documents, captainIdByTeamId).map((document) => ({
      row,
      document,
    })),
  );
  if (attempts.length === 0) return NOTHING_ASKED;

  const inserted = await tx
    .insert(competitionDocumentRequests)
    .values(
      attempts.map(({ row, document }) => ({
        registrationId: row.id,
        requiredDocumentId: document.id,
        title: document.title,
        instructions: document.note,
        dueAt,
        status: "requested" as const,
        scope:
          row.teamId !== null && document.scope === "once_per_team"
            ? ("once_per_team" as const)
            : ("each_member" as const),
        requestedByUserId: options.requestedByUserId ?? null,
      })),
    )
    .onConflictDoNothing()
    .returning({
      id: competitionDocumentRequests.id,
      registrationId: competitionDocumentRequests.registrationId,
      title: competitionDocumentRequests.title,
      scope: competitionDocumentRequests.scope,
    });

  const insertedKeys = new Set(
    inserted.map((request) => `${request.registrationId}\n${request.title}`),
  );
  const skippedRegistrationIds = new Set(
    attempts
      .filter(({ row, document }) => !insertedKeys.has(`${row.id}\n${document.title}`))
      .map(({ row }) => row.id),
  );

  const asked: AskedRegistration[] = [];
  for (const row of registrationRows) {
    const requests = inserted
      .filter((request) => request.registrationId === row.id)
      .map((request) => ({
        requestId: request.id,
        title: request.title,
        instructions: documents.find((document) => document.title === request.title)?.note ?? null,
        scope: request.scope,
      }));
    if (requests.length > 0)
      asked.push({ registrationId: row.id, userId: row.studentId, teamId: row.teamId, requests });
  }
  return { asked, skippedRegistrations: skippedRegistrationIds.size, dueAt };
};

const loadCompetitionNoticeContext = async (
  competitionId: string,
  db: Database,
): Promise<{ title: string; institutionName: string } | null> => {
  const [row] = await db
    .select({ title: competitions.title, institutionName: institutions.displayName })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(eq(competitions.id, competitionId))
    .limit(1);
  return row ?? null;
};

const listAskedRowsToNotify = (asked: AskedRegistration): AskedRowToNotify[] =>
  asked.requests.map((request) => ({
    studentId: asked.userId,
    teamId: asked.teamId,
    scope: request.scope,
  }));

// One notice per person however many rows they are told about: a team member is on their own row
// and on the captain's row, which carries the once_per_team documents. The notice is keyed to the
// person's own row when that row was asked, so a retry of the same asking collapses.
const collectTitlesByRecipient = (
  askedRegistrations: AskedRegistration[],
  resolveRecipients: (askedRow: AskedRowToNotify) => string[],
): Map<string, { registrationId: string; titles: string[] }> => {
  const noticeByUserId = new Map<string, { registrationId: string; titles: string[] }>();
  for (const asked of askedRegistrations) {
    for (const request of asked.requests) {
      const askedRow = { studentId: asked.userId, teamId: asked.teamId, scope: request.scope };
      for (const userId of resolveRecipients(askedRow)) {
        const notice = noticeByUserId.get(userId) ?? {
          registrationId: asked.registrationId,
          titles: [],
        };
        if (asked.userId === userId) notice.registrationId = asked.registrationId;
        if (!notice.titles.includes(request.title)) notice.titles.push(request.title);
        noticeByUserId.set(userId, notice);
      }
    }
  }
  return noticeByUserId;
};

const logNoticeEnqueueFailure = (event: string, key: string, error: unknown): void => {
  logger.warn(event, {
    key,
    error: error instanceof Error ? error.message : String(error),
  });
};

/**
 * Sends each newly registered person one notice listing every document they were asked for. Call
 * it after the registration transaction commits. A failure is logged and never reaches the caller.
 */
export const notifyRegistrantsOfRequiredDocuments = async (
  competitionId: string,
  result: AskRequiredDocumentsResult,
  db: Database = getDb(),
): Promise<void> => {
  if (result.asked.length === 0 || result.dueAt === null) return;
  const dueAtIso = result.dueAt.toISOString();
  try {
    const context = await loadCompetitionNoticeContext(competitionId, db);
    if (!context) return;
    const resolveRecipients = await loadNoticeRecipientsResolver(
      db,
      result.asked.flatMap(listAskedRowsToNotify),
    );
    const noticeByUserId = collectTitlesByRecipient(result.asked, resolveRecipients);
    for (const [userId, notice] of noticeByUserId) {
      finishAfterResponse(
        enqueueRegistrationDocumentsRequested({
          registrationId: notice.registrationId,
          userId,
          competitionTitle: context.title,
          institutionName: context.institutionName,
          titles: notice.titles,
          dueAtIso,
        }).catch((error: unknown) => {
          logNoticeEnqueueFailure(
            "registration.documents.requested.enqueue_failed",
            notice.registrationId,
            error,
          );
        }),
      );
    }
  } catch (error) {
    logNoticeEnqueueFailure(
      "registration.documents.requested.enqueue_failed",
      competitionId,
      error,
    );
  }
};

/**
 * Sends each participant a notice per document the host added to the list after they registered.
 * Call it after the list transaction commits. A failure is logged and never reaches the caller.
 */
export const notifyParticipantsOfAddedDocuments = async (
  competitionId: string,
  result: AskRequiredDocumentsResult,
  now: Date,
  db: Database = getDb(),
): Promise<void> => {
  if (result.asked.length === 0 || result.dueAt === null) return;
  const dueAtIso = result.dueAt.toISOString();
  try {
    const context = await loadCompetitionNoticeContext(competitionId, db);
    if (!context) return;
    const resolveRecipients = await loadNoticeRecipientsResolver(
      db,
      result.asked.flatMap(listAskedRowsToNotify),
    );
    for (const asked of result.asked) {
      for (const request of asked.requests) {
        const askedRow = { studentId: asked.userId, teamId: asked.teamId, scope: request.scope };
        for (const userId of resolveRecipients(askedRow)) {
          finishAfterResponse(
            enqueueRegistrationDocumentRequested({
              requestId: request.requestId,
              userId,
              competitionTitle: context.title,
              institutionName: context.institutionName,
              title: request.title,
              instructions: request.instructions,
              dueAtIso,
              epoch: now.getTime(),
            }).catch((error: unknown) => {
              logNoticeEnqueueFailure(
                "registration.document.requested.enqueue_failed",
                request.requestId,
                error,
              );
            }),
          );
        }
      }
    }
  } catch (error) {
    logNoticeEnqueueFailure("registration.document.requested.enqueue_failed", competitionId, error);
  }
};

/**
 * Moves the once_per_team requests of a team to the new captain's live registration row, whatever
 * their status, so the team's documents and the host's verdicts stay on a live row the members can
 * read. Each_member requests stay where they are. An open request whose title the new captain's
 * row already holds open stays where it is, so the one-open-request-per-title index is never hit.
 */
export const moveTeamDocumentRequestsToCaptain = async (
  tx: TransactionClient,
  teamId: string,
  newCaptainRegistrationId: string,
): Promise<{ moved: number; skipped: number }> => {
  const openStatuses: RegistrationDocumentRequestStatus[] = ["requested", "submitted"];

  const movable = await tx
    .select({
      id: competitionDocumentRequests.id,
      title: competitionDocumentRequests.title,
      status: competitionDocumentRequests.status,
    })
    .from(competitionDocumentRequests)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionDocumentRequests.registrationId),
    )
    .where(
      and(
        eq(competitionRegistrations.teamId, teamId),
        ne(competitionRegistrations.status, "cancelled"),
        ne(competitionDocumentRequests.registrationId, newCaptainRegistrationId),
        eq(competitionDocumentRequests.scope, "once_per_team"),
      ),
    )
    .orderBy(asc(competitionDocumentRequests.createdAt));
  if (movable.length === 0) return { moved: 0, skipped: 0 };

  const heldByNewCaptain = await tx
    .select({ title: competitionDocumentRequests.title })
    .from(competitionDocumentRequests)
    .where(
      and(
        eq(competitionDocumentRequests.registrationId, newCaptainRegistrationId),
        inArray(competitionDocumentRequests.status, openStatuses),
      ),
    );
  const takenTitles = new Set(heldByNewCaptain.map((request) => request.title));

  const idsToMove: string[] = [];
  let skipped = 0;
  for (const request of movable) {
    if (!isOpenRequestStatus(request.status)) {
      idsToMove.push(request.id);
      continue;
    }
    if (takenTitles.has(request.title)) {
      skipped += 1;
      continue;
    }
    takenTitles.add(request.title);
    idsToMove.push(request.id);
  }

  if (idsToMove.length > 0) {
    await tx
      .update(competitionDocumentRequests)
      .set({ registrationId: newCaptainRegistrationId, updatedAt: new Date() })
      .where(inArray(competitionDocumentRequests.id, idsToMove));
  }
  return { moved: idsToMove.length, skipped };
};

/**
 * A moved event start moves the due date of every open request that was due at the old start.
 */
export const moveOpenDocumentDueDatesToNewEventStart = async (
  tx: TransactionClient,
  competitionId: string,
  previousEventStartAt: Date,
  newEventStartAt: Date,
): Promise<number> => {
  const moved = await tx
    .update(competitionDocumentRequests)
    .set({ dueAt: newEventStartAt, updatedAt: new Date() })
    .where(
      and(
        eq(competitionDocumentRequests.dueAt, previousEventStartAt),
        inArray(competitionDocumentRequests.status, ["requested", "submitted"]),
        inArray(
          competitionDocumentRequests.registrationId,
          tx
            .select({ id: competitionRegistrations.id })
            .from(competitionRegistrations)
            .where(eq(competitionRegistrations.competitionId, competitionId)),
        ),
      ),
    )
    .returning({ id: competitionDocumentRequests.id });
  return moved.length;
};

export type UnmetDocumentMember = {
  registrationId: string;
  name: string;
  documents: Array<{ title: string; status: RegistrationDocumentRequestStatus }>;
};

export type UnmetDocumentEntry = {
  // A team is one entry holding its members. An individual is an entry of one member.
  teamName: string | null;
  members: UnmetDocumentMember[];
};

const UNMET_STATUSES: RegistrationDocumentRequestStatus[] = ["requested", "submitted", "rejected"];

/**
 * Every non-cancelled registration of the competition that holds a request the host has not
 * accepted and not withdrawn, with each document title. Scoped to the institution's own
 * competition, so another institution's competition id reads as an empty list. Refuses an actor who
 * holds an entry in the competition.
 * Unmet here: any request of the row is requested, submitted or rejected, not only the newest.
 */
export const listUnmetDocumentRegistrations = async (
  institutionId: string,
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  categoryId?: string,
): Promise<UnmetDocumentEntry[]> => {
  if (!(await ownsCompetition(institutionId, competitionId, db))) return [];
  await assertDocumentHostHoldsNoEntry(db, actorUserId, competitionId);

  const rows = await db
    .select({
      registrationId: competitionRegistrations.id,
      teamId: competitionRegistrations.teamId,
      teamName: teams.name,
      displayName: userProfiles.displayName,
      username: users.username,
      title: competitionDocumentRequests.title,
      status: competitionDocumentRequests.status,
    })
    .from(competitionDocumentRequests)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionDocumentRequests.registrationId),
    )
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .innerJoin(users, eq(users.id, competitionRegistrations.studentId))
    .leftJoin(userProfiles, eq(userProfiles.userId, competitionRegistrations.studentId))
    .leftJoin(teams, eq(teams.id, competitionRegistrations.teamId))
    .where(
      and(
        eq(competitions.id, competitionId),
        eq(competitions.institutionId, institutionId),
        ne(competitionRegistrations.status, "cancelled"),
        inArray(competitionDocumentRequests.status, UNMET_STATUSES),
        ...(categoryId ? [eq(competitionRegistrations.categoryId, categoryId)] : []),
      ),
    )
    .orderBy(
      asc(competitionRegistrations.registeredAt),
      asc(competitionDocumentRequests.createdAt),
    );

  const entryByKey = new Map<string, UnmetDocumentEntry>();
  const memberByRegistrationId = new Map<string, UnmetDocumentMember>();
  for (const row of rows) {
    const entryKey = row.teamId ?? row.registrationId;
    const entry = entryByKey.get(entryKey) ?? { teamName: row.teamName, members: [] };
    entryByKey.set(entryKey, entry);

    let member = memberByRegistrationId.get(row.registrationId);
    if (!member) {
      member = {
        registrationId: row.registrationId,
        name: row.displayName ?? row.username,
        documents: [],
      };
      memberByRegistrationId.set(row.registrationId, member);
      entry.members.push(member);
    }
    member.documents.push({ title: row.title, status: row.status });
  }
  return [...entryByKey.values()];
};

export type DocumentRequestTarget = {
  registrationId: string;
  registrationIds: string[];
  label: string;
  isTeam: boolean;
  unmet: boolean;
};

// The Minta dokumen panel's targets: every registration eligible for a document request, a team
// once. A team is shown as its captain's row, or as its first eligible row when the captain's row
// is not eligible, with all its eligible rows behind it. A target is unmet when the newest request
// of any of its rows is requested, submitted or rejected, unlike listUnmetDocumentRegistrations,
// which counts any request of the row. Refuses an actor who holds an entry in the competition.
export const listDocumentRequestTargets = async (
  institutionId: string,
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  categoryId?: string,
): Promise<DocumentRequestTarget[]> => {
  if (!(await ownsCompetition(institutionId, competitionId, db))) return [];
  await assertDocumentHostHoldsNoEntry(db, actorUserId, competitionId);

  const newestRequestStatus = sql<RegistrationDocumentRequestStatus | null>`(SELECT "competition_document_requests"."status" FROM "competition_document_requests" WHERE "competition_document_requests"."registration_id" = "competition_registrations"."id" ORDER BY "competition_document_requests"."created_at" DESC, "competition_document_requests"."id" DESC LIMIT 1)`;

  const rows = await db
    .select({
      registrationId: competitionRegistrations.id,
      registrationType: competitionRegistrations.registrationType,
      teamId: competitionRegistrations.teamId,
      studentId: competitionRegistrations.studentId,
      teamName: teams.name,
      captainId: teams.captainId,
      displayName: userProfiles.displayName,
      username: users.username,
      newestRequestStatus,
    })
    .from(competitionRegistrations)
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .innerJoin(users, eq(users.id, competitionRegistrations.studentId))
    .leftJoin(userProfiles, eq(userProfiles.userId, competitionRegistrations.studentId))
    .leftJoin(teams, eq(teams.id, competitionRegistrations.teamId))
    .where(documentRequestEligibilityConditions(institutionId, competitionId, categoryId))
    .orderBy(asc(competitionRegistrations.registeredAt), asc(competitionRegistrations.id));

  type TargetRow = (typeof rows)[number];
  const groupByTargetKey = new Map<string, { first: TargetRow; targetRows: TargetRow[] }>();
  for (const row of rows) {
    const targetKey =
      row.registrationType === "team" && row.teamId ? row.teamId : row.registrationId;
    const group = groupByTargetKey.get(targetKey) ?? { first: row, targetRows: [] };
    group.targetRows.push(row);
    groupByTargetKey.set(targetKey, group);
  }

  return [...groupByTargetKey.values()].map(({ first, targetRows }): DocumentRequestTarget => {
    const isTeam = first.registrationType === "team";
    const shownRow = targetRows.find((row) => row.studentId === first.captainId) ?? first;
    return {
      registrationId: shownRow.registrationId,
      registrationIds: targetRows.map((row) => row.registrationId),
      label: isTeam && first.teamName ? first.teamName : (first.displayName ?? first.username),
      isTeam,
      unmet: targetRows.some(
        (row) =>
          row.newestRequestStatus !== null && UNMET_STATUSES.includes(row.newestRequestStatus),
      ),
    };
  });
};

// ---------------------------------------------------------------------------
// Retention
// ---------------------------------------------------------------------------

/**
 * Competitions whose collected documents have outlived their purpose.
 *
 * A competition qualifies once its event ended more than `graceDays` ago and it still holds at
 * least one document. The grace period exists because disputes surface late — a prize challenged
 * weeks after the ceremony still needs the evidence — so the window is deliberately generous.
 *
 * Keyed on `event_end_at` rather than on the organizer archiving the competition: archiving is a
 * manual act, and the organizers least likely to perform it are exactly the ones whose documents
 * most need clearing. A competition with no recorded end date is skipped rather than purged, since
 * nothing establishes that it is over.
 */
export const listCompetitionsDueForDocumentPurge = async (
  graceDays: number = DOCUMENT_RETENTION_GRACE_DAYS,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<string[]> => {
  const cutoff = new Date(now.getTime() - graceDays * 24 * 60 * 60 * 1000);

  const rows = await db
    .selectDistinct({ competitionId: competitionRegistrations.competitionId })
    .from(competitionDocumentRequestFiles)
    .innerJoin(
      competitionDocumentRequests,
      eq(competitionDocumentRequests.id, competitionDocumentRequestFiles.requestId),
    )
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionDocumentRequests.registrationId),
    )
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .where(and(isNotNull(competitions.eventEndAt), lt(competitions.eventEndAt, cutoff)));

  return rows.map((row) => row.competitionId);
};

export type DocumentPurgeOutcome = {
  objectsDeleted: number;
  fileRowsDeleted: number;
};

/**
 * Deletes every identity document one competition collected, and the rows that point at them.
 *
 * What survives is the request itself: title, deadline, verdict, reviewer, timestamps, and the
 * audit trail of who opened what. So the permanent answer to "was this participant verified, by
 * whom, and when" is intact, while the identity documents backing it are gone. That split is the
 * whole point — the record is what the organizer needs; the ID card is a liability the moment it
 * stops being evidence.
 *
 * Deletion works from the storage prefix rather than from the file rows, so anything abandoned
 * under that competition — an upload that was PUT and never finalized — goes with the rest. Rows
 * are removed after the objects, so a storage failure leaves rows pointing at bytes to retry
 * against rather than orphaned bytes nothing remembers.
 */
export const purgeDocumentsForCompetition = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<DocumentPurgeOutcome> => {
  if (!isR2Available()) {
    throw new RegistrationDocumentError(
      "document_request_storage_unavailable",
      503,
      "Document storage is unavailable",
    );
  }

  const prefix = buildCompetitionObjectPrefix(competitionId);
  const objects = await listObjects(prefix);

  let objectsDeleted = 0;
  for (const object of objects) {
    await deleteObject(object.key);
    objectsDeleted += 1;
  }

  const requestIds = await db
    .select({ id: competitionDocumentRequests.id })
    .from(competitionDocumentRequests)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionDocumentRequests.registrationId),
    )
    .where(eq(competitionRegistrations.competitionId, competitionId));

  if (requestIds.length === 0) {
    return { objectsDeleted, fileRowsDeleted: 0 };
  }

  const deleted = await db
    .delete(competitionDocumentRequestFiles)
    .where(
      inArray(
        competitionDocumentRequestFiles.requestId,
        requestIds.map((row) => row.id),
      ),
    )
    .returning({ id: competitionDocumentRequestFiles.id });

  logger.info("registration_document.purged", {
    competitionId,
    objectsDeleted,
    fileRowsDeleted: deleted.length,
  });

  return { objectsDeleted, fileRowsDeleted: deleted.length };
};

export type { CompetitionDocumentRequestRecord };
