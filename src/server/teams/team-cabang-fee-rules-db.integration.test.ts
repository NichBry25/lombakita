// @vitest-environment node
//
// THE FREE AND PAID TEAM RULES READ THE TEAM'S CABANG, THROUGH THE REAL ROUTES, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. A captain creates a
// team and invites through the teams and invitations routes, an invitee joins through the accept
// route and a captain submits through the team registrations route, so a team's cabang decides
// which rule applies in the code that runs in production. Every test runs inside a transaction
// that is always rolled back, so nothing it seeds survives it.
//
// A test that has to run at a moment other than the run's clock calls the service the route calls,
// with the test transaction as its database and that moment as its clock.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionRegistrations,
  financeFeeRules,
  financePayments,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  teamInvitations,
  teams,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";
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
  enqueueTeamCancelledBelowMinimum: vi.fn(),
  enqueueTeamJoinReminder: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

// Account deletion asks for storage before it reads the account, and these accounts hold no file.
vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  isR2Available: () => true,
  listObjects: async () => [],
  deleteObject: async () => undefined,
}));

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
import { POST as createTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/route";
import { POST as submitTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/[teamId]/registrations/route";
import { POST as acceptRoute } from "@/app/api/v1/me/invitations/team/[invitationId]/accept/route";
import { POST as inviteRoute } from "@/app/api/v1/teams/[teamId]/invitations/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { deidentifyAccount } from "@/server/accounts/account-deidentification-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { listCompetitionParticipants } from "@/server/participants/participant-service";
import {
  remindCaptainsBeforeClose,
  runTeamCloseCheck,
  TEAM_BELOW_MINIMUM_CANCELLATION_REASON,
} from "@/server/teams/team-close-check-service";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";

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
const T16 = wibInstantOf(16, "10:00");
const KIMIA_CLOSE = wibInstantOf(12, "23:59");
const REMINDER_BEFORE_KIMIA_CLOSE = wibInstantOf(12, "21:59");
const REMINDER_BEFORE_FISIKA_CLOSE = wibInstantOf(15, "21:59");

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
      email: `teamfeerules_${label}_${id}@example.test`,
      username: `teamfeerules_${label}_${id}`,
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
      slug: `teamfeerules-inst-${id}`,
      institutionType: "company",
      displayName: `Aturan Tim ${id}`,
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
  const email = `teamfeerules_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `teamfeerules_${label}_${id}`.toLowerCase(),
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

// The owner publishes and acknowledges the fee disclosure of every paid cabang in the same request.
const publishAs = async (tx: Database, host: Host, competitionId: string): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const shownTerms = await shownFeeTermsOf(tx, host.institutionId, competitionId);
  const response = await publishRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
        body: JSON.stringify({ feeDisclosureAcknowledged: true, ...shownTerms }),
      },
    ),
    { params: Promise.resolve({ institutionSlug: host.institutionSlug, competitionId }) },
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
// free unless its overrides say otherwise, with a submission deadline on day 24 and a result
// announcement on day 27.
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
      description: "Deskripsi lomba untuk pengujian.",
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
  kimia: string;
  fisika: string;
};

// The four-cabang competition, published. Kimia and Biologi are free, Matematika and Fisika charge.
const publishedFourCabang = async (tx: Database, host: Host): Promise<FourCabang> => {
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const saved = await saveCabang(tx, host, competitionId, [
    {
      id: firstId,
      ...newCabang("Biologi", { registrationEnd: { date: dateAfter(10), time: null } }),
    },
    newCabang("Matematika", {
      mode: "both",
      minTeamSize: null,
      maxTeamSize: 3,
      registrationEnd: { date: dateAfter(12), time: null },
      feeState: "stated",
      feeWaves: [
        { amount: 50_000, endsOn: dateAfter(8) },
        { amount: 75_000, endsOn: null },
      ],
    }),
    newCabang("Kimia", {
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 3,
      registrationEnd: { date: dateAfter(12), time: null },
    }),
    newCabang("Fisika", {
      mode: "team",
      minTeamSize: 3,
      maxTeamSize: 4,
      feeState: "stated",
      feeWaves: [{ amount: 60_000, endsOn: null }],
    }),
  ]);
  const idOf = (title: string): string => saved.find((cabang) => cabang.title === title)!.id;
  const published = await publishAs(tx, host, competitionId);
  expect(published.status).toBe(200);
  return { host, competitionId, kimia: idOf("Kimia"), fisika: idOf("Fisika") };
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

type FormedTeam = {
  captain: Candidate;
  teamId: string;
  invitee: Candidate | null;
  invitationId: string | null;
};

// A forming team in the cabang named: a captain, the members who join it and, when asked, one open invite.
const formTeamIn = async (
  tx: Database,
  fixture: FourCabang,
  cabangId: string,
  label: string,
  joinedMemberCount: number,
  withOpenInvite: boolean,
): Promise<FormedTeam> => {
  const captain = await seedCandidate(tx, `${label}captain`);
  const teamId = await createTeamOk(
    tx,
    captain,
    fixture.competitionId,
    cabangId,
    `Tim ${label} ${uniqueSuffix()}`,
  );
  for (let index = 0; index < joinedMemberCount; index++) {
    const member = await seedCandidate(tx, `${label}member`);
    await joinOk(tx, captain, teamId, member);
  }
  if (!withOpenInvite) return { captain, teamId, invitee: null, invitationId: null };
  const invitee = await seedCandidate(tx, `${label}invitee`);
  const invitationId = await inviteOk(tx, captain, teamId, invitee);
  return { captain, teamId, invitee, invitationId };
};

// The team registers at T5, as the team registrations route registers it.
const submitAtT5 = async (tx: Database, fixture: FourCabang, team: FormedTeam): Promise<void> => {
  await submitTeamRegistration(team.captain.id, fixture.competitionId, team.teamId, tx, T5);
  expect(await teamStatusOf(tx, team.teamId)).toBe("submitted");
};

// ── Row readers ──────────────────────────────────────────────────────────────────────────────

const teamStatusOf = async (tx: Database, teamId: string): Promise<string> => {
  const [row] = await tx.select({ status: teams.status }).from(teams).where(eq(teams.id, teamId));
  return row!.status;
};

const invitationStatusOf = async (tx: Database, invitationId: string): Promise<string> => {
  const [row] = await tx
    .select({ status: teamInvitations.status })
    .from(teamInvitations)
    .where(eq(teamInvitations.id, invitationId));
  return row!.status;
};

const markerOf = async (tx: Database, teamId: string): Promise<number | null> => {
  const [row] = await tx
    .select({ marker: teams.joinReminderCloseAt })
    .from(teams)
    .where(eq(teams.id, teamId));
  return row!.marker?.getTime() ?? null;
};

const registrationRowsOfTeam = (tx: Database, teamId: string) =>
  tx
    .select({
      id: competitionRegistrations.id,
      studentId: competitionRegistrations.studentId,
      categoryId: competitionRegistrations.categoryId,
      status: competitionRegistrations.status,
      registrationType: competitionRegistrations.registrationType,
      teamId: competitionRegistrations.teamId,
      cancellationReason: competitionRegistrations.cancellationReason,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.teamId, teamId))
    .orderBy(asc(competitionRegistrations.registeredAt), asc(competitionRegistrations.id));

const captainRegistrationOf = async (tx: Database, team: FormedTeam) => {
  const rows = await registrationRowsOfTeam(tx, team.teamId);
  return rows.find((row) => row.studentId === team.captain.id)!;
};

const usernameOf = async (tx: Database, userId: string): Promise<string | null> => {
  const [row] = await tx
    .select({ username: users.username })
    .from(users)
    .where(eq(users.id, userId));
  return row!.username;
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

describe.skipIf(skipWithoutDatabase)("the free and paid team rules read the team's cabang", () => {
  it("T1 a team of a paid cabang needs every member joined, a team of a free cabang counts open invites", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const fisika = await formTeamIn(tx, fixture, fixture.fisika, "fisika", 1, true);
      const kimia = await formTeamIn(tx, fixture, fixture.kimia, "kimia", 0, true);

      const fisikaAnswer = await submitViaRoute(
        tx,
        fisika.captain.id,
        fixture.competitionId,
        fisika.teamId,
      );

      expect(refusalOf(fisikaAnswer, true)).toEqual({
        status: 422,
        code: "team_size_insufficient",
        message: "Team has 2 active member(s); minimum is 3",
        details: { activeMemberCount: 2, minTeamSize: 3 },
      });
      expect(await teamStatusOf(tx, fisika.teamId)).toBe("forming");
      expect(await registrationRowsOfTeam(tx, fisika.teamId)).toEqual([]);

      const kimiaAnswer = await submitViaRoute(
        tx,
        kimia.captain.id,
        fixture.competitionId,
        kimia.teamId,
      );

      expect(kimiaAnswer.status).toBe(201);
      expect(await teamStatusOf(tx, kimia.teamId)).toBe("submitted");
      const captainRegistration = await captainRegistrationOf(tx, kimia);
      expect(captainRegistration.status).toBe("confirmed");
      expect(captainRegistration.categoryId).toBe(fixture.kimia);
    });
  });

  it("T2 a registered team of a free cabang takes a new member, one of a paid cabang does not", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const kimia = await formTeamIn(tx, fixture, fixture.kimia, "kimia", 0, true);
      const kimiaSubmitted = await submitViaRoute(
        tx,
        kimia.captain.id,
        fixture.competitionId,
        kimia.teamId,
      );
      expect(kimiaSubmitted.status).toBe(201);

      const accepted = await acceptViaRoute(tx, kimia.invitee!.id, kimia.invitationId!);

      expect(accepted.status).toBe(200);
      expect(accepted.body).toEqual({ accepted: true, teamId: kimia.teamId, isRegistered: true });
      const inviteeRows = (await registrationRowsOfTeam(tx, kimia.teamId)).filter(
        (row) => row.studentId === kimia.invitee!.id,
      );
      expect(
        inviteeRows.map((row) => ({
          status: row.status,
          categoryId: row.categoryId,
          registrationType: row.registrationType,
          teamId: row.teamId,
        })),
      ).toEqual([
        {
          status: "confirmed",
          categoryId: fixture.kimia,
          registrationType: "team",
          teamId: kimia.teamId,
        },
      ]);

      const fisika = await formTeamIn(tx, fixture, fixture.fisika, "fisika", 2, false);
      const fisikaSubmitted = await submitViaRoute(
        tx,
        fisika.captain.id,
        fixture.competitionId,
        fisika.teamId,
      );
      expect(fisikaSubmitted.status).toBe(201);
      const fourth = await seedCandidate(tx, "fourth");

      const invited = await inviteViaRoute(tx, fisika.captain.id, fisika.teamId, fourth);

      expect(refusalOf(invited)).toEqual({
        status: 409,
        code: "team_not_forming",
        message: "Team is no longer in forming state",
      });
      const fourthInvitations = await tx
        .select({ id: teamInvitations.id })
        .from(teamInvitations)
        .where(
          and(
            eq(teamInvitations.teamId, fisika.teamId),
            eq(teamInvitations.invitedEmail, fourth.email),
          ),
        );
      expect(fourthInvitations).toEqual([]);
    });
  });

  it("T3 the close check settles the teams of a free cabang only", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const kimia = await formTeamIn(tx, fixture, fixture.kimia, "kimia", 0, true);
      await submitAtT5(tx, fixture, kimia);
      const fisika = await formTeamIn(tx, fixture, fixture.fisika, "fisika", 2, true);
      await submitAtT5(tx, fixture, fisika);
      const kimiaCaptainRegistration = await captainRegistrationOf(tx, kimia);

      await runTeamCloseCheck(T16, tx);

      expect(await invitationStatusOf(tx, kimia.invitationId!)).toBe("cancelled");
      expect(await teamStatusOf(tx, kimia.teamId)).toBe("forming");
      const [kimiaCaptainAfter] = (await registrationRowsOfTeam(tx, kimia.teamId)).filter(
        (row) => row.id === kimiaCaptainRegistration.id,
      );
      expect({
        status: kimiaCaptainAfter!.status,
        cancellationReason: kimiaCaptainAfter!.cancellationReason,
      }).toEqual({
        status: "cancelled",
        cancellationReason: TEAM_BELOW_MINIMUM_CANCELLATION_REASON,
      });
      expect(await invitationStatusOf(tx, fisika.invitationId!)).toBe("pending");
      expect(await teamStatusOf(tx, fisika.teamId)).toBe("submitted");
      const fisikaRegistrations = await registrationRowsOfTeam(tx, fisika.teamId);
      expect(fisikaRegistrations.map((row) => row.status)).toEqual([
        "confirmed",
        "confirmed",
        "confirmed",
      ]);
    });
  });

  it("T4 the captain reminder goes to a team of a free cabang only", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const kimia = await formTeamIn(tx, fixture, fixture.kimia, "kimia", 0, true);
      await submitAtT5(tx, fixture, kimia);
      const fisika = await formTeamIn(tx, fixture, fixture.fisika, "fisika", 2, true);
      await submitAtT5(tx, fixture, fisika);

      await remindCaptainsBeforeClose(REMINDER_BEFORE_KIMIA_CLOSE, tx);

      expect(await markerOf(tx, kimia.teamId)).toBe(KIMIA_CLOSE.getTime());

      await remindCaptainsBeforeClose(REMINDER_BEFORE_FISIKA_CLOSE, tx);

      expect(await markerOf(tx, fisika.teamId)).toBeNull();
    });
  });

  it("T5 the organizer list shows pending teammates of a free cabang's team only", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const kimia = await formTeamIn(tx, fixture, fixture.kimia, "kimia", 0, true);
      const kimiaSubmitted = await submitViaRoute(
        tx,
        kimia.captain.id,
        fixture.competitionId,
        kimia.teamId,
      );
      expect(kimiaSubmitted.status).toBe(201);
      const fisika = await formTeamIn(tx, fixture, fixture.fisika, "fisika", 2, true);
      const fisikaSubmitted = await submitViaRoute(
        tx,
        fisika.captain.id,
        fixture.competitionId,
        fisika.teamId,
      );
      expect(fisikaSubmitted.status).toBe(201);

      const list = await listCompetitionParticipants(
        fixture.host.institutionId,
        fixture.host.ownerId,
        fixture.competitionId,
        {},
        tx,
      );

      const kimiaParticipant = list.participants.find(
        (participant) => participant.team?.teamId === kimia.teamId,
      );
      const fisikaParticipant = list.participants.find(
        (participant) => participant.team?.teamId === fisika.teamId,
      );
      expect(kimiaParticipant!.team!.pendingTeammates).toEqual([
        {
          invitationId: kimia.invitationId,
          username: await usernameOf(tx, kimia.invitee!.id),
        },
      ]);
      expect(fisikaParticipant!.team!.pendingTeammates).toEqual([]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a team that holds a deleted account", () => {
  const seedOperator = async (tx: Database): Promise<string> => {
    const id = uniqueSuffix();
    const [operator] = await tx
      .insert(users)
      .values({
        email: `teamfeerules_ops_${id}@example.test`,
        username: `teamfeerules_ops_${id}`,
        role: "platform_ops",
        candidateVerifiedAt: new Date(),
      })
      .returning({ id: users.id });
    return operator!.id;
  };

  const deleteAccount = async (tx: Database, account: Candidate): Promise<void> => {
    const operatorId = await seedOperator(tx);
    const username = await usernameOf(tx, account.id);
    await deidentifyAccount(
      operatorId,
      account.id,
      { confirmUsername: username!, reason: "permintaan pemilik" },
      tx,
    );
  };

  // A forming team that keeps each member it was joined by, so a test can delete one.
  const formTeamWithMembers = async (
    tx: Database,
    fixture: FourCabang,
    cabangId: string,
    joinedMemberCount: number,
  ) => {
    const captain = await seedCandidate(tx, "deletioncaptain");
    const teamId = await createTeamOk(
      tx,
      captain,
      fixture.competitionId,
      cabangId,
      `Tim hapus ${uniqueSuffix()}`,
    );
    const members: Candidate[] = [];
    for (let index = 0; index < joinedMemberCount; index++) {
      const member = await seedCandidate(tx, "deletionmember");
      await joinOk(tx, captain, teamId, member);
      members.push(member);
    }
    return { captain, teamId, members };
  };

  // Fisika charges and its minimum is 3. Kimia is free and its minimum is 2.
  it("is refused when the members who are left are below the minimum, with no row and no payment", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const fixture = await publishedFourCabang(tx, host);
      const team = await formTeamWithMembers(tx, fixture, fixture.fisika, 2);
      await deleteAccount(tx, team.members[0]!);

      const answer = await submitViaRoute(tx, team.captain.id, fixture.competitionId, team.teamId);

      expect(refusalOf(answer, true)).toEqual({
        status: 422,
        code: "team_size_insufficient",
        message: "Team has 2 active member(s); minimum is 3",
        details: { activeMemberCount: 2, minTeamSize: 3 },
      });
      expect(await teamStatusOf(tx, team.teamId)).toBe("forming");
      expect(await registrationRowsOfTeam(tx, team.teamId)).toEqual([]);
      const payments = await tx
        .select({ id: financePayments.id })
        .from(financePayments)
        .where(eq(financePayments.receivingInstitutionId, host.institutionId));
      expect(payments).toEqual([]);
    });
  });

  it("registers the members who are left, a suspended one included, and no row for the deleted account", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const team = await formTeamWithMembers(tx, fixture, fixture.fisika, 3);
      const [deleted, suspended, other] = team.members;
      await deleteAccount(tx, deleted!);
      await tx.update(users).set({ status: "suspended" }).where(eq(users.id, suspended!.id));

      const answer = await submitViaRoute(tx, team.captain.id, fixture.competitionId, team.teamId);

      expect(answer.status).toBe(201);
      expect(await teamStatusOf(tx, team.teamId)).toBe("submitted");
      const rows = await registrationRowsOfTeam(tx, team.teamId);
      expect(rows.map((row) => [row.studentId, row.status]).sort()).toEqual(
        [team.captain.id, suspended!.id, other!.id].map((id) => [id, "confirmed"]).sort(),
      );
    });
  });

  it("is refused on a free cabang when the members who are left are below the minimum, with no row", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const team = await formTeamWithMembers(tx, fixture, fixture.kimia, 1);
      await deleteAccount(tx, team.members[0]!);

      const answer = await submitViaRoute(tx, team.captain.id, fixture.competitionId, team.teamId);

      expect(refusalOf(answer, true)).toEqual({
        status: 422,
        code: "team_size_insufficient",
        message: "Team has 1 member(s) and open invitation(s); minimum is 2",
        details: { seatCount: 1, minTeamSize: 2 },
      });
      expect(await teamStatusOf(tx, team.teamId)).toBe("forming");
      expect(await registrationRowsOfTeam(tx, team.teamId)).toEqual([]);
    });
  });
});
