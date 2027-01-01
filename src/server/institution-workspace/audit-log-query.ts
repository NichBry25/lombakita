import { and, asc, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import {
  competitionParticipantRemovals,
  competitions,
  institutionAuditLogs,
  users,
} from "@/server/db/schema";
import { containsPattern } from "@/server/db/like-pattern";
import type { Database } from "@/server/db/client";
import { listCompetitionIdsWithEntry } from "@/server/participants/competition-entry-reads";

/** What the audit log page narrows one institution's log by. Empty fields narrow nothing. */
export type AuditLogQuery = {
  eventType: string;
  actorUserId: string;
  fromInclusive: Date | null;
  toExclusive: Date | null;
  // Cari: the typed text matched against the actor's name, plus the event types and the stored
  // actor names whose shown form contains it, resolved by the caller that owns those forms.
  text: string;
  eventTypesNamedByText: readonly string[];
  actorNamesNamedByText: readonly string[];
};

/** Who a participant removal group took out, and the lomba it was in. */
export type ParticipantRemovalNames = { removedNames: string[]; competitionTitle: string };

export type AuditLogRow = {
  id: string;
  eventType: string;
  actorName: string | null;
  metadata: unknown;
  createdAt: Date;
  participantRemoval: ParticipantRemovalNames | null;
  // Set on a row emptied because the reader holds an entry in the lomba it names.
  isHiddenFromEntrant?: true;
};

type StoredAuditLogRow = Omit<AuditLogRow, "participantRemoval">;

const REMOVAL_EVENT_TYPES: readonly string[] = [
  "participant.removed",
  "participant.removal_undone",
];

/**
 * The rows of this institution's log that the query keeps. Every condition is joined to the
 * institution scope, so no filter can reach another institution's rows.
 */
export function buildAuditLogWhere(institutionId: string, query: AuditLogQuery): SQL | undefined {
  const conditions: SQL[] = [eq(institutionAuditLogs.institutionId, institutionId)];
  if (query.eventType) conditions.push(eq(institutionAuditLogs.action, query.eventType));
  if (query.actorUserId) conditions.push(eq(institutionAuditLogs.actorUserId, query.actorUserId));
  if (query.fromInclusive)
    conditions.push(gte(institutionAuditLogs.createdAt, query.fromInclusive));
  if (query.toExclusive) conditions.push(lt(institutionAuditLogs.createdAt, query.toExclusive));
  if (query.text) {
    const textMatches: SQL[] = [ilike(users.name, containsPattern(query.text))];
    if (query.eventTypesNamedByText.length > 0)
      textMatches.push(inArray(institutionAuditLogs.action, [...query.eventTypesNamedByText]));
    if (query.actorNamesNamedByText.length > 0)
      textMatches.push(inArray(users.name, [...query.actorNamesNamedByText]));
    conditions.push(or(...textMatches)!);
  }
  return and(...conditions);
}

/** The event types and the actors that appear in this institution's log, for the filter lists. */
export async function listAuditLogFilterChoices(institutionId: string, db: Database) {
  const [eventTypeRows, actorRows] = await Promise.all([
    db
      .selectDistinct({ action: institutionAuditLogs.action })
      .from(institutionAuditLogs)
      .where(eq(institutionAuditLogs.institutionId, institutionId)),
    db
      .selectDistinct({ id: users.id, name: users.name })
      .from(institutionAuditLogs)
      .innerJoin(users, eq(users.id, institutionAuditLogs.actorUserId))
      .where(eq(institutionAuditLogs.institutionId, institutionId))
      .orderBy(asc(users.name)),
  ]);
  return { eventTypes: eventTypeRows.map((row) => row.action), actors: actorRows };
}

const competitionIdNamedBy = (metadata: unknown): string | null => {
  if (typeof metadata !== "object" || metadata === null) return null;
  const competitionId = (metadata as Record<string, unknown>).competitionId;
  return typeof competitionId === "string" && competitionId !== "" ? competitionId : null;
};

/**
 * Empties the metadata of every row that names a lomba in which the reader holds an entry. The row
 * keeps its event, its actor and its time.
 */
export const emptyRowsOfEnteredLomba = async <Row extends { metadata: unknown }>(
  rows: Row[],
  readerUserId: string,
  db: Database,
): Promise<Array<Row & { isHiddenFromEntrant?: true }>> => {
  const namedIds = rows.map((row) => competitionIdNamedBy(row.metadata));
  const competitionIds = [...new Set(namedIds.filter((id) => id !== null))];
  const enteredIds = await listCompetitionIdsWithEntry(db, readerUserId, competitionIds);
  return rows.map((row) => {
    const competitionId = competitionIdNamedBy(row.metadata);
    if (competitionId === null || !enteredIds.has(competitionId)) return row;
    return { ...row, metadata: null, isHiddenFromEntrant: true as const };
  });
};

const removalGroupIdOf = (row: StoredAuditLogRow): string | null => {
  if (!REMOVAL_EVENT_TYPES.includes(row.eventType)) return null;
  if (typeof row.metadata !== "object" || row.metadata === null) return null;
  const groupId = (row.metadata as Record<string, unknown>).removalGroupId;
  return typeof groupId === "string" && groupId !== "" ? groupId : null;
};

// One read for the whole page. A group holds one row per removed team member, so it is read apart
// from the paged query, whose limit, offset and total count audit rows. Only groups of this
// institution's own lomba are read.
const readRemovalsByGroupId = async (
  institutionId: string,
  groupIds: string[],
  db: Database,
): Promise<Map<string, ParticipantRemovalNames>> => {
  const byGroupId = new Map<string, ParticipantRemovalNames>();
  if (groupIds.length === 0) return byGroupId;
  const removalRows = await db
    .select({
      removalGroupId: competitionParticipantRemovals.removalGroupId,
      removedUserName: competitionParticipantRemovals.removedUserName,
      competitionTitle: competitions.title,
    })
    .from(competitionParticipantRemovals)
    .innerJoin(competitions, eq(competitions.id, competitionParticipantRemovals.competitionId))
    .where(
      and(
        inArray(competitionParticipantRemovals.removalGroupId, groupIds),
        eq(competitions.institutionId, institutionId),
      ),
    )
    .orderBy(
      asc(competitionParticipantRemovals.removedAt),
      asc(competitionParticipantRemovals.removedUserName),
    );
  for (const removal of removalRows) {
    const group = byGroupId.get(removal.removalGroupId);
    if (group) {
      group.removedNames.push(removal.removedUserName);
      continue;
    }
    byGroupId.set(removal.removalGroupId, {
      removedNames: [removal.removedUserName],
      competitionTitle: removal.competitionTitle,
    });
  }
  return byGroupId;
};

const withParticipantRemovals = async (
  institutionId: string,
  rows: StoredAuditLogRow[],
  db: Database,
): Promise<AuditLogRow[]> => {
  const groupIds = [...new Set(rows.map(removalGroupIdOf).filter((id) => id !== null))];
  const byGroupId = await readRemovalsByGroupId(institutionId, groupIds, db);
  return rows.map((row) => {
    const groupId = removalGroupIdOf(row);
    return { ...row, participantRemoval: groupId ? (byGroupId.get(groupId) ?? null) : null };
  });
};

/**
 * One page of the kept rows, newest first, with the count of every kept row. Rows of a lomba the
 * reader holds an entry in come back empty.
 */
export async function listAuditLogPage(
  institutionId: string,
  readerUserId: string,
  query: AuditLogQuery,
  page: { limit: number; offset: number },
  db: Database,
): Promise<{ rows: AuditLogRow[]; total: number }> {
  const where = buildAuditLogWhere(institutionId, query);
  const [storedRows, countRows] = await Promise.all([
    db
      .select({
        id: institutionAuditLogs.id,
        eventType: institutionAuditLogs.action,
        actorName: users.name,
        metadata: institutionAuditLogs.metadata,
        createdAt: institutionAuditLogs.createdAt,
      })
      .from(institutionAuditLogs)
      .leftJoin(users, eq(users.id, institutionAuditLogs.actorUserId))
      .where(where)
      .orderBy(desc(institutionAuditLogs.createdAt), asc(institutionAuditLogs.id))
      .limit(page.limit)
      .offset(page.offset),
    db
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(institutionAuditLogs)
      .leftJoin(users, eq(users.id, institutionAuditLogs.actorUserId))
      .where(where),
  ]);
  // Emptied before the removal names are read, so an emptied row names nobody.
  const readableRows = await emptyRowsOfEnteredLomba(storedRows, readerUserId, db);
  const rows = await withParticipantRemovals(institutionId, readableRows, db);
  return { rows, total: countRows[0]?.count ?? 0 };
}
