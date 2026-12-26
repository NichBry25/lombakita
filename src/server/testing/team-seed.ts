// Test-only. A free team competition, its people and its team, and the deletion of an account
// through the production path. Every username and slug starts with the marker, so a file that
// commits its rows can delete them again.

import { and, eq } from "drizzle-orm";
import { deidentifyAccount } from "@/server/accounts/account-deidentification-service";
import type { Database } from "@/server/db/client";
import {
  competitions,
  institutionMemberships,
  institutions,
  teamMemberships,
  teams,
  userProfiles,
  users,
} from "@/server/db/schema";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";

export type SeedWriter = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

export type SeededPerson = { id: string; email: string; username: string };

export type SeededTeamCompetition = {
  institutionId: string;
  institutionSlug: string;
  organiserId: string;
  competitionId: string;
  competitionSlug: string;
  categoryId: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

let seeded = 0;
// Lowercase letters and digits only, so a username built from it passes the invite resolver.
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seeded++}`;

export const seedPerson = async (
  db: SeedWriter,
  marker: string,
  options: { displayName?: string; createdAt?: Date; email?: string } = {},
): Promise<SeededPerson> => {
  const username = `${marker}_${uniqueSuffix()}`;
  const email = options.email ?? `${username}@example.test`;
  const createdAt = options.createdAt ?? new Date(Date.now() - DAY_MS);
  const [row] = await db
    .insert(users)
    .values({
      email,
      username,
      createdAt,
      emailVerified: createdAt,
      candidateVerifiedAt: createdAt,
    })
    .returning({ id: users.id });
  if (options.displayName !== undefined) {
    await db.insert(userProfiles).values({ userId: row!.id, displayName: options.displayName });
  }
  return { id: row!.id, email, username };
};

export const seedTeamCompetition = async (
  db: SeedWriter,
  marker: string,
  size: { minTeamSize: number; maxTeamSize: number },
): Promise<SeededTeamCompetition> => {
  const suffix = uniqueSuffix();
  const organiser = await seedPerson(db, marker);
  const institutionSlug = `${marker}-inst-${suffix}`;
  const competitionSlug = `${marker}-comp-${suffix}`;
  const now = Date.now();

  const [institution] = await db
    .insert(institutions)
    .values({
      slug: institutionSlug,
      institutionType: "company",
      displayName: `Panitia ${suffix}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  await db.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: organiser.id,
    membershipRole: "institution_owner",
    status: "active",
  });
  const [competition] = await db
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: competitionSlug,
      title: `Lomba ${suffix}`,
      status: "published",
      publishedAt: new Date(now - 10 * DAY_MS),
      mode: "team",
      minTeamSize: size.minTeamSize,
      maxTeamSize: size.maxTeamSize,
      registrationStartAt: new Date(now - 10 * DAY_MS),
      registrationEndAt: new Date(now + 30 * DAY_MS),
      eventStartAt: new Date(now + 60 * DAY_MS),
      allowCancellation: true,
      cancellationCutoffDays: 1,
    })
    .returning({ id: competitions.id });
  const categoryId = await plantCabangFromCompetition(db, competition!.id);

  return {
    institutionId: institution!.id,
    institutionSlug,
    organiserId: organiser.id,
    competitionId: competition!.id,
    competitionSlug,
    categoryId,
  };
};

// A forming team whose first person is its captain.
export const seedTeam = async (
  db: SeedWriter,
  competition: SeededTeamCompetition,
  captain: SeededPerson,
  members: SeededPerson[],
): Promise<string> => {
  const [team] = await db
    .insert(teams)
    .values({
      competitionId: competition.competitionId,
      categoryId: competition.categoryId,
      captainId: captain.id,
      name: `Tim ${uniqueSuffix()}`,
      status: "forming",
    })
    .returning({ id: teams.id });
  const rows = [captain, ...members].map((person) => ({
    teamId: team!.id,
    userId: person.id,
    role: person.id === captain.id ? ("captain" as const) : ("member" as const),
    status: "active" as const,
  }));
  await db.insert(teamMemberships).values(rows);
  return team!.id;
};

export const membershipIdOf = async (
  db: SeedWriter,
  teamId: string,
  userId: string,
): Promise<string> => {
  const [row] = await db
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.userId, userId)));
  return row!.id;
};

// The production deletion, run by an operator planted for it. The calling test replaces the storage
// client, which the deletion asks to remove the person's files.
export const deleteAccount = async (
  db: SeedWriter,
  marker: string,
  person: SeededPerson,
): Promise<void> => {
  const operator = await seedPerson(db, marker);
  await db.update(users).set({ role: "platform_ops" }).where(eq(users.id, operator.id));
  await deidentifyAccount(
    operator.id,
    person.id,
    { confirmUsername: person.username, reason: "permintaan pemilik" },
    db as Database,
  );
};
