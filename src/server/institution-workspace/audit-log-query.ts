import { and, asc, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { institutionAuditLogs, users } from "@/server/db/schema";
import { containsPattern } from "@/server/db/like-pattern";
import type { Database } from "@/server/db/client";

/** What the audit log page narrows one institution's log by. Empty fields narrow nothing. */
export type AuditLogQuery = {
  eventType: string;
  actorUserId: string;
  fromInclusive: Date | null;
  toExclusive: Date | null;
  // Cari: the typed text matched against the actor's name, and the event types whose shown name
  // contains it, resolved by the caller that owns those names.
  text: string;
  eventTypesNamedByText: readonly string[];
};

export type AuditLogRow = {
  id: string;
  eventType: string;
  actorName: string | null;
  metadata: unknown;
  createdAt: Date;
};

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
    const actorMatches = ilike(users.name, containsPattern(query.text));
    const textMatch =
      query.eventTypesNamedByText.length > 0
        ? or(actorMatches, inArray(institutionAuditLogs.action, [...query.eventTypesNamedByText]))
        : actorMatches;
    if (textMatch) conditions.push(textMatch);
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

/** One page of the kept rows, newest first, with the count of every kept row. */
export async function listAuditLogPage(
  institutionId: string,
  query: AuditLogQuery,
  page: { limit: number; offset: number },
  db: Database,
): Promise<{ rows: AuditLogRow[]; total: number }> {
  const where = buildAuditLogWhere(institutionId, query);
  const [rows, countRows] = await Promise.all([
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
      .orderBy(desc(institutionAuditLogs.createdAt))
      .limit(page.limit)
      .offset(page.offset),
    db
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(institutionAuditLogs)
      .leftJoin(users, eq(users.id, institutionAuditLogs.actorUserId))
      .where(where),
  ]);
  return { rows, total: countRows[0]?.count ?? 0 };
}
