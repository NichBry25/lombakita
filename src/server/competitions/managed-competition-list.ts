import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { MEMBER_ROLES } from "@/server/competitions/competition-access";
import { type Database, getDb } from "@/server/db/client";
import {
  competitions,
  type CompetitionStatus,
  institutionMemberships,
  institutions,
} from "@/server/db/schema";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/managed-competition-list");

export const MANAGED_COMPETITIONS_PAGE_SIZE = 20;

export type ManagedCompetitionRow = {
  id: string;
  slug: string;
  title: string;
  status: CompetitionStatus;
  cancelledAt: Date | null;
  registrationEndAt: Date | null;
  eventStartAt: Date | null;
  eventEndAt: Date | null;
  institutionSlug: string;
  institutionName: string;
  institutionSuspendedAt: Date | null;
};

export type ManagedCompetitionPage = { competitions: ManagedCompetitionRow[]; total: number };

/**
 * One page of the hosted competitions of every institution that the user runs as an active owner or
 * staff member, newest first, with the number of them over all pages. A deleted competition and one
 * with no title yet are left out.
 */
export const listManagedCompetitions = async (
  userId: string,
  { page, status }: { page: number; status?: CompetitionStatus },
  db: Database = getDb(),
): Promise<ManagedCompetitionPage> => {
  const managedInstitutionIds = db
    .select({ id: institutionMemberships.institutionId })
    .from(institutionMemberships)
    .where(
      and(
        eq(institutionMemberships.userId, userId),
        eq(institutionMemberships.status, "active"),
        inArray(institutionMemberships.membershipRole, [...MEMBER_ROLES]),
      ),
    );
  const where = and(
    inArray(competitions.institutionId, managedInstitutionIds),
    eq(competitions.channel, "hosted"),
    isNull(competitions.deletedAt),
    ne(competitions.title, ""),
    status ? eq(competitions.status, status) : undefined,
  );

  const rows = await db
    .select({
      id: competitions.id,
      slug: competitions.slug,
      title: competitions.title,
      status: competitions.status,
      cancelledAt: competitions.cancelledAt,
      registrationEndAt: competitions.registrationEndAt,
      eventStartAt: competitions.eventStartAt,
      eventEndAt: competitions.eventEndAt,
      institutionSlug: institutions.slug,
      institutionName: institutions.displayName,
      institutionSuspendedAt: institutions.suspendedAt,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(where)
    .orderBy(desc(competitions.createdAt), asc(competitions.id))
    .limit(MANAGED_COMPETITIONS_PAGE_SIZE)
    .offset((page - 1) * MANAGED_COMPETITIONS_PAGE_SIZE);
  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(competitions)
    .where(where);

  return { competitions: rows, total: countRow?.count ?? 0 };
};
