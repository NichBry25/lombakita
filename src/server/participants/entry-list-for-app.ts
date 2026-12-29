import { and, eq, inArray, not, or, sql, type SQL } from "drizzle-orm";
import { REMOVED_BY_HOST_CANCELLATION_REASON } from "@/lib/finance/registration-cancellation";
import type { RegistrationDocumentDisplayStatus } from "@/lib/registration-documents/request-status";
import { type Database, getDb } from "@/server/db/client";
import { competitionRegistrations, teams } from "@/server/db/schema";
import {
  entryHasRequestedDocumentSql,
  registrationIsReplacedSql,
} from "@/server/participants/entry-status-sql";
import {
  type ListedParticipant,
  listCompetitionParticipants,
  PARTICIPANTS_PAGE_SIZE,
} from "@/server/participants/participant-service";
import { listDocumentRequestsForCompetition } from "@/server/registration-documents/registration-document-service";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/participants/entry-list-for-app");

// What a connected app is told of the entries of a competition. An entry is one person or one team.
// Each entry is built field by field, so no username, member, note, review or file leaves.

export type EntryStatusFilter = "all" | "confirmed" | "cancelled";

export type AppEntryDocument = { title: string; status: RegistrationDocumentDisplayStatus };

export type AppEntry = {
  // Of the individual, or of the captain of the team.
  registrationId: string;
  kind: "individual" | "team";
  // The display name of the person or the name of the team. Null when the person has filled in none.
  name: string | null;
  memberCount: number | null;
  status: "confirmed" | "cancelled" | "pending";
  registeredAt: string;
  removedByHost: boolean;
  submission: boolean;
  // Those of the individual, or of the captain's row, which also holds those of the team.
  documents: AppEntryDocument[];
  // Over every member of a team.
  documentsMissing: boolean;
};

export type AppEntryCounts = { confirmed: number; cancelled: number; removed: number };

export type AppEntryList = { entries: AppEntry[]; total: number; counts: AppEntryCounts };

export type AppEntryFilters = { status: EntryStatusFilter; categoryId?: string; page: number };

// A team is counted and listed as the row of its captain.
const readEntryCounts = async (
  competitionId: string,
  { status, categoryId }: AppEntryFilters,
  db: Database,
): Promise<{ total: number; counts: AppEntryCounts }> => {
  const isEntryRow = or(
    eq(competitionRegistrations.registrationType, "individual"),
    eq(competitionRegistrations.studentId, teams.captainId),
  );
  const scope = and(
    eq(competitionRegistrations.competitionId, competitionId),
    categoryId ? eq(competitionRegistrations.categoryId, categoryId) : undefined,
    isEntryRow,
    not(registrationIsReplacedSql()),
  );
  const countWhere = (condition: SQL) => sql<number>`count(*) filter (where ${condition})::int`;
  const isStatus = (value: "confirmed" | "cancelled") =>
    sql`${competitionRegistrations.status} = ${value}`;
  const wasRemoved = sql`${competitionRegistrations.cancellationReason} is not distinct from ${REMOVED_BY_HOST_CANCELLATION_REASON}`;

  const [row] = await db
    .select({
      total: status === "all" ? sql<number>`count(*)::int` : countWhere(isStatus(status)),
      confirmed: countWhere(isStatus("confirmed")),
      cancelled: countWhere(sql`${isStatus("cancelled")} and not ${wasRemoved}`),
      removed: countWhere(sql`${isStatus("cancelled")} and ${wasRemoved}`),
    })
    .from(competitionRegistrations)
    .leftJoin(teams, eq(teams.id, competitionRegistrations.teamId))
    .where(scope);

  const { total, ...counts } = row!;
  return { total, counts };
};

const readRegistrationIdsMissingDocuments = async (
  registrationIds: string[],
  db: Database,
): Promise<Set<string>> => {
  if (registrationIds.length === 0) return new Set();
  const rows = await db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(inArray(competitionRegistrations.id, registrationIds), entryHasRequestedDocumentSql()),
    );
  return new Set(rows.map((row) => row.id));
};

type EntryExtras = { documents: AppEntryDocument[]; documentsMissing: boolean };

const toAppEntry = (participant: ListedParticipant, extras: EntryExtras): AppEntry => {
  const { team, candidate } = participant;
  const name = team ? team.teamName : candidate?.displayName || null;
  return {
    registrationId: participant.registrationId,
    kind: participant.registrationType,
    name,
    memberCount: team ? team.activeMemberCount : null,
    status: participant.status === "pending_payment" ? "pending" : participant.status,
    registeredAt: participant.registeredAt,
    removedByHost: participant.removedByHost,
    submission: Boolean(participant.submission),
    ...extras,
  };
};

/**
 * One page of the entries of a competition, with the number that the filter matches and the counts
 * over all pages. It checks no membership: institutionId is the one that the access check of the
 * competition gave, and the caller has refused a suspended institution and a host who holds an entry.
 */
export const listEntriesForApp = async (
  institutionId: string,
  actorUserId: string,
  competitionId: string,
  filters: AppEntryFilters,
  db: Database = getDb(),
): Promise<AppEntryList> => {
  const { status, categoryId, page } = filters;
  const { participants } = await listCompetitionParticipants(
    institutionId,
    actorUserId,
    competitionId,
    { status, categoryId, page, limit: PARTICIPANTS_PAGE_SIZE, leaveOutReplaced: true },
    db,
  );
  const registrationIds = participants.map((participant) => participant.registrationId);
  const requests = await listDocumentRequestsForCompetition(
    institutionId,
    actorUserId,
    competitionId,
    { registrationIds },
    db,
  );
  const missingIds = await readRegistrationIdsMissingDocuments(registrationIds, db);
  const { total, counts } = await readEntryCounts(competitionId, filters, db);

  const entries = participants.map((participant) => {
    const ownRequests = requests.filter(
      (request) => request.registrationId === participant.registrationId,
    );
    const documents = ownRequests.map((request) => ({
      title: request.title,
      status: request.display.status,
    }));
    const documentsMissing = missingIds.has(participant.registrationId);
    return toAppEntry(participant, { documents, documentsMissing });
  });

  return { entries, total, counts };
};
