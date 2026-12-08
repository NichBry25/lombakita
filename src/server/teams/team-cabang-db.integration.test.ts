// @vitest-environment node
//
// A TEAM IS WRITTEN IN ONE CABANG, THROUGH THE REAL ROUTES, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. A captain creates a
// team and invites through the teams and invitations routes, an invitee joins through the accept
// route and a captain submits through the team registrations route, so the cabang choice, the
// guards and the writes are the code that runs in production. Every test runs inside a transaction
// that is always rolled back, so nothing it seeds survives it.
//
// A test that has to run at a moment other than the run's clock calls the service the route calls,
// with the test transaction as its database and that moment as its clock.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionRegistrations,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  teamInvitations,
  teamMemberships,
  teams,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import type { Database } from "@/server/db/client";

const DATABASE_URL = TEST_DATABASE_URL;
const client = DATABASE_URL ? postgres(DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

// Hoisted because the auth adapter calls `getDb()` while this file's own imports are still being
// evaluated, before any module-scope `let` is assigned.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  testRunStarted: false,
}));

const enqueueSpies = vi.hoisted(() => ({
  enqueueCompetitionEdited: vi.fn(),
  enqueueCompetitionCancelled: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
  enqueueTeamInvitationDispatch: vi.fn(),
  enqueueRegistrationConfirmed: vi.fn(),
  enqueueRegistrationCancelled: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => {
      if (routeState.transaction) return routeState.transaction;
      if (!routeState.testRunStarted) return actual.getDb();
      throw new Error("a route read the database outside a test");
    },
  };
});

vi.mock("@/server/auth/session", async (importOriginal) => {
  const stagedUserId = (): string => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return routeState.actorUserId;
  };
  return {
    ...(await importOriginal<typeof import("@/server/auth/session")>()),
    requireAuthenticatedSession: async () =>
      ({ user: { id: stagedUserId(), role: "recruiter" } }) as unknown as AuthenticatedSession,
    requireSessionRole: async () =>
      ({ user: { id: stagedUserId(), role: "candidate" } }) as unknown as AuthenticatedSession,
  };
});

import { PUT as putCategoriesRoute } from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { POST as registerRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/route";
import { POST as createTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/route";
import { POST as submitTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/[teamId]/registrations/route";
import { POST as acceptRoute } from "@/app/api/v1/me/invitations/team/[invitationId]/accept/route";
import { POST as inviteRoute } from "@/app/api/v1/teams/[teamId]/invitations/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { createTeam } from "@/server/teams/team-service";
import {
  cancelTeamRegistration,
  submitTeamRegistration,
} from "@/server/teams/team-registration-service";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;

// ── Dates ────────────────────────────────────────────────────────────────────────────────────
// Every date is counted from one WIB day 90 days ahead, so the suite never runs past its own dates.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_DATE = new Date(Date.now() + 90 * DAY_MS + WIB_OFFSET_MS).toISOString().slice(0, 10);

const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${dateAfter(days)}T${time}:00+07:00`);

const T5 = wibInstantOf(5, "10:00");
const T13 = wibInstantOf(13, "10:00");

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────

type Host = {
  ownerId: string;
  institutionId: string;
  institutionSlug: string;
};

const seedHostUser = async (tx: Database, label: string): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `teamcabang_${label}_${id}@example.test`,
      username: `teamcabang_${label}_${id}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  return user!.id;
};

// A verified institution with published payment instructions and a fee rule in force.
const seedHost = async (tx: Database): Promise<Host> => {
  const id = uniqueSuffix();
  const ownerId = await seedHostUser(tx, "owner");
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `teamcabang-inst-${id}`,
      institutionType: "company",
      displayName: `Tim Cabang ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id, slug: institutions.slug });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: ownerId,
    membershipRole: "institution_owner",
    status: "active",
  });
  await tx.insert(institutionPaymentInstructions).values({
    institutionId: institution!.id,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
  await tx.insert(financeFeeRules).values({
    institutionId: institution!.id,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date(Date.now() - 30 * DAY_MS),
  });
  return { ownerId, institutionId: institution!.id, institutionSlug: institution!.slug };
};

type Candidate = { id: string; email: string };

// A candidate no workspace holds.
const seedCandidate = async (tx: Database, label: string): Promise<Candidate> => {
  const id = uniqueSuffix();
  const email = `teamcabang_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `teamcabang_${label}_${id}`.toLowerCase(),
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return { id: user!.id, email };
};

// ── Routes ───────────────────────────────────────────────────────────────────────────────────

type Answer = { status: number; body: Record<string, unknown> };

const answerOf = async (response: Response): Promise<Answer> => ({
  status: response.status,
  body: (await response.json()) as Record<string, unknown>,
});

type ErrorBody = { code?: string; message?: string; details?: Record<string, unknown> };

const errorOf = (answer: Answer): ErrorBody => (answer.body.error as ErrorBody | undefined) ?? {};

const stageActor = (tx: Database, actorUserId: string): void => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
};

type CabangRequest = Record<string, unknown>;
type StoredCabang = CabangRequest & { id: string; title: string };

const putCategories = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  categories: CabangRequest[],
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await putCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`, {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
      body: JSON.stringify({ categories }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const publishAs = async (tx: Database, host: Host, competitionId: string): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const response = await publishRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
      },
    ),
    { params: Promise.resolve({ institutionSlug: host.institutionSlug, competitionId }) },
  );
  return answerOf(response);
};

const registerViaRoute = async (
  tx: Database,
  candidateId: string,
  competitionId: string,
  body: unknown,
): Promise<Answer> => {
  stageActor(tx, candidateId);
  const response = await registerRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/registrations`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Expected-User-Id": candidateId },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const createTeamViaRoute = async (
  tx: Database,
  captainId: string,
  competitionId: string,
  body: Record<string, unknown>,
): Promise<Answer> => {
  stageActor(tx, captainId);
  const response = await createTeamRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/teams`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Expected-User-Id": captainId },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const inviteViaRoute = async (
  tx: Database,
  captainId: string,
  teamId: string,
  invitee: Candidate,
): Promise<Answer> => {
  stageActor(tx, captainId);
  const response = await inviteRoute(
    new Request(`https://lombakita.test/api/v1/teams/${teamId}/invitations`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Expected-User-Id": captainId },
      body: JSON.stringify({ invitedIdentifier: invitee.email }),
    }),
    { params: Promise.resolve({ teamId }) },
  );
  return answerOf(response);
};

const acceptViaRoute = async (
  tx: Database,
  userId: string,
  invitationId: string,
): Promise<Answer> => {
  stageActor(tx, userId);
  const response = await acceptRoute(
    new Request(`https://lombakita.test/api/v1/me/invitations/team/${invitationId}/accept`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Expected-User-Id": userId },
    }),
    { params: Promise.resolve({ invitationId }) },
  );
  return answerOf(response);
};

const submitViaRoute = async (
  tx: Database,
  captainId: string,
  competitionId: string,
  teamId: string,
): Promise<Answer> => {
  stageActor(tx, captainId);
  const response = await submitTeamRoute(
    new Request(
      `https://lombakita.test/api/v1/competitions/${competitionId}/teams/${teamId}/registrations`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": captainId },
      },
    ),
    { params: Promise.resolve({ competitionId, teamId }) },
  );
  return answerOf(response);
};

// ── Competitions ─────────────────────────────────────────────────────────────────────────────

// A cabang request that passes every rule of a draft and of the publish checklist. Every cabang is
// free, with a submission deadline on day 24 and a result announcement on day 27.
const newCabang = (title: string, overrides: CabangRequest = {}): CabangRequest => ({
  title,
  registrationEnd: { date: dateAfter(15), time: null },
  submissionDeadline: { date: dateAfter(24), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["essay"],
  description: null,
  minimumParticipantEntries: null,
  resultAnnouncement: { date: dateAfter(27), time: null },
  ...overrides,
});

// A team competition draft that passes the competition's own part of the publish checklist,
// created through the production path.
const createDraft = async (tx: Database, host: Host): Promise<string> => {
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.institutionSlug,
      title: "Olimpiade Sains Nasional",
      description: "Deskripsi kompetisi untuk pengujian.",
      slug: null,
      topics: ["essay"],
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 3,
      registrationStartAt: new Date(Date.now() - DAY_MS),
      registrationEndAt: wibInstantOf(15, "10:00"),
      eventStartAt: wibInstantOf(20, "10:00"),
      eventEndAt: wibInstantOf(25, "10:00"),
      resultAnnouncementAt: wibInstantOf(27, "10:00"),
      allowCancellation: true,
      cancellationCutoffDays: 1,
    },
    tx,
  );
  await updateCompetitionDraft(host.ownerId, draft.id, { location: "online" }, tx);
  await setCompetitionEligibilityForEditor(host.ownerId, draft.id, { audience: ["umum"] }, tx);
  await replaceCompetitionContactsForEditor(
    host.ownerId,
    draft.id,
    { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
    tx,
  );
  return draft.id;
};

const firstCabangIdOf = async (tx: Database, competitionId: string): Promise<string> => {
  const [first] = await tx
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId));
  return first!.id;
};

const saveCabang = async (
  tx: Database,
  host: Host,
  competitionId: string,
  categories: CabangRequest[],
): Promise<StoredCabang[]> => {
  const answer = await putCategories(tx, host.ownerId, competitionId, categories);
  expect(answer.status).toBe(200);
  return answer.body.categories as StoredCabang[];
};

type FourCabang = {
  host: Host;
  competitionId: string;
  biologi: string;
  matematika: string;
  kimia: string;
  fisika: string;
};

// The four-cabang competition, published.
const publishedFourCabang = async (tx: Database, host: Host): Promise<FourCabang> => {
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const saved = await saveCabang(tx, host, competitionId, [
    {
      id: firstId,
      ...newCabang("Biologi", { registrationEnd: { date: dateAfter(10), time: null } }),
    },
    newCabang("Matematika", { mode: "both", minTeamSize: null, maxTeamSize: 3 }),
    newCabang("Kimia", {
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 3,
      registrationEnd: { date: dateAfter(12), time: null },
    }),
    newCabang("Fisika", { mode: "team", minTeamSize: 3, maxTeamSize: 4 }),
  ]);
  const idOf = (title: string): string => saved.find((cabang) => cabang.title === title)!.id;
  const published = await publishAs(tx, host, competitionId);
  expect(published.status).toBe(200);
  return {
    host,
    competitionId,
    biologi: idOf("Biologi"),
    matematika: idOf("Matematika"),
    kimia: idOf("Kimia"),
    fisika: idOf("Fisika"),
  };
};

// A competition with one cabang, published.
const publishedOneCabang = async (
  tx: Database,
  host: Host,
): Promise<{ competitionId: string; cabangId: string }> => {
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  await saveCabang(tx, host, competitionId, [
    {
      id: firstId,
      ...newCabang("Biologi", { registrationEnd: { date: dateAfter(10), time: null } }),
    },
  ]);
  const published = await publishAs(tx, host, competitionId);
  expect(published.status).toBe(200);
  return { competitionId, cabangId: firstId };
};

// ── Teams ────────────────────────────────────────────────────────────────────────────────────

const createTeamOk = async (
  tx: Database,
  captain: Candidate,
  competitionId: string,
  categoryId: string,
  name: string,
): Promise<string> => {
  const answer = await createTeamViaRoute(tx, captain.id, competitionId, { name, categoryId });
  expect(answer.status).toBe(201);
  return (answer.body.team as { id: string }).id;
};

// An invite made through the invitations route, returning its id.
const inviteOk = async (
  tx: Database,
  captain: Candidate,
  teamId: string,
  invitee: Candidate,
): Promise<string> => {
  const answer = await inviteViaRoute(tx, captain.id, teamId, invitee);
  expect(answer.status).toBe(201);
  return (answer.body.invitation as { id: string }).id;
};

// A member who joins a forming team: invited by the captain and accepted by the invitee.
const joinOk = async (
  tx: Database,
  captain: Candidate,
  teamId: string,
  member: Candidate,
): Promise<void> => {
  const invitationId = await inviteOk(tx, captain, teamId, member);
  const accepted = await acceptViaRoute(tx, member.id, invitationId);
  expect(accepted.status).toBe(200);
};

// ── Row readers ──────────────────────────────────────────────────────────────────────────────

const teamRowsOf = (tx: Database, captainId: string) =>
  tx
    .select({
      id: teams.id,
      competitionId: teams.competitionId,
      categoryId: teams.categoryId,
      name: teams.name,
      status: teams.status,
    })
    .from(teams)
    .where(eq(teams.captainId, captainId))
    .orderBy(asc(teams.createdAt), asc(teams.id));

const activeTeamIdsOf = async (tx: Database, userId: string): Promise<string[]> => {
  const rows = await tx
    .select({ teamId: teamMemberships.teamId })
    .from(teamMemberships)
    .where(and(eq(teamMemberships.userId, userId), eq(teamMemberships.status, "active")));
  return rows.map((row) => row.teamId).sort();
};

const registrationRowsOf = (tx: Database, userIds: string[]) =>
  tx
    .select({
      id: competitionRegistrations.id,
      studentId: competitionRegistrations.studentId,
      categoryId: competitionRegistrations.categoryId,
      status: competitionRegistrations.status,
      registrationType: competitionRegistrations.registrationType,
      teamId: competitionRegistrations.teamId,
    })
    .from(competitionRegistrations)
    .where(inArray(competitionRegistrations.studentId, userIds))
    .orderBy(asc(competitionRegistrations.registeredAt), asc(competitionRegistrations.id));

const teamStatusOf = async (tx: Database, teamId: string): Promise<string> => {
  const [row] = await tx.select({ status: teams.status }).from(teams).where(eq(teams.id, teamId));
  return row!.status;
};

const invitationExpiryOf = async (tx: Database, invitationId: string): Promise<number> => {
  const [row] = await tx
    .select({ expiresAt: teamInvitations.expiresAt })
    .from(teamInvitations)
    .where(eq(teamInvitations.id, invitationId));
  return row!.expiresAt.getTime();
};

type Refusal = {
  status: number;
  code: string | undefined;
  message: string | undefined;
  details?: Record<string, unknown>;
};

const refusalOf = (answer: Answer, withDetails = false): Refusal => ({
  status: answer.status,
  code: errorOf(answer).code,
  message: errorOf(answer).message,
  ...(withDetails ? { details: errorOf(answer).details } : {}),
});

// ── The tests ────────────────────────────────────────────────────────────────────────────────

const NOT_FOUND_MESSAGE = "Cabang tidak ditemukan di lomba ini.";
const ALREADY_ON_A_TEAM_MESSAGE = "You are already on a team for this competition";

describe.skipIf(skipWithoutDatabase)("a team is written in one cabang", () => {
  it("TC1 creates a team in the cabang the request names", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const captain = await seedCandidate(tx, "captain");

      const answer = await createTeamViaRoute(tx, captain.id, fixture.competitionId, {
        name: "Tim Garuda",
        categoryId: fixture.fisika,
      });

      expect(answer.status).toBe(201);
      expect((answer.body.team as { categoryId: string }).categoryId).toBe(fixture.fisika);
      const rows = await teamRowsOf(tx, captain.id);
      expect(rows.map((row) => row.categoryId)).toEqual([fixture.fisika]);
    });
  });

  it("TC2 takes the same team name in two cabang and refuses it twice in one", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const firstCaptain = await seedCandidate(tx, "first");
      const secondCaptain = await seedCandidate(tx, "second");
      const thirdCaptain = await seedCandidate(tx, "third");

      const inFisika = await createTeamViaRoute(tx, firstCaptain.id, fixture.competitionId, {
        name: "Tim Garuda",
        categoryId: fixture.fisika,
      });
      const inKimia = await createTeamViaRoute(tx, secondCaptain.id, fixture.competitionId, {
        name: "Tim Garuda",
        categoryId: fixture.kimia,
      });
      const again = await createTeamViaRoute(tx, thirdCaptain.id, fixture.competitionId, {
        name: "Tim Garuda",
        categoryId: fixture.fisika,
      });

      expect([inFisika.status, inKimia.status]).toEqual([201, 201]);
      expect(refusalOf(again)).toEqual({
        status: 409,
        code: "team_name_taken",
        message: "A team with this name already exists for this competition",
      });
      const inFisikaRows = await tx
        .select({ id: teams.id })
        .from(teams)
        .where(and(eq(teams.categoryId, fixture.fisika), eq(teams.name, "Tim Garuda")));
      expect(inFisikaRows).toHaveLength(1);
    });
  });

  it("TC3 lets a candidate lead one team per cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const captain = await seedCandidate(tx, "captain");
      await createTeamOk(tx, captain, fixture.competitionId, fixture.fisika, "Tim Garuda");

      const inKimia = await createTeamViaRoute(tx, captain.id, fixture.competitionId, {
        name: "Tim Elang",
        categoryId: fixture.kimia,
      });
      const secondInFisika = await createTeamViaRoute(tx, captain.id, fixture.competitionId, {
        name: "Tim Rajawali",
        categoryId: fixture.fisika,
      });

      expect(inKimia.status).toBe(201);
      expect(refusalOf(secondInFisika)).toEqual({
        status: 409,
        code: "team_candidate_already_member",
        message: ALREADY_ON_A_TEAM_MESSAGE,
      });
      expect(await teamRowsOf(tx, captain.id)).toHaveLength(2);
    });
  });

  it("TC4 refuses a team in a cabang that takes no teams", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const captain = await seedCandidate(tx, "captain");

      const answer = await createTeamViaRoute(tx, captain.id, fixture.competitionId, {
        name: "Tim Garuda",
        categoryId: fixture.biologi,
      });

      expect(refusalOf(answer)).toEqual({
        status: 422,
        code: "team_competition_mode_not_allowed",
        message: "This competition does not accept team registration",
      });
      expect(await teamRowsOf(tx, captain.id)).toHaveLength(0);
    });
  });

  it("TC5 reads the close of the cabang for a new team", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const captain = await seedCandidate(tx, "captain");

      await expect(
        createTeam(
          captain.id,
          fixture.competitionId,
          { name: "Tim Garuda", categoryId: fixture.kimia },
          tx,
          T13,
        ),
      ).rejects.toMatchObject({
        code: "team_competition_registration_closed",
        status: 422,
        message: "Registration window for this competition has closed",
      });
      expect(await teamRowsOf(tx, captain.id)).toHaveLength(0);

      const created = await createTeam(
        captain.id,
        fixture.competitionId,
        { name: "Tim Garuda", categoryId: fixture.fisika },
        tx,
        T13,
      );
      expect(created.categoryId).toBe(fixture.fisika);
    });
  });

  it("TC6 a join checks membership in the invite's cabang only", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const kimiaCaptain = await seedCandidate(tx, "kimia");
      const fisikaCaptain = await seedCandidate(tx, "fisika");
      const secondFisikaCaptain = await seedCandidate(tx, "fisikaTwo");
      const member = await seedCandidate(tx, "member");
      const kimiaTeam = await createTeamOk(
        tx,
        kimiaCaptain,
        fixture.competitionId,
        fixture.kimia,
        "Tim Kimia",
      );
      await joinOk(tx, kimiaCaptain, kimiaTeam, member);
      const fisikaTeam = await createTeamOk(
        tx,
        fisikaCaptain,
        fixture.competitionId,
        fixture.fisika,
        "Tim Fisika",
      );

      const firstInvitation = await inviteOk(tx, fisikaCaptain, fisikaTeam, member);
      const firstJoin = await acceptViaRoute(tx, member.id, firstInvitation);

      expect(firstJoin.status).toBe(200);
      expect(firstJoin.body.teamId).toBe(fisikaTeam);
      expect(await activeTeamIdsOf(tx, member.id)).toEqual([kimiaTeam, fisikaTeam].sort());

      const secondFisikaTeam = await createTeamOk(
        tx,
        secondFisikaCaptain,
        fixture.competitionId,
        fixture.fisika,
        "Tim Fisika Dua",
      );
      const secondInvitation = await inviteOk(tx, secondFisikaCaptain, secondFisikaTeam, member);
      const secondJoin = await acceptViaRoute(tx, member.id, secondInvitation);

      expect(refusalOf(secondJoin)).toEqual({
        status: 409,
        code: "team_candidate_already_member",
        message: ALREADY_ON_A_TEAM_MESSAGE,
      });
      expect(await activeTeamIdsOf(tx, member.id)).not.toContain(secondFisikaTeam);
    });
  });

  it("TC7 a forming team's invite expires at its cabang close", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const kimiaCaptain = await seedCandidate(tx, "kimia");
      const fisikaCaptain = await seedCandidate(tx, "fisika");
      const invitedToKimia = await seedCandidate(tx, "toKimia");
      const invitedToFisika = await seedCandidate(tx, "toFisika");
      const kimiaTeam = await createTeamOk(
        tx,
        kimiaCaptain,
        fixture.competitionId,
        fixture.kimia,
        "Tim Kimia",
      );
      const fisikaTeam = await createTeamOk(
        tx,
        fisikaCaptain,
        fixture.competitionId,
        fixture.fisika,
        "Tim Fisika",
      );

      const kimiaInvitation = await inviteOk(tx, kimiaCaptain, kimiaTeam, invitedToKimia);
      const fisikaInvitation = await inviteOk(tx, fisikaCaptain, fisikaTeam, invitedToFisika);

      expect(await invitationExpiryOf(tx, kimiaInvitation)).toBe(
        wibInstantOf(12, "23:59").getTime(),
      );
      expect(await invitationExpiryOf(tx, fisikaInvitation)).toBe(
        wibInstantOf(15, "23:59").getTime(),
      );
    });
  });

  it("TC8 registers a team's members in the team's cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const captain = await seedCandidate(tx, "captain");
      const second = await seedCandidate(tx, "second");
      const third = await seedCandidate(tx, "third");
      const teamId = await createTeamOk(
        tx,
        captain,
        fixture.competitionId,
        fixture.fisika,
        "Tim Garuda",
      );
      await joinOk(tx, captain, teamId, second);
      await joinOk(tx, captain, teamId, third);

      const answer = await submitViaRoute(tx, captain.id, fixture.competitionId, teamId);

      expect(answer.status).toBe(201);
      const rows = await registrationRowsOf(tx, [captain.id, second.id, third.id]);
      expect(rows).toHaveLength(3);
      expect(rows.map((row) => [row.categoryId, row.registrationType, row.teamId])).toEqual([
        [fixture.fisika, "team", teamId],
        [fixture.fisika, "team", teamId],
        [fixture.fisika, "team", teamId],
      ]);
    });
  });

  it("TC9 a member registered in another cabang may join a team's registration", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const member = await seedCandidate(tx, "member");
      const matematikaCaptain = await seedCandidate(tx, "matematika");
      const fisikaCaptain = await seedCandidate(tx, "fisika");
      const thirdMember = await seedCandidate(tx, "third");
      const individual = await registerViaRoute(tx, member.id, fixture.competitionId, {
        categoryId: fixture.matematika,
      });
      expect(individual.status).toBe(201);

      const matematikaTeam = await createTeamOk(
        tx,
        matematikaCaptain,
        fixture.competitionId,
        fixture.matematika,
        "Tim Matematika",
      );
      await joinOk(tx, matematikaCaptain, matematikaTeam, member);
      const sameCabang = await submitViaRoute(
        tx,
        matematikaCaptain.id,
        fixture.competitionId,
        matematikaTeam,
      );

      expect(refusalOf(sameCabang, true)).toEqual({
        status: 409,
        code: "team_member_already_registered",
        message: "One or more team members are already registered for this competition",
        details: { conflictingMembers: [member.id] },
      });
      expect(await registrationRowsOf(tx, [member.id, matematikaCaptain.id])).toHaveLength(1);

      const fisikaTeam = await createTeamOk(
        tx,
        fisikaCaptain,
        fixture.competitionId,
        fixture.fisika,
        "Tim Fisika",
      );
      await joinOk(tx, fisikaCaptain, fisikaTeam, member);
      await joinOk(tx, fisikaCaptain, fisikaTeam, thirdMember);
      const otherCabang = await submitViaRoute(
        tx,
        fisikaCaptain.id,
        fixture.competitionId,
        fisikaTeam,
      );

      expect(otherCabang.status).toBe(201);
      const memberRows = await registrationRowsOf(tx, [member.id]);
      expect(memberRows.map((row) => [row.categoryId, row.registrationType])).toEqual([
        [fixture.matematika, "individual"],
        [fixture.fisika, "team"],
      ]);
    });
  });

  it("TC10 a member who joins a registered free team lands in the team's cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const captain = await seedCandidate(tx, "captain");
      const joined = await seedCandidate(tx, "joined");
      const invited = await seedCandidate(tx, "invited");
      const inBiologi = await registerViaRoute(tx, invited.id, fixture.competitionId, {
        categoryId: fixture.biologi,
      });
      expect(inBiologi.status).toBe(201);
      const teamId = await createTeamOk(
        tx,
        captain,
        fixture.competitionId,
        fixture.fisika,
        "Tim Garuda",
      );
      await joinOk(tx, captain, teamId, joined);
      const invitationId = await inviteOk(tx, captain, teamId, invited);
      const submitted = await submitViaRoute(tx, captain.id, fixture.competitionId, teamId);
      expect(submitted.status).toBe(201);

      const accepted = await acceptViaRoute(tx, invited.id, invitationId);

      expect(accepted.status).toBe(200);
      const rows = await registrationRowsOf(tx, [invited.id]);
      expect(rows.map((row) => [row.categoryId, row.registrationType, row.status])).toEqual([
        [fixture.biologi, "individual", "confirmed"],
        [fixture.fisika, "team", "confirmed"],
      ]);
    });
  });

  it("TC11 reads the size and the close of the team's cabang at submit", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const fisikaCaptain = await seedCandidate(tx, "fisika");
      const kimiaCaptain = await seedCandidate(tx, "kimia");
      const kimiaMember = await seedCandidate(tx, "member");
      const fisikaTeam = await createTeamOk(
        tx,
        fisikaCaptain,
        fixture.competitionId,
        fixture.fisika,
        "Tim Fisika",
      );

      const tooSmall = await submitViaRoute(
        tx,
        fisikaCaptain.id,
        fixture.competitionId,
        fisikaTeam,
      );

      expect(refusalOf(tooSmall)).toEqual({
        status: 422,
        code: "team_size_insufficient",
        message: "Team has 1 member(s) and open invitation(s); minimum is 3",
      });

      const kimiaTeam = await createTeamOk(
        tx,
        kimiaCaptain,
        fixture.competitionId,
        fixture.kimia,
        "Tim Kimia",
      );
      await joinOk(tx, kimiaCaptain, kimiaTeam, kimiaMember);
      await expect(
        submitTeamRegistration(kimiaCaptain.id, fixture.competitionId, kimiaTeam, tx, T13),
      ).rejects.toMatchObject({
        code: "registration_window_closed",
        status: 422,
        message: "Registration window has closed",
      });

      expect(
        await registrationRowsOf(tx, [fisikaCaptain.id, kimiaCaptain.id, kimiaMember.id]),
      ).toHaveLength(0);
    });
  });

  it("TC12 the captain's cancel closes at the team's cabang close", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const kimiaCaptain = await seedCandidate(tx, "kimia");
      const kimiaMember = await seedCandidate(tx, "kimiaMember");
      const fisikaCaptain = await seedCandidate(tx, "fisika");
      const fisikaMembers = [
        await seedCandidate(tx, "fisikaOne"),
        await seedCandidate(tx, "fisikaTwo"),
      ];
      const kimiaTeam = await createTeamOk(
        tx,
        kimiaCaptain,
        fixture.competitionId,
        fixture.kimia,
        "Tim Kimia",
      );
      await joinOk(tx, kimiaCaptain, kimiaTeam, kimiaMember);
      const fisikaTeam = await createTeamOk(
        tx,
        fisikaCaptain,
        fixture.competitionId,
        fixture.fisika,
        "Tim Fisika",
      );
      for (const member of fisikaMembers) await joinOk(tx, fisikaCaptain, fisikaTeam, member);
      await submitTeamRegistration(kimiaCaptain.id, fixture.competitionId, kimiaTeam, tx, T5);
      await submitTeamRegistration(fisikaCaptain.id, fixture.competitionId, fisikaTeam, tx, T5);

      await expect(
        cancelTeamRegistration(
          kimiaCaptain.id,
          fixture.competitionId,
          kimiaTeam,
          "Berhalangan hadir",
          tx,
          T13,
        ),
      ).rejects.toMatchObject({
        code: "cancellation_window_closed",
        status: 422,
        message: "The cancellation window closed when registration closed",
      });
      expect(await teamStatusOf(tx, kimiaTeam)).toBe("submitted");
      const kimiaRows = await registrationRowsOf(tx, [kimiaCaptain.id, kimiaMember.id]);
      expect(kimiaRows.map((row) => row.status)).toEqual(["confirmed", "confirmed"]);

      const cancelled = await cancelTeamRegistration(
        fisikaCaptain.id,
        fixture.competitionId,
        fisikaTeam,
        "Berhalangan hadir",
        tx,
        T13,
      );
      expect(cancelled.status).toBe("forming");
      const fisikaRows = await registrationRowsOf(tx, [
        fisikaCaptain.id,
        ...fisikaMembers.map((member) => member.id),
      ]);
      expect(fisikaRows.map((row) => row.status)).toEqual(["cancelled", "cancelled", "cancelled"]);
    });
  });

  it("TC13 refuses a cabang of another competition for a team", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const other = await publishedOneCabang(tx, await seedHost(tx));
      const captain = await seedCandidate(tx, "captain");

      const answer = await createTeamViaRoute(tx, captain.id, fixture.competitionId, {
        name: "Tim Garuda",
        categoryId: other.cabangId,
      });

      expect(refusalOf(answer, true)).toEqual({
        status: 404,
        code: "team_category_not_found",
        message: NOT_FOUND_MESSAGE,
        details: {},
      });
      expect(await teamRowsOf(tx, captain.id)).toHaveLength(0);
    });
  });

  it("TC14 refuses a team on a hosted competition that holds no cabang", async () => {
    await inRollback(async (tx) => {
      const single = await publishedOneCabang(tx, await seedHost(tx));
      await tx.delete(competitionCategories).where(eq(competitionCategories.id, single.cabangId));
      const captain = await seedCandidate(tx, "captain");

      const answer = await createTeamViaRoute(tx, captain.id, single.competitionId, {
        name: "Tim Garuda",
      });

      expect(refusalOf(answer, true)).toEqual({
        status: 404,
        code: "team_category_not_found",
        message: NOT_FOUND_MESSAGE,
        details: {},
      });
      expect(await teamRowsOf(tx, captain.id)).toHaveLength(0);
    });
  });
});
