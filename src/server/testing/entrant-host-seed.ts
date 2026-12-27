// Fixtures for the tests of a host who holds an entry in a competition of their own institution.
// Registrations, teams, invitations, review notes, result drafts and document requests are written
// by the product's own services. Accounts, institutions, memberships and competitions are inserted
// directly, and so are the two uploaded files, which the product writes only after a real upload.
//
// The caller's test file mocks "@/server/async/enqueue", because no queue runs.

import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { expect } from "vitest";
import * as schema from "@/server/db/schema";
import {
  competitionDocumentRequestFiles,
  competitionDocumentRequests,
  competitionRegistrations,
  competitionSubmissions,
  competitions,
  institutionMemberships,
  institutions,
  teamMemberships,
  teams,
  userProfiles,
  users,
} from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import {
  cancelRegistration,
  createIndividualRegistration,
} from "@/server/registrations/registration-service";
import {
  acceptTeamInvitationForUser,
  createTeam,
  inviteTeamMember,
  removeTeamMember,
} from "@/server/teams/team-service";
import {
  cancelTeamRegistration,
  submitTeamRegistration,
} from "@/server/teams/team-registration-service";
import { updateRegistrationReview } from "@/server/participants/review-service";
import { upsertResultDraft } from "@/server/participants/result-service";
import { createDocumentRequestsForRegistrations } from "@/server/registration-documents/registration-document-service";

const DAY_MS = 86_400_000;

export const RIVAL_NAME = "Rival Rahasia";
export const RIVAL_INTERNAL_NOTE = "Catatan internal rival";
export const RIVAL_FILE_NAME = "karya-rival.pdf";
export const SUBMITTED_REQUEST_TITLE = "Kartu pelajar";
export const OPEN_REQUEST_TITLE = "Surat pernyataan";

const daysFromNow = (days: number): Date => new Date(Date.now() + days * DAY_MS);

let sequence = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${sequence++}`;

export const openEntrantDatabase = () => {
  const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
  const db = client ? drizzle(client, { schema }) : null;

  const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
    if (!db) throw new Error("No test database");
    try {
      await db.transaction(async (tx) => {
        await body(tx as unknown as Database);
        tx.rollback();
      });
    } catch (error) {
      if (!(error instanceof TransactionRollbackError)) throw error;
    }
  };

  const close = async (): Promise<void> => {
    await client?.end();
  };

  return { inRollback, close };
};

export type SeededUser = { id: string; username: string };

export const seedUser = async (
  tx: Database,
  label: string,
  displayName?: string,
): Promise<SeededUser> => {
  const suffix = uniqueSuffix();
  const username = `enthost_${label}_${suffix}`;
  const [row] = await tx
    .insert(users)
    .values({
      email: `enthost-${label}-${suffix}@example.test`,
      username,
      name: displayName ?? null,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  const id = row!.id;
  if (displayName) await tx.insert(userProfiles).values({ userId: id, displayName });
  return { id, username };
};

const seedMembership = async (
  tx: Database,
  institutionId: string,
  userId: string,
  membershipRole: "institution_owner" | "institution_staff",
): Promise<string> => {
  const [row] = await tx
    .insert(institutionMemberships)
    .values({ institutionId, userId, membershipRole, status: "active" })
    .returning({ id: institutionMemberships.id });
  return row!.id;
};

export type SeededCompetition = { id: string; slug: string; title: string };

export const seedCompetition = async (
  tx: Database,
  institutionId: string,
  title: string,
): Promise<SeededCompetition> => {
  const slug = `enthost-${uniqueSuffix()}`;
  const [row] = await tx
    .insert(competitions)
    .values({
      institutionId,
      slug,
      title,
      status: "published",
      mode: "both",
      minTeamSize: 2,
      maxTeamSize: 4,
      registrationStartAt: daysFromNow(-1),
      registrationEndAt: daysFromNow(30),
      eventStartAt: daysFromNow(60),
      eventEndAt: daysFromNow(61),
      allowCancellation: true,
      cancellationCutoffDays: 1,
    })
    .returning({ id: competitions.id });
  await plantCabangFromCompetition(tx as never, row!.id);
  return { id: row!.id, slug, title };
};

export type EntrantWorld = {
  institutionId: string;
  institutionSlug: string;
  ownerId: string;
  ownerMembershipId: string;
  competition: SeededCompetition;
  // A second lomba of the same institution, in which no host of these tests holds an entry.
  otherCompetition: SeededCompetition;
};

const seedInstitution = async (tx: Database, ownerId: string) => {
  const slug = `enthost-inst-${uniqueSuffix()}`;
  const [row] = await tx
    .insert(institutions)
    .values({
      slug,
      institutionType: "company",
      displayName: "Penyelenggara Uji",
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  const ownerMembershipId = await seedMembership(tx, row!.id, ownerId, "institution_owner");
  return { id: row!.id, slug, ownerMembershipId };
};

export const seedEntrantWorld = async (tx: Database): Promise<EntrantWorld> => {
  const owner = await seedUser(tx, "owner");
  const institution = await seedInstitution(tx, owner.id);
  const competition = await seedCompetition(tx, institution.id, "Lomba Diikuti Panitia");
  const otherCompetition = await seedCompetition(tx, institution.id, "Lomba Lain");
  return {
    institutionId: institution.id,
    institutionSlug: institution.slug,
    ownerId: owner.id,
    ownerMembershipId: institution.ownerMembershipId,
    competition,
    otherCompetition,
  };
};

const startTeam = async (
  tx: Database,
  competitionId: string,
  captain: SeededUser,
): Promise<string> => {
  const name = `Tim ${uniqueSuffix()}`;
  const team = await createTeam(captain.id, competitionId, { name }, tx as never);
  return team.id;
};

const invite = (tx: Database, captain: SeededUser, teamId: string, member: SeededUser) =>
  inviteTeamMember(captain.id, teamId, { invitedIdentifier: member.username }, tx as never);

const joinTeam = async (
  tx: Database,
  captain: SeededUser,
  teamId: string,
  member: SeededUser,
): Promise<void> => {
  const invitation = await invite(tx, captain, teamId, member);
  await acceptTeamInvitationForUser(invitation.id, member.id, tx as never);
};

const submitTeam = async (
  tx: Database,
  competitionId: string,
  captain: SeededUser,
  teamId: string,
): Promise<void> => {
  await submitTeamRegistration(captain.id, competitionId, teamId, tx as never);
};

const registrationStatusesOf = async (tx: Database, competitionId: string, userId: string) => {
  const rows = await tx
    .select({ status: competitionRegistrations.status })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.studentId, userId),
      ),
    );
  return rows.map((row) => row.status);
};

const membershipStatusesOf = async (tx: Database, competitionId: string, userId: string) => {
  const rows = await tx
    .select({ status: teamMemberships.status })
    .from(teamMemberships)
    .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
    .where(and(eq(teamMemberships.userId, userId), eq(teams.competitionId, competitionId)));
  return rows.map((row) => row.status);
};

export type Host = { userId: string; membershipId: string };

const makeStaff = async (tx: Database, world: EntrantWorld, userId: string): Promise<Host> => {
  const membershipId = await seedMembership(tx, world.institutionId, userId, "institution_staff");
  return { userId, membershipId };
};

type BuildHost = (tx: Database, world: EntrantWorld) => Promise<Host>;

export const buildHostWithOwnEntry: BuildHost = async (tx, world) => {
  const actor = await seedUser(tx, "solo", "Panitia Peserta");
  await createIndividualRegistration(actor.id, world.competition.id, tx as never);
  const statuses = await registrationStatusesOf(tx, world.competition.id, actor.id);
  expect(statuses, "seed: the host holds one live registration").toEqual(["confirmed"]);
  return makeStaff(tx, world, actor.id);
};

// The membership is inserted directly because every product path gives an active member of a
// registered team a registration row of their own.
export const buildHostWithTeamPlaceOnly: BuildHost = async (tx, world) => {
  const captain = await seedUser(tx, "cap");
  const mate = await seedUser(tx, "mate");
  const actor = await seedUser(tx, "teamonly", "Panitia Anggota Tim");
  const teamId = await startTeam(tx, world.competition.id, captain);
  await joinTeam(tx, captain, teamId, mate);
  await submitTeam(tx, world.competition.id, captain, teamId);
  await tx
    .insert(teamMemberships)
    .values({ teamId, userId: actor.id, role: "member", status: "active" });
  const statuses = await registrationStatusesOf(tx, world.competition.id, actor.id);
  expect(statuses, "seed: the host has no registration row").toEqual([]);
  return makeStaff(tx, world, actor.id);
};

const buildHostWithCancelledEntry: BuildHost = async (tx, world) => {
  const actor = await seedUser(tx, "left");
  const competitionId = world.competition.id;
  const registration = await createIndividualRegistration(actor.id, competitionId, tx as never);
  await cancelRegistration(actor.id, competitionId, registration.id, "uji", tx as never);
  const statuses = await registrationStatusesOf(tx, competitionId, actor.id);
  expect(statuses, "seed: the host's only row is cancelled").toEqual(["cancelled"]);
  return makeStaff(tx, world, actor.id);
};

const buildHostWhoLeftATeam: BuildHost = async (tx, world) => {
  const captain = await seedUser(tx, "cap");
  const actor = await seedUser(tx, "former");
  const mate = await seedUser(tx, "mate");
  const competitionId = world.competition.id;
  const teamId = await startTeam(tx, competitionId, captain);
  await joinTeam(tx, captain, teamId, actor);
  await joinTeam(tx, captain, teamId, mate);
  await submitTeam(tx, competitionId, captain, teamId);
  await cancelTeamRegistration(captain.id, competitionId, teamId, "uji", tx as never);
  const [membership] = await tx
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.userId, actor.id)));
  await removeTeamMember(captain.id, teamId, membership!.id, tx as never);
  await submitTeam(tx, competitionId, captain, teamId);
  const memberships = await membershipStatusesOf(tx, competitionId, actor.id);
  expect(memberships, "seed: the host is no longer active on the team").toEqual(["removed"]);
  return makeStaff(tx, world, actor.id);
};

const buildInvitedHost: BuildHost = async (tx, world) => {
  const captain = await seedUser(tx, "cap");
  const actor = await seedUser(tx, "invited");
  const teamId = await startTeam(tx, world.competition.id, captain);
  await invite(tx, captain, teamId, actor);
  const memberships = await membershipStatusesOf(tx, world.competition.id, actor.id);
  expect(memberships, "seed: the host is not an active member").not.toContain("active");
  return makeStaff(tx, world, actor.id);
};

const buildHostOnUnregisteredTeam: BuildHost = async (tx, world) => {
  const captain = await seedUser(tx, "cap");
  const actor = await seedUser(tx, "forming");
  const teamId = await startTeam(tx, world.competition.id, captain);
  await joinTeam(tx, captain, teamId, actor);
  const memberships = await membershipStatusesOf(tx, world.competition.id, actor.id);
  expect(memberships, "seed: the host is active on a team").toEqual(["active"]);
  const statuses = await registrationStatusesOf(tx, world.competition.id, actor.id);
  expect(statuses, "seed: the team is not registered").toEqual([]);
  return makeStaff(tx, world, actor.id);
};

// The product refuses a registration by the institution's own owner or staff, so the entry is made
// first and the other institution gains this owner afterwards.
const buildHostOfAnotherInstitution: BuildHost = async (tx, world) => {
  const founder = await seedUser(tx, "founder");
  const institution = await seedInstitution(tx, founder.id);
  const competition = await seedCompetition(tx, institution.id, "Lomba Institusi Lain");
  const actor = await seedUser(tx, "elsewhere");
  await createIndividualRegistration(actor.id, competition.id, tx as never);
  await seedMembership(tx, institution.id, actor.id, "institution_owner");
  const statuses = await registrationStatusesOf(tx, competition.id, actor.id);
  expect(statuses, "seed: the host holds an entry in the other institution").toEqual(["confirmed"]);
  return makeStaff(tx, world, actor.id);
};

export const REFUSED_HOSTS: Array<{ host: string; build: BuildHost }> = [
  { host: "holds a live registration of their own", build: buildHostWithOwnEntry },
  {
    host: "is an active member of a registered team and has no row of their own",
    build: buildHostWithTeamPlaceOnly,
  },
];

export const ALLOWED_HOSTS: Array<{ host: string; build: BuildHost }> = [
  { host: "cancelled their entry", build: buildHostWithCancelledEntry },
  { host: "is a former member of a registered team", build: buildHostWhoLeftATeam },
  { host: "is invited to a team and has not accepted", build: buildInvitedHost },
  { host: "is on a team that is not registered", build: buildHostOnUnregisteredTeam },
  { host: "hosts another institution and competes there", build: buildHostOfAnotherInstitution },
];

export type RivalWork = {
  registrationId: string;
  submittedRequestId: string;
  openRequestId: string;
  fileId: string;
};

const requestForRival = async (
  tx: Database,
  world: EntrantWorld,
  registrationId: string,
  title: string,
): Promise<string> => {
  await createDocumentRequestsForRegistrations(
    world.institutionId,
    world.competition.id,
    world.ownerId,
    [registrationId],
    { title, instructions: null, dueAt: daysFromNow(10) },
    tx,
  );
  const [row] = await tx
    .select({ id: competitionDocumentRequests.id })
    .from(competitionDocumentRequests)
    .where(
      and(
        eq(competitionDocumentRequests.registrationId, registrationId),
        eq(competitionDocumentRequests.title, title),
      ),
    );
  return row!.id;
};

const attachFile = async (tx: Database, requestId: string): Promise<string> => {
  const [file] = await tx
    .insert(competitionDocumentRequestFiles)
    .values({
      requestId,
      r2Key: `registration-documents/uji/${requestId}.pdf`,
      originalFileName: "kartu-rival.pdf",
      fileSizeBytes: 100,
      contentType: "application/pdf",
    })
    .returning({ id: competitionDocumentRequestFiles.id });
  await tx
    .update(competitionDocumentRequests)
    .set({ status: "submitted", submittedAt: new Date() })
    .where(eq(competitionDocumentRequests.id, requestId));
  return file!.id;
};

// A rival's individual entry with everything a host reads about it: a review note, a result draft,
// an uploaded work, an answered document request and an open one.
export const seedRivalWork = async (tx: Database, world: EntrantWorld): Promise<RivalWork> => {
  const rival = await seedUser(tx, "rival", RIVAL_NAME);
  const competitionId = world.competition.id;
  const registration = await createIndividualRegistration(rival.id, competitionId, tx as never);
  const registrationId = registration.id;

  await updateRegistrationReview(
    world.institutionId,
    competitionId,
    registrationId,
    { internalReviewStatus: "shortlisted", internalNotes: RIVAL_INTERNAL_NOTE },
    world.ownerId,
    world.ownerMembershipId,
    tx,
  );
  await upsertResultDraft(
    world.institutionId,
    competitionId,
    registrationId,
    world.ownerId,
    { resultLabel: "Juara 1", resultNotes: "Catatan hasil rival" },
    tx,
  );
  await tx.insert(competitionSubmissions).values({
    registrationId,
    submittedById: rival.id,
    fileKey: `submissions/uji/${registrationId}.pdf`,
    fileName: RIVAL_FILE_NAME,
    fileSizeBytes: 100,
    fileMimeType: "application/pdf",
  });
  const submittedRequestId = await requestForRival(
    tx,
    world,
    registrationId,
    SUBMITTED_REQUEST_TITLE,
  );
  const fileId = await attachFile(tx, submittedRequestId);
  const openRequestId = await requestForRival(tx, world, registrationId, OPEN_REQUEST_TITLE);

  return { registrationId, submittedRequestId, openRequestId, fileId };
};
