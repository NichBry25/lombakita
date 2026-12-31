import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/managed-competition-access");

import { eq } from "drizzle-orm";
import { AccessError } from "@/server/auth/access-core";
import {
  assertCompetitionAccess,
  assertInstitutionNotSuspended,
  type CompetitionRow,
} from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import { type Database, getDb } from "@/server/db/client";
import { institutions } from "@/server/db/schema";
import type { ToolPerson } from "@/server/mcp/personal-tool-gate";

export const userIdOf = (person: ToolPerson | null | undefined): string => {
  if (!person) throw new Error("A tool that needs a person was run with nobody signed in");
  return person.userId;
};

// The refusals that must not be told apart, because one would say that the competition exists.
export const isNoAccessRefusal = (error: unknown): boolean => {
  if (error instanceof AccessError) return error.code === "forbidden";
  return error instanceof CompetitionError && error.code === "competition_not_found";
};

/**
 * The hosted competition that the user runs as an active owner or staff member. Null alike for an
 * unknown id, a deleted competition, a repost, another institution and a role with no access.
 */
export const findManagedCompetition = async (
  userId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<CompetitionRow | null> => {
  try {
    const { competition } = await assertCompetitionAccess(userId, competitionId, "member", db);
    return competition.channel === "hosted" ? competition : null;
  } catch (error) {
    if (isNoAccessRefusal(error)) return null;
    throw error;
  }
};

export const readInstitutionSlug = async (
  institutionId: string,
  db: Database = getDb(),
): Promise<string> => {
  const [institution] = await db
    .select({ slug: institutions.slug })
    .from(institutions)
    .where(eq(institutions.id, institutionId))
    .limit(1);
  return institution!.slug;
};

export const isSuspendedInstitution = async (
  institutionId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  try {
    await assertInstitutionNotSuspended(institutionId, db);
    return false;
  } catch (error) {
    const isSuspension =
      error instanceof CompetitionError && error.code === "institution_suspended";
    if (isSuspension) return true;
    throw error;
  }
};
