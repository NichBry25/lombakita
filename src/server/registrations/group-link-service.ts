import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/registrations/group-link-service");

import { and, asc, eq } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionCategoryGroupLinks,
  competitionRegistrations,
  teamMemberships,
} from "@/server/db/schema";
import type { GroupLink } from "@/lib/competitions/group-links";
import { isRegistrationConfirmedPaid } from "@/server/finance/paid-registration";
import { loadEntryCabang } from "@/server/competitions/hosted-cabang-store";
import { canAccessRegistration } from "@/server/submissions/submission-service";

/**
 * Whether the account may see the group links of a cabang: the cabang is not cancelled, the
 * account's own registration there is confirmed, its team membership is active for a team row,
 * and the payment is verified for a paid cabang. Whether the cabang holds any link is not read.
 * Only the caller's own row decides, and a frozen competition changes nothing.
 */
export const maySeeGroupLinksOfCabang = async (
  userId: string,
  categoryId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const [cabang] = await db
    .select({
      cancelledAt: competitionCategories.cancelledAt,
      competitionId: competitionCategories.competitionId,
    })
    .from(competitionCategories)
    .where(eq(competitionCategories.id, categoryId))
    .limit(1);
  if (!cabang) return false;
  if (cabang.cancelledAt !== null) return false;

  const [ownRegistration] = await db
    .select({
      id: competitionRegistrations.id,
      registrationType: competitionRegistrations.registrationType,
      teamId: competitionRegistrations.teamId,
    })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.categoryId, categoryId),
        eq(competitionRegistrations.studentId, userId),
        eq(competitionRegistrations.status, "confirmed"),
      ),
    )
    .limit(1);
  if (!ownRegistration) return false;

  if (ownRegistration.registrationType === "team") {
    if (ownRegistration.teamId === null) return false;
    const [membership] = await db
      .select({ id: teamMemberships.id })
      .from(teamMemberships)
      .where(
        and(
          eq(teamMemberships.teamId, ownRegistration.teamId),
          eq(teamMemberships.userId, userId),
          eq(teamMemberships.status, "active"),
        ),
      )
      .limit(1);
    if (!membership) return false;
  }

  const entryCabang = await loadEntryCabang(db, cabang.competitionId, categoryId);
  if (!entryCabang) return false;
  if (entryCabang.isPaid && !(await isRegistrationConfirmedPaid(ownRegistration.id, db))) {
    return false;
  }

  return true;
};

/** The group links of a cabang in their order, for an account that may see them, and none otherwise. */
export const getGroupLinksForUserInCabang = async (
  userId: string,
  categoryId: string,
  db: Database = getDb(),
): Promise<GroupLink[]> => {
  const mayOpen = await maySeeGroupLinksOfCabang(userId, categoryId, db);
  if (!mayOpen) return [];

  return db
    .select({
      url: competitionCategoryGroupLinks.url,
      description: competitionCategoryGroupLinks.description,
    })
    .from(competitionCategoryGroupLinks)
    .where(eq(competitionCategoryGroupLinks.categoryId, categoryId))
    .orderBy(asc(competitionCategoryGroupLinks.position));
};

/**
 * The group links shown on the registration page at this address. The registration in the address
 * only proves the caller may open the page and names the cabang. Its own status decides nothing.
 */
export const getGroupLinksForRegistration = async (
  registrationId: string,
  userId: string,
  db: Database = getDb(),
): Promise<GroupLink[]> => {
  const [urlRegistration] = await db
    .select({
      id: competitionRegistrations.id,
      competitionId: competitionRegistrations.competitionId,
      categoryId: competitionRegistrations.categoryId,
      registrationType: competitionRegistrations.registrationType,
      studentId: competitionRegistrations.studentId,
      teamId: competitionRegistrations.teamId,
      status: competitionRegistrations.status,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.id, registrationId))
    .limit(1);
  if (!urlRegistration) return [];

  const mayOpenRegistration = await canAccessRegistration(urlRegistration, userId, db);
  if (!mayOpenRegistration) return [];

  return getGroupLinksForUserInCabang(userId, urlRegistration.categoryId, db);
};
