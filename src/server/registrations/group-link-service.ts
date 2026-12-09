import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/registrations/group-link-service");

import { and, eq } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionRegistrations,
  teamMemberships,
} from "@/server/db/schema";
import { isRegistrationConfirmedPaid } from "@/server/finance/paid-registration";
import { loadEntryCabang } from "@/server/competitions/hosted-cabang-store";
import { canAccessRegistration } from "@/server/submissions/submission-service";

/**
 * The group link of a cabang, for the account that holds its own confirmed registration there.
 * Only the caller's own row decides: the status of a teammate's row is never read. A frozen
 * competition changes nothing.
 */
export const getGroupLinkForUserInCabang = async (
  userId: string,
  categoryId: string,
  db: Database = getDb(),
): Promise<string | null> => {
  const [cabang] = await db
    .select({
      groupLink: competitionCategories.groupLink,
      cancelledAt: competitionCategories.cancelledAt,
      competitionId: competitionCategories.competitionId,
    })
    .from(competitionCategories)
    .where(eq(competitionCategories.id, categoryId))
    .limit(1);
  if (!cabang) return null;
  if (cabang.groupLink === null) return null;
  if (cabang.cancelledAt !== null) return null;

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
  if (!ownRegistration) return null;

  if (ownRegistration.registrationType === "team") {
    if (ownRegistration.teamId === null) return null;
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
    if (!membership) return null;
  }

  const entryCabang = await loadEntryCabang(db, cabang.competitionId, categoryId);
  if (!entryCabang) return null;
  if (entryCabang.isPaid && !(await isRegistrationConfirmedPaid(ownRegistration.id, db))) {
    return null;
  }

  return cabang.groupLink;
};

/**
 * The group link shown on the registration page at this address. The registration in the address
 * only proves the caller may open the page and names the cabang. Its own status decides nothing.
 */
export const getGroupLinkForRegistration = async (
  registrationId: string,
  userId: string,
  db: Database = getDb(),
): Promise<string | null> => {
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
  if (!urlRegistration) return null;

  const mayOpenRegistration = await canAccessRegistration(urlRegistration, userId, db);
  if (!mayOpenRegistration) return null;

  return getGroupLinkForUserInCabang(userId, urlRegistration.categoryId, db);
};
