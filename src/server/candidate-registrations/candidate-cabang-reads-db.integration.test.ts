// @vitest-environment node
//
// A CANDIDATE READS THEIR OWN REGISTRATION AND TEAM BY CABANG, THROUGH THE REAL ROUTES, AGAINST A
// REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. A candidate registers
// through the registrations route, a captain creates a team and invites through the teams and
// invitations routes, an invitee joins through the accept route and a captain submits through the
// team registrations route, so the rows each read finds are the ones production writes. Every test
// runs inside a transaction that is always rolled back, so nothing it seeds survives it.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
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
import { GET as getMyRegistrationRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/me/route";
import {
  GET as getMyTeamRoute,
  POST as createTeamRoute,
} from "@/app/api/v1/competitions/[competitionId]/teams/route";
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
import {
  listCandidateRegistrationsPage,
} from "@/server/candidate-registrations/candidate-registration-service";
import { getStudentRegistration } from "@/server/registrations/registration-service";
import { getSubmissionViewForRegistration } from "@/server/submissions/submission-service";
import { getTeamForCompetitionAndCandidate } from "@/server/teams/team-service";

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
      email: `candreads_${label}_${id}@example.test`,
      username: `candreads_${label}_${id}`,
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
      slug: `candreads-inst-${id}`,
      institutionType: "company",
      displayName: `Baca Cabang ${id}`,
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
  const email = `candreads_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `candreads_${label}_${id}`.toLowerCase(),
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

// The two candidate reads, called as a candidate calls them, with ?categoryId= when a test names one.
const queryOf = (categoryId: string | null): string =>
  categoryId === null ? "" : `?categoryId=${categoryId}`;

const getMyRegistrationViaRoute = async (
  tx: Database,
  candidateId: string,
  competitionId: string,
  categoryId: string | null,
): Promise<Answer> => {
  stageActor(tx, candidateId);
  const response = await getMyRegistrationRoute(
    new Request(
      `https://lombakita.test/api/v1/competitions/${competitionId}/registrations/me${queryOf(categoryId)}`,
    ),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const getMyTeamViaRoute = async (
  tx: Database,
  candidateId: string,
  competitionId: string,
  categoryId: string | null,
): Promise<Answer> => {
  stageActor(tx, candidateId);
  const response = await getMyTeamRoute(
    new Request(
      `https://lombakita.test/api/v1/competitions/${competitionId}/teams${queryOf(categoryId)}`,
    ),
    { params: Promise.resolve({ competitionId }) },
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

// An individual registration made through the registrations route, returning its id.
const registerOk = async (
  tx: Database,
  candidate: Candidate,
  competitionId: string,
  body: unknown,
): Promise<string> => {
  const answer = await registerViaRoute(tx, candidate.id, competitionId, body);
  expect(answer.status).toBe(201);
  return (answer.body.registration as { id: string }).id;
};

type Refusal = {
  status: number;
  code: string | undefined;
  message: string | undefined;
};

const refusalOf = (answer: Answer): Refusal => ({
  status: answer.status,
  code: errorOf(answer).code,
  message: errorOf(answer).message,
});

// ── The tests ────────────────────────────────────────────────────────────────────────────────

const CHOICE_MESSAGE = "Pilih cabang lomba yang ingin diikuti.";
const NOT_FOUND_MESSAGE = "Cabang tidak ditemukan di lomba ini.";

describe.skipIf(skipWithoutDatabase)(
  "a candidate reads their own registration and team by cabang",
  () => {
    it("CR1 reads a candidate's registration in the cabang asked", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const candidate = await seedCandidate(tx, "reader");
        await registerOk(tx, candidate, fixture.competitionId, { categoryId: fixture.biologi });

        const inBiologi = await getStudentRegistration(
          candidate.id,
          fixture.competitionId,
          tx,
          fixture.biologi,
        );
        const inMatematika = await getStudentRegistration(
          candidate.id,
          fixture.competitionId,
          tx,
          fixture.matematika,
        );
        const inAnyCabang = await getStudentRegistration(candidate.id, fixture.competitionId, tx);

        expect(inBiologi).toMatchObject({ status: "confirmed", categoryId: fixture.biologi });
        expect(inMatematika).toBeNull();
        expect(inAnyCabang?.id).toBe(inBiologi?.id);
      });
    });

    it("CR2 reads a candidate's team in the cabang asked", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const captain = await seedCandidate(tx, "captain");
        const teamId = await createTeamOk(
          tx,
          captain,
          fixture.competitionId,
          fixture.kimia,
          "Tim Kimia",
        );

        const inKimia = await getTeamForCompetitionAndCandidate(
          captain.id,
          fixture.competitionId,
          tx,
          fixture.kimia,
        );
        const inFisika = await getTeamForCompetitionAndCandidate(
          captain.id,
          fixture.competitionId,
          tx,
          fixture.fisika,
        );

        expect(inKimia?.team.id).toBe(teamId);
        expect(inFisika).toBeNull();
      });
    });

    it("CR3 lists each registration with its cabang close and title", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const candidate = await seedCandidate(tx, "lister");
        await registerOk(tx, candidate, fixture.competitionId, { categoryId: fixture.biologi });
        await registerOk(tx, candidate, fixture.competitionId, { categoryId: fixture.matematika });

        const individualRows = (
          await listCandidateRegistrationsPage(candidate.id, 1, tx)
        ).registrations.filter((row) => row.competitionId === fixture.competitionId);

        expect(individualRows).toHaveLength(2);
        const biologiRow = individualRows.find((row) => row.cabangTitle === "Biologi");
        const matematikaRow = individualRows.find((row) => row.cabangTitle === "Matematika");
        expect(biologiRow?.registrationEndAt).toEqual(wibInstantOf(10, "23:59"));
        expect(biologiRow?.categoryId).toBe(fixture.biologi);
        expect(matematikaRow?.registrationEndAt).toEqual(wibInstantOf(15, "23:59"));

        const captain = await seedCandidate(tx, "captain");
        const member = await seedCandidate(tx, "member");
        const teamId = await createTeamOk(
          tx,
          captain,
          fixture.competitionId,
          fixture.kimia,
          "Tim Kimia",
        );
        await joinOk(tx, captain, teamId, member);
        const submitted = await submitViaRoute(tx, captain.id, fixture.competitionId, teamId);
        expect(submitted.status).toBe(201);

        const teamRows = (await listCandidateRegistrationsPage(captain.id, 1, tx)).registrations.filter(
          (row) => row.competitionId === fixture.competitionId,
        );

        expect(teamRows).toHaveLength(1);
        expect(teamRows[0]?.registrationType).toBe("team");
        expect(teamRows[0]?.isCaptain).toBe(true);
        expect(teamRows[0]?.registrationEndAt).toEqual(wibInstantOf(12, "23:59"));
        expect(teamRows[0]?.cabangTitle).toBe("Kimia");

        const other = await publishedOneCabang(tx, await seedHost(tx));
        const solo = await seedCandidate(tx, "solo");
        await registerOk(tx, solo, other.competitionId, {});

        const soloRows = (await listCandidateRegistrationsPage(solo.id, 1, tx)).registrations;

        expect(soloRows).toHaveLength(1);
        expect(soloRows[0]?.cabangTitle).toBeNull();
        expect(soloRows[0]?.categoryId).toBe(other.cabangId);
      });
    });

    it("CR4 names the cabang on the registration detail page", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const candidate = await seedCandidate(tx, "viewer");
        const registrationId = await registerOk(tx, candidate, fixture.competitionId, {
          categoryId: fixture.biologi,
        });
        const other = await publishedOneCabang(tx, await seedHost(tx));
        const solo = await seedCandidate(tx, "solo");
        const soloRegistrationId = await registerOk(tx, solo, other.competitionId, {});

        const view = await getSubmissionViewForRegistration(registrationId, candidate.id, tx);
        const soloView = await getSubmissionViewForRegistration(soloRegistrationId, solo.id, tx);

        expect(view?.cabangTitle).toBe("Biologi");
        expect(soloView?.cabangTitle).toBeNull();
      });
    });

    it("CR5 answers the candidate's own registration and team through the routes by their cabang", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const other = await publishedOneCabang(tx, await seedHost(tx));
        const candidate = await seedCandidate(tx, "reader");
        const registrationId = await registerOk(tx, candidate, fixture.competitionId, {
          categoryId: fixture.biologi,
        });
        const captain = await seedCandidate(tx, "captain");
        const teamId = await createTeamOk(
          tx,
          captain,
          fixture.competitionId,
          fixture.kimia,
          "Tim Kimia",
        );

        const registrationAnswer = await getMyRegistrationViaRoute(
          tx,
          candidate.id,
          fixture.competitionId,
          fixture.biologi,
        );
        const registrationWithoutChoice = await getMyRegistrationViaRoute(
          tx,
          candidate.id,
          fixture.competitionId,
          null,
        );
        const registrationForeignCabang = await getMyRegistrationViaRoute(
          tx,
          candidate.id,
          fixture.competitionId,
          other.cabangId,
        );
        const teamAnswer = await getMyTeamViaRoute(
          tx,
          captain.id,
          fixture.competitionId,
          fixture.kimia,
        );
        const teamWithoutChoice = await getMyTeamViaRoute(
          tx,
          captain.id,
          fixture.competitionId,
          null,
        );

        expect(refusalOf(registrationAnswer).status).toBe(200);
        expect((registrationAnswer.body.registration as { id: string }).id).toBe(registrationId);
        expect(refusalOf(registrationWithoutChoice)).toEqual({
          status: 422,
          code: "registration_category_required",
          message: CHOICE_MESSAGE,
        });
        expect(refusalOf(registrationForeignCabang)).toEqual({
          status: 404,
          code: "registration_category_not_found",
          message: NOT_FOUND_MESSAGE,
        });
        expect(refusalOf(teamAnswer).status).toBe(200);
        expect((teamAnswer.body.team as { team: { id: string } }).team.id).toBe(teamId);
        expect(refusalOf(teamWithoutChoice)).toEqual({
          status: 422,
          code: "team_category_required",
          message: CHOICE_MESSAGE,
        });
      });
    });
  },
);
