// Competition result publication service.
//
// Institution-controlled publication of competition results. A result row is
// draft by default and transitions to published when the institution explicitly
// publishes it. Candidates can only see result_label and result_notes for their
// own registration's result once it is published — all other fields (result_status,
// published_at, internal_review_status, internal_notes) are institution-internal.
//
// Access invariant: all functions verify institution ownership of the competition
// before any read or write. Cross-institution registrationId collapses to 404 with
// no information leak.

import { NextResponse } from "next/server";
import { and, eq, ne, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionCategories,
  competitions,
  competitionRegistrations,
  competitionResults,
  institutionAuditLogs,
  institutions,
  teamMemberships,
  teams,
  type CompetitionResultStatus,
  type CompetitionRegistrationStatus,
  type CompetitionRegistrationType,
} from "@/server/db/schema";
import { isNotNull } from "drizzle-orm";
import { assertServerOnly } from "@/server/runtime/assert-server-only";
import { assertCompetitionNotFrozen } from "@/server/competitions/competition-access";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import { CATEGORY_NOT_FOUND_MESSAGE } from "@/server/competitions/hosted-cabang-fields";
import { isActiveTeamMember } from "@/server/teams/team-membership-reads";
import {
  bulkPublishWaitMessageOf,
  hasEventEnded,
} from "@/lib/competitions/bulk-result-publish-window";

assertServerOnly("server/participants/result-service");

// ─── Error types ────────────────────────────────────────────────────────────

export type ResultErrorCode =
  | "result_invalid_payload"
  | "result_invalid_status"
  | "result_label_required"
  | "result_registration_not_found"
  | "result_registration_cancelled"
  | "result_already_published"
  | "result_competition_cancelled"
  | "result_own_place"
  | "result_actor_is_entrant"
  | "competition_frozen"
  | "result_category_not_found"
  | "result_publish_before_event_end";

export class ResultError extends Error {
  constructor(
    public readonly code: ResultErrorCode,
    public readonly httpStatus: 400 | 403 | 404 | 409 | 422,
    message: string,
    public readonly details?: { eventEndAt: string | null },
  ) {
    super(message);
    this.name = "ResultError";
  }
}

export const toResultErrorResponse = (error: ResultError): NextResponse =>
  NextResponse.json(
    { error: { code: error.code, message: error.message, details: error.details } },
    { status: error.httpStatus },
  );

// ─── Public shapes ──────────────────────────────────────────────────────────

export type ResultInstitutionView = {
  id: string;
  registrationId: string;
  competitionId: string;
  resultStatus: CompetitionResultStatus;
  resultLabel: string | null;
  resultNotes: string | null;
  isWinner: boolean;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ResultRegistrationContext = ResultInstitutionView & {
  registrationType: CompetitionRegistrationType;
  teamName: string | null;
  activeMemberCount: number | null;
};

// Only these two fields are surfaced to candidates — all status/audit fields are excluded.
export type ResultCandidateView = {
  resultLabel: string;
  resultNotes: string | null;
};

export type ResultDraftInput = {
  resultLabel?: string | null;
  resultNotes?: string | null;
  isWinner?: boolean;
};

type DbOrTx = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

// ─── Validation ─────────────────────────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const parseResultDraftInput = (payload: unknown): ResultDraftInput => {
  if (!isRecord(payload)) {
    throw new ResultError("result_invalid_payload", 400, "Request body must be a JSON object");
  }

  const allowedKeys = new Set(["resultLabel", "resultNotes", "isWinner"]);
  const unknownKeys = Object.keys(payload).filter((key) => !allowedKeys.has(key));
  if (unknownKeys.length > 0) {
    throw new ResultError(
      "result_invalid_payload",
      400,
      "Request body contains unsupported fields",
    );
  }

  const input: ResultDraftInput = {};

  if ("resultLabel" in payload) {
    const raw = payload.resultLabel;
    if (raw === null || raw === undefined) {
      input.resultLabel = null;
    } else if (typeof raw === "string") {
      input.resultLabel = raw;
    } else {
      throw new ResultError("result_invalid_payload", 400, "resultLabel must be a string or null");
    }
  }

  if ("resultNotes" in payload) {
    const raw = payload.resultNotes;
    if (raw === null || raw === undefined) {
      input.resultNotes = null;
    } else if (typeof raw === "string") {
      input.resultNotes = raw;
    } else {
      throw new ResultError("result_invalid_payload", 400, "resultNotes must be a string or null");
    }
  }

  if ("isWinner" in payload) {
    const raw = payload.isWinner;
    if (typeof raw !== "boolean") {
      throw new ResultError("result_invalid_payload", 400, "isWinner must be true or false");
    }
    input.isWinner = raw;
  }

  return input;
};

// ─── Ownership check ─────────────────────────────────────────────────────────

const ownsCompetition = async (
  institutionId: string,
  competitionId: string,
  db: Database,
): Promise<boolean> => {
  const [comp] = await db
    .select({ id: competitions.id })
    .from(competitions)
    .where(and(eq(competitions.id, competitionId), eq(competitions.institutionId, institutionId)))
    .limit(1);
  return Boolean(comp);
};

const assertOwnedCompetitionAcceptsResultMutations = async (
  institutionId: string,
  competitionId: string,
  db: DbOrTx,
): Promise<void> => {
  const [competition] = await db
    .select({ cancelledAt: competitions.cancelledAt })
    .from(competitions)
    .where(and(eq(competitions.id, competitionId), eq(competitions.institutionId, institutionId)))
    .limit(1);

  if (!competition) {
    throw new ResultError("result_registration_not_found", 404, "Registration not found");
  }
  if (competition.cancelledAt) {
    throw new ResultError(
      "result_competition_cancelled",
      409,
      "Results cannot be created or published for a cancelled competition",
    );
  }
};

const hasRegistrationRowInTeam = async (
  db: DbOrTx,
  competitionId: string,
  teamId: string,
  userId: string,
): Promise<boolean> => {
  const [row] = await db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, teamId),
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.studentId, userId),
      ),
    )
    .limit(1);

  return row !== undefined;
};

/**
 * Refuses a result write on an entry the actor holds (DEC-0284).
 *
 * The actor holds the entry when they are the target registration's candidate, an active member of
 * its team, or the candidate of any registration row of that team in the competition. The last
 * case matters because a team publish writes every row of the team, a cancelled row of a former
 * member included.
 */
const assertResultIsNotOnOwnEntry = async (
  db: DbOrTx,
  competitionId: string,
  registrationId: string,
  actorUserId: string,
): Promise<void> => {
  const [target] = await db
    .select({
      studentId: competitionRegistrations.studentId,
      teamId: competitionRegistrations.teamId,
    })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.id, registrationId),
        eq(competitionRegistrations.competitionId, competitionId),
      ),
    )
    .limit(1);

  if (!target) {
    throw new ResultError("result_registration_not_found", 404, "Registration not found");
  }

  const holdsOwnRegistration = target.studentId === actorUserId;
  const holdsOwnTeamPlace =
    target.teamId !== null &&
    ((await isActiveTeamMember(db, target.teamId, actorUserId)) ||
      (await hasRegistrationRowInTeam(db, competitionId, target.teamId, actorUserId)));

  if (holdsOwnRegistration || holdsOwnTeamPlace) {
    throw new ResultError(
      "result_own_place",
      403,
      "Anda tidak dapat mengubah atau menerbitkan hasil untuk pendaftaran Anda sendiri.",
    );
  }
};

// DEC-0284: an entrant of the competition writes none of its results.
const assertActorHoldsNoEntryInCompetition = async (
  db: DbOrTx,
  competitionId: string,
  actorUserId: string,
): Promise<void> => {
  const [ownRegistration] = await db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.studentId, actorUserId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    )
    .limit(1);

  const [teamPlace] = await db
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
    .innerJoin(competitionRegistrations, eq(competitionRegistrations.teamId, teams.id))
    .where(
      and(
        eq(teamMemberships.userId, actorUserId),
        eq(teamMemberships.status, "active"),
        eq(teams.competitionId, competitionId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    )
    .limit(1);

  if (ownRegistration || teamPlace) {
    throw new ResultError(
      "result_actor_is_entrant",
      403,
      "Anda terdaftar di lomba ini, jadi tidak dapat mengubah atau menerbitkan hasil peserta lain.",
    );
  }
};

// ─── Registration context loader ─────────────────────────────────────────────

type RegistrationMeta = {
  registrationType: CompetitionRegistrationType;
  status: CompetitionRegistrationStatus;
  teamId: string | null;
  teamName: string | null;
};

const loadRegistrationMeta = async (
  competitionId: string,
  registrationId: string,
  db: DbOrTx,
): Promise<RegistrationMeta | null> => {
  const [row] = await db
    .select({
      registrationType: competitionRegistrations.registrationType,
      status: competitionRegistrations.status,
      teamId: competitionRegistrations.teamId,
      teamName: teams.name,
    })
    .from(competitionRegistrations)
    .leftJoin(teams, eq(teams.id, competitionRegistrations.teamId))
    .where(
      and(
        eq(competitionRegistrations.id, registrationId),
        eq(competitionRegistrations.competitionId, competitionId),
      ),
    )
    .limit(1);

  if (!row) return null;
  return {
    registrationType: row.registrationType,
    status: row.status,
    teamId: row.teamId,
    teamName: row.teamName ?? null,
  };
};

// ─── Service functions ───────────────────────────────────────────────────────

/**
 * Read the current result (if any) for a registration, including registration context.
 * Returns null when the competition is not owned by the institution or the registration
 * does not belong to the competition.
 */
export const getResultForInstitution = async (
  institutionId: string,
  competitionId: string,
  registrationId: string,
  db: Database = getDb(),
): Promise<ResultRegistrationContext | null> => {
  if (!(await ownsCompetition(institutionId, competitionId, db))) return null;

  const meta = await loadRegistrationMeta(competitionId, registrationId, db);
  if (!meta) return null;

  let activeMemberCount: number | null = null;
  if (meta.teamId) {
    const [countRow] = await db.select({ count: sql<number>`COUNT(*)::int` }).from(
      db
        .select({ id: competitionRegistrations.id })
        .from(competitionRegistrations)
        .where(
          and(
            eq(competitionRegistrations.teamId, meta.teamId),
            eq(competitionRegistrations.competitionId, competitionId),
          ),
        )
        .as("members"),
    );
    activeMemberCount = countRow?.count ?? 0;
  }

  const [result] = await db
    .select({
      id: competitionResults.id,
      registrationId: competitionResults.registrationId,
      competitionId: competitionResults.competitionId,
      resultStatus: competitionResults.resultStatus,
      resultLabel: competitionResults.resultLabel,
      resultNotes: competitionResults.resultNotes,
      isWinner: competitionResults.isWinner,
      publishedAt: competitionResults.publishedAt,
      createdAt: competitionResults.createdAt,
      updatedAt: competitionResults.updatedAt,
    })
    .from(competitionResults)
    .where(eq(competitionResults.registrationId, registrationId))
    .limit(1);

  const baseResult: ResultInstitutionView = result ?? {
    id: "",
    registrationId,
    competitionId,
    resultStatus: "draft",
    resultLabel: null,
    resultNotes: null,
    isWinner: false,
    publishedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  return {
    ...baseResult,
    registrationType: meta.registrationType,
    teamName: meta.teamName,
    activeMemberCount,
  };
};

/**
 * Create or update a draft result. Rejected if the result is already published —
 * callers must unpublish first. Uses INSERT ... ON CONFLICT DO UPDATE semantics.
 */
export const upsertResultDraft = async (
  institutionId: string,
  competitionId: string,
  registrationId: string,
  actorUserId: string,
  input: ResultDraftInput,
  db: Database = getDb(),
): Promise<ResultInstitutionView> => {
  return db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competitionId);
    await assertOwnedCompetitionAcceptsResultMutations(institutionId, competitionId, tx);
    await assertCompetitionNotFrozen(
      tx,
      competitionId,
      (code, message) => new ResultError(code, 409, message),
    );

    const meta = await loadRegistrationMeta(competitionId, registrationId, tx);
    if (!meta) {
      throw new ResultError("result_registration_not_found", 404, "Registration not found");
    }

    await assertResultIsNotOnOwnEntry(tx, competitionId, registrationId, actorUserId);
    await assertActorHoldsNoEntryInCompetition(tx, competitionId, actorUserId);

    // Reject upsert if the result is already published — callers must unpublish first.
    const [existing] = await tx
      .select({ resultStatus: competitionResults.resultStatus })
      .from(competitionResults)
      .where(eq(competitionResults.registrationId, registrationId))
      .limit(1);

    if (existing?.resultStatus === "published") {
      throw new ResultError(
        "result_already_published",
        409,
        "Result is already published — unpublish before editing",
      );
    }

    const now = new Date();
    const [row] = await tx
      .insert(competitionResults)
      .values({
        registrationId,
        competitionId,
        resultStatus: "draft",
        resultLabel: input.resultLabel ?? null,
        resultNotes: input.resultNotes ?? null,
        isWinner: input.isWinner ?? false,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: competitionResults.registrationId,
        set: {
          resultLabel: input.resultLabel ?? null,
          resultNotes: input.resultNotes ?? null,
          isWinner: input.isWinner ?? false,
          updatedAt: now,
        },
      })
      .returning();

    return row!;
  });
};

const keepFirstPublishedAt = (now: Date) =>
  sql`COALESCE(${competitionResults.firstPublishedAt}, ${now.toISOString()}::timestamptz)`;

const publishTeamResultRows = async (
  tx: DbOrTx,
  competitionId: string,
  teamId: string,
  draft: { resultLabel: string | null; resultNotes: string | null; isWinner: boolean },
  now: Date,
) => {
  // Fetch the team's registrations that are not cancelled, then upsert a published result row
  // for each — this creates rows for members who have no result row yet
  // (only the captain's registration has a draft row from upsertResultDraft).
  const memberRegs = await tx
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, teamId),
        eq(competitionRegistrations.competitionId, competitionId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );
  if (memberRegs.length === 0) return [];

  return tx
    .insert(competitionResults)
    .values(
      memberRegs.map((r) => ({
        registrationId: r.id,
        competitionId,
        resultStatus: "published" as const,
        resultLabel: draft.resultLabel,
        resultNotes: draft.resultNotes,
        isWinner: draft.isWinner,
        publishedAt: now,
        firstPublishedAt: now,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: competitionResults.registrationId,
      set: {
        resultStatus: "published" as const,
        resultLabel: draft.resultLabel,
        resultNotes: draft.resultNotes,
        isWinner: draft.isWinner,
        publishedAt: now,
        firstPublishedAt: sql`COALESCE(${competitionResults.firstPublishedAt}, excluded.first_published_at)`,
        updatedAt: now,
      },
    })
    .returning();
};

const writeResultPublishedAudit = async (
  tx: DbOrTx,
  entry: {
    institutionId: string;
    actorMembershipId: string;
    competitionId: string;
    registrationId: string;
    resultLabel: string | null;
    registrationType: CompetitionRegistrationType;
    teamId: string | null;
  },
): Promise<void> => {
  await tx.insert(institutionAuditLogs).values({
    institutionId: entry.institutionId,
    targetMembershipId: entry.actorMembershipId,
    action: "result_published",
    metadata: {
      competitionId: entry.competitionId,
      registrationId: entry.registrationId,
      resultLabel: entry.resultLabel,
      registrationType: entry.registrationType,
      ...(entry.teamId ? { teamId: entry.teamId } : {}),
    },
  });
};

/**
 * Transition result draft → published for a registration.
 * Validates result_label is non-null/non-blank before commit.
 * For team registrations, bulk-updates all member rows under team_id + competition_id
 * in the same transaction.
 * Writes a result_published audit log entry inside the same transaction (5.4 / 5.3-D4).
 * Returns the updated result row for the given registrationId.
 */
export const publishResult = async (
  institutionId: string,
  competitionId: string,
  registrationId: string,
  actorUserId: string,
  actorMembershipId: string,
  db: Database = getDb(),
): Promise<{ result: ResultInstitutionView; teamId: string | null; publishedAt: Date }> => {
  // `now` is the publish-event timestamp written to every member row's published_at. It is also
  // returned so the caller can fold it into the result.published idempotency key — each genuine
  // publish (including an unpublish→republish) is then a distinct BullMQ job that fires, while a
  // true double-enqueue of the SAME publish event still dedups on the identical timestamp.
  const now = new Date();

  const outcome = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competitionId);
    await assertOwnedCompetitionAcceptsResultMutations(institutionId, competitionId, tx);
    await assertCompetitionNotFrozen(
      tx,
      competitionId,
      (code, message) => new ResultError(code, 409, message),
    );

    const meta = await loadRegistrationMeta(competitionId, registrationId, tx);
    if (!meta) {
      throw new ResultError("result_registration_not_found", 404, "Registration not found");
    }

    await assertResultIsNotOnOwnEntry(tx, competitionId, registrationId, actorUserId);
    await assertActorHoldsNoEntryInCompetition(tx, competitionId, actorUserId);
    if (meta.status === "cancelled") {
      throw new ResultError(
        "result_registration_cancelled",
        409,
        "Results cannot be published for a cancelled registration",
      );
    }

    // Label check inside the transaction: prevents a concurrent null-label upsert
    // from producing a published row between the check and the UPDATE commit.
    const [existing] = await tx
      .select({
        resultLabel: competitionResults.resultLabel,
        resultNotes: competitionResults.resultNotes,
        isWinner: competitionResults.isWinner,
      })
      .from(competitionResults)
      .where(eq(competitionResults.registrationId, registrationId))
      .limit(1);

    if (!existing || !existing.resultLabel?.trim()) {
      throw new ResultError(
        "result_label_required",
        422,
        "result_label must be non-blank before publishing",
      );
    }

    let rows;
    if (meta.teamId) {
      rows = await publishTeamResultRows(tx, competitionId, meta.teamId, existing, now);
    } else {
      rows = await tx
        .update(competitionResults)
        .set({
          resultStatus: "published",
          publishedAt: now,
          firstPublishedAt: keepFirstPublishedAt(now),
          updatedAt: now,
        })
        .where(
          and(
            eq(competitionResults.registrationId, registrationId),
            eq(competitionResults.competitionId, competitionId),
          ),
        )
        .returning();
    }

    await writeResultPublishedAudit(tx, {
      institutionId,
      actorMembershipId,
      competitionId,
      registrationId,
      resultLabel: existing.resultLabel,
      registrationType: meta.registrationType,
      teamId: meta.teamId,
    });

    return { rows, meta };
  });

  const row =
    outcome.rows.find((result) => result.registrationId === registrationId) ?? outcome.rows[0];
  if (!row) {
    throw new ResultError("result_registration_not_found", 404, "Registration not found");
  }

  return { result: row, teamId: outcome.meta.teamId, publishedAt: now };
};

export type CabangResultsPublished = {
  entries: Array<{ registrationId: string; teamId: string | null }>;
  skippedWithoutLabelCount: number;
  publishedAt: Date;
};

type CabangDraft = {
  registrationId: string;
  resultLabel: string | null;
  resultNotes: string | null;
  isWinner: boolean;
  updatedAt: Date;
  teamId: string | null;
  registrationType: CompetitionRegistrationType;
};

const isNewerDraft = (candidate: CabangDraft, current: CabangDraft): boolean => {
  const candidateTime = candidate.updatedAt.getTime();
  const currentTime = current.updatedAt.getTime();
  if (candidateTime !== currentTime) return candidateTime > currentTime;
  return candidate.registrationId < current.registrationId;
};

const planCabangEntries = (
  drafts: CabangDraft[],
): { entries: CabangDraft[]; skippedWithoutLabelCount: number } => {
  const labelled = drafts.filter((draft) => Boolean(draft.resultLabel?.trim()));
  const entries: CabangDraft[] = [];
  const entryIndexByTeamId = new Map<string, number>();

  for (const draft of labelled) {
    if (draft.teamId === null) {
      entries.push(draft);
      continue;
    }

    const teamEntryIndex = entryIndexByTeamId.get(draft.teamId);
    if (teamEntryIndex === undefined) {
      entryIndexByTeamId.set(draft.teamId, entries.length);
      entries.push(draft);
    } else if (isNewerDraft(draft, entries[teamEntryIndex]!)) {
      entries[teamEntryIndex] = draft;
    }
  }

  return { entries, skippedWithoutLabelCount: drafts.length - labelled.length };
};

// The bulk publish waits for the event end. A competition with no event end never passes it.
const assertCompetitionEventHasEnded = async (
  db: DbOrTx,
  competitionId: string,
  now: Date,
): Promise<void> => {
  const [competition] = await db
    .select({ eventEndAt: competitions.eventEndAt })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);
  const eventEndAt = competition?.eventEndAt ?? null;
  if (hasEventEnded(eventEndAt, now)) return;
  throw new ResultError(
    "result_publish_before_event_end",
    409,
    bulkPublishWaitMessageOf(eventEndAt, "id"),
    { eventEndAt: eventEndAt?.toISOString() ?? null },
  );
};

/**
 * Publishes every draft result of one cabang in one transaction, as publishResult publishes one.
 * A draft with a blank label is left as it is and counted, a cancelled registration's draft is not
 * read, and a team is published once to every row of the team. The cabang is read with the route's
 * competition, so a cabang of another competition publishes nothing.
 */
export const publishCabangResults = async (
  institutionId: string,
  competitionId: string,
  categoryId: string,
  actorUserId: string,
  actorMembershipId: string,
  db: Database = getDb(),
): Promise<CabangResultsPublished> => {
  const now = new Date();

  const plan = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competitionId);
    await assertOwnedCompetitionAcceptsResultMutations(institutionId, competitionId, tx);
    await assertCompetitionNotFrozen(
      tx,
      competitionId,
      (code, message) => new ResultError(code, 409, message),
    );

    const [cabang] = await tx
      .select({ id: competitionCategories.id })
      .from(competitionCategories)
      .where(
        and(
          eq(competitionCategories.id, categoryId),
          eq(competitionCategories.competitionId, competitionId),
        ),
      )
      .limit(1);
    if (!cabang) {
      throw new ResultError("result_category_not_found", 404, CATEGORY_NOT_FOUND_MESSAGE);
    }

    await assertActorHoldsNoEntryInCompetition(tx, competitionId, actorUserId);

    const drafts = await tx
      .select({
        registrationId: competitionResults.registrationId,
        resultLabel: competitionResults.resultLabel,
        resultNotes: competitionResults.resultNotes,
        isWinner: competitionResults.isWinner,
        updatedAt: competitionResults.updatedAt,
        teamId: competitionRegistrations.teamId,
        registrationType: competitionRegistrations.registrationType,
      })
      .from(competitionResults)
      .innerJoin(
        competitionRegistrations,
        eq(competitionRegistrations.id, competitionResults.registrationId),
      )
      .where(
        and(
          eq(competitionResults.competitionId, competitionId),
          eq(competitionResults.resultStatus, "draft"),
          eq(competitionRegistrations.competitionId, competitionId),
          eq(competitionRegistrations.categoryId, categoryId),
          ne(competitionRegistrations.status, "cancelled"),
        ),
      );

    const { entries, skippedWithoutLabelCount } = planCabangEntries(drafts);

    for (const entry of entries) {
      await assertResultIsNotOnOwnEntry(tx, competitionId, entry.registrationId, actorUserId);
    }

    await assertCompetitionEventHasEnded(tx, competitionId, now);

    for (const entry of entries) {
      if (entry.teamId === null) {
        await tx
          .update(competitionResults)
          .set({
            resultStatus: "published",
            publishedAt: now,
            firstPublishedAt: keepFirstPublishedAt(now),
            updatedAt: now,
          })
          .where(
            and(
              eq(competitionResults.registrationId, entry.registrationId),
              eq(competitionResults.competitionId, competitionId),
              eq(competitionResults.resultStatus, "draft"),
            ),
          );
      } else {
        await publishTeamResultRows(tx, competitionId, entry.teamId, entry, now);
      }

      await writeResultPublishedAudit(tx, {
        institutionId,
        actorMembershipId,
        competitionId,
        registrationId: entry.registrationId,
        resultLabel: entry.resultLabel,
        registrationType: entry.registrationType,
        teamId: entry.teamId,
      });
    }

    return { entries, skippedWithoutLabelCount };
  });

  return {
    entries: plan.entries.map((entry) => ({
      registrationId: entry.registrationId,
      teamId: entry.teamId,
    })),
    skippedWithoutLabelCount: plan.skippedWithoutLabelCount,
    publishedAt: now,
  };
};

/**
 * Transition result published → draft for a registration.
 * Nulls published_at. Mirrors publishResult's team bulk-update pattern.
 * Writes a result_unpublished audit log entry inside the same transaction (5.4 / 5.3-D4).
 */
export const unpublishResult = async (
  institutionId: string,
  competitionId: string,
  registrationId: string,
  actorUserId: string,
  actorMembershipId: string,
  db: Database = getDb(),
): Promise<ResultInstitutionView> => {
  if (!(await ownsCompetition(institutionId, competitionId, db))) {
    throw new ResultError("result_registration_not_found", 404, "Registration not found");
  }

  const meta = await loadRegistrationMeta(competitionId, registrationId, db);
  if (!meta) {
    throw new ResultError("result_registration_not_found", 404, "Registration not found");
  }
  await assertCompetitionNotFrozen(
    db,
    competitionId,
    (code, message) => new ResultError(code, 409, message),
  );

  const now = new Date();

  const updatedRows = await db.transaction(async (tx) => {
    await assertResultIsNotOnOwnEntry(tx, competitionId, registrationId, actorUserId);
    await assertActorHoldsNoEntryInCompetition(tx, competitionId, actorUserId);

    let rows;
    if (meta.teamId) {
      rows = await tx
        .update(competitionResults)
        .set({ resultStatus: "draft", publishedAt: null, updatedAt: now })
        .where(
          and(
            eq(competitionResults.competitionId, competitionId),
            sql`${competitionResults.registrationId} IN (
              SELECT id FROM competition_registrations
              WHERE team_id = ${meta.teamId} AND competition_id = ${competitionId}
            )`,
          ),
        )
        .returning();
    } else {
      rows = await tx
        .update(competitionResults)
        .set({ resultStatus: "draft", publishedAt: null, updatedAt: now })
        .where(
          and(
            eq(competitionResults.registrationId, registrationId),
            eq(competitionResults.competitionId, competitionId),
          ),
        )
        .returning();
    }

    await tx.insert(institutionAuditLogs).values({
      institutionId,
      targetMembershipId: actorMembershipId,
      action: "result_unpublished",
      metadata: { competitionId, registrationId },
    });

    return rows;
  });

  const row = updatedRows.find((r) => r.registrationId === registrationId) ?? updatedRows[0];
  if (!row) {
    throw new ResultError("result_registration_not_found", 404, "Registration not found");
  }

  return row;
};

/**
 * Candidate-scoped result read. Returns result_label and result_notes only when the
 * result is published and belongs to the requesting candidate. Returns null when
 * absent, unpublished, or the registration does not belong to the candidate (caller
 * converts to 404 — no information leak).
 */
export const getPublishedResultForCandidate = async (
  candidateUserId: string,
  competitionId: string,
  registrationId: string,
  db: Database = getDb(),
): Promise<ResultCandidateView | null> => {
  // Confirm the registration belongs to the candidate before reading result.
  const [reg] = await db
    .select({ studentId: competitionRegistrations.studentId })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.id, registrationId),
        eq(competitionRegistrations.competitionId, competitionId),
      ),
    )
    .limit(1);

  // IDOR: missing, wrong competition, or wrong owner all collapse to null.
  if (!reg || reg.studentId !== candidateUserId) return null;

  // Filter by published status in the WHERE clause so result_status is not projected
  // into the result shape — only result_label and result_notes reach the candidate.
  const [result] = await db
    .select({
      resultLabel: competitionResults.resultLabel,
      resultNotes: competitionResults.resultNotes,
    })
    .from(competitionResults)
    .where(
      and(
        eq(competitionResults.registrationId, registrationId),
        eq(competitionResults.resultStatus, "published"),
      ),
    )
    .limit(1);

  if (!result || !result.resultLabel) return null;

  return {
    resultLabel: result.resultLabel,
    resultNotes: result.resultNotes,
  };
};

export type CandidatePublishedResultSummary = {
  registrationId: string;
  competitionId: string;
  competitionTitle: string;
  competitionSlug: string;
  institutionSlug: string;
  resultLabel: string;
  resultNotes: string | null;
  publishedAt: Date;
  // A private storage key of the organising institution's logo, for display.
  institutionLogoR2Key: string | null;
};

/**
 * List all published results for a candidate across all their registrations.
 * Used for the candidate result listing page. Only confirmed registrations are included.
 */
export const listCandidatePublishedResults = async (
  candidateUserId: string,
  db: Database = getDb(),
): Promise<CandidatePublishedResultSummary[]> => {
  const rows = await db
    .select({
      registrationId: competitionRegistrations.id,
      competitionId: competitions.id,
      competitionTitle: competitions.title,
      competitionSlug: competitions.slug,
      institutionSlug: institutions.slug,
      resultLabel: competitionResults.resultLabel,
      resultNotes: competitionResults.resultNotes,
      publishedAt: competitionResults.publishedAt,
      institutionLogoR2Key: institutions.logoR2Key,
    })
    .from(competitionRegistrations)
    .innerJoin(
      competitionResults,
      eq(competitionResults.registrationId, competitionRegistrations.id),
    )
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(competitionRegistrations.studentId, candidateUserId),
        eq(competitionResults.resultStatus, "published"),
        isNotNull(competitionResults.publishedAt),
        isNotNull(competitionResults.resultLabel),
      ),
    );

  return rows
    .filter((r) => r.resultLabel !== null && r.publishedAt !== null)
    .map((r) => ({
      registrationId: r.registrationId,
      competitionId: r.competitionId,
      competitionTitle: r.competitionTitle,
      competitionSlug: r.competitionSlug,
      institutionSlug: r.institutionSlug,
      resultLabel: r.resultLabel!,
      resultNotes: r.resultNotes,
      publishedAt: r.publishedAt!,
      institutionLogoR2Key: r.institutionLogoR2Key,
    }));
};
