// @vitest-environment node
//
// A REGISTRATION IS PRICED FROM ITS CABANG, THROUGH THE REAL ROUTES, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route, which records the fee
// acknowledgement of each paid cabang. A candidate registers and a captain submits a team through
// the registration routes, so the price, the currency and the deadline of a payment are the code
// that runs in production. Every test runs inside a transaction that is always rolled back, so
// nothing it seeds survives it.
//
// A test that has to run at a moment other than the run's clock calls the service the route calls,
// with the test transaction as its database and that moment as its clock.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, eq, inArray } from "drizzle-orm";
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
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import { loadPublicCategoryViews } from "@/server/reposts/repost-public-read";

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
      email: `cabangpricing_${label}_${id}@example.test`,
      username: `cabangpricing_${label}_${id}`,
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
      slug: `cabangpricing-inst-${id}`,
      institutionType: "company",
      displayName: `Harga Cabang ${id}`,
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
  const email = `cabangpricing_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `cabangpricing_${label}_${id}`.toLowerCase(),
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
  body?: unknown,
): Promise<Answer> => {
  stageActor(tx, captainId);
  const response = await submitTeamRoute(
    new Request(
      `https://lombakita.test/api/v1/competitions/${competitionId}/teams/${teamId}/registrations`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": captainId },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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
  competitionId: string;
  biologi: string;
  matematika: string;
  kimia: string;
  fisika: string;
};

// The four-cabang competition, published. Matematika charges Rp50.000 up to day 8 and Rp75.000
// after, Fisika charges Rp60.000, and Biologi and Kimia are free.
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
  return {
    competitionId,
    biologi: idOf("Biologi"),
    matematika: idOf("Matematika"),
    kimia: idOf("Kimia"),
    fisika: idOf("Fisika"),
  };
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

// A member who joins a forming team: invited by the captain and accepted by the invitee.
const joinOk = async (
  tx: Database,
  captain: Candidate,
  teamId: string,
  member: Candidate,
): Promise<void> => {
  const invited = await inviteViaRoute(tx, captain.id, teamId, member);
  expect(invited.status).toBe(201);
  const invitationId = (invited.body.invitation as { id: string }).id;
  const accepted = await acceptViaRoute(tx, member.id, invitationId);
  expect(accepted.status).toBe(200);
};

// ── Row readers ──────────────────────────────────────────────────────────────────────────────

const paymentsOfRegistrations = (tx: Database, registrationIds: string[]) =>
  tx
    .select({
      competitionRegistrationId: financePayments.competitionRegistrationId,
      payerUserId: financePayments.payerUserId,
      grossAmount: financePayments.grossAmount,
      currency: financePayments.currency,
      origin: financePayments.origin,
      dueAt: financePayments.dueAt,
    })
    .from(financePayments)
    .where(inArray(financePayments.competitionRegistrationId, registrationIds));

const registrationRowsOfTeam = (tx: Database, teamId: string) =>
  tx
    .select({
      id: competitionRegistrations.id,
      studentId: competitionRegistrations.studentId,
      categoryId: competitionRegistrations.categoryId,
      status: competitionRegistrations.status,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.teamId, teamId));

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("a registration is priced from its cabang", () => {
  it("P1 prices a registration at the wave in force on its WIB date", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidateA = await seedCandidate(tx, "a");
      const candidateB = await seedCandidate(tx, "b");

      const registrationA = await createIndividualRegistration(
        candidateA.id,
        fixture.competitionId,
        tx,
        wibInstantOf(8, "23:59"),
        fixture.matematika,
      );
      const registrationB = await createIndividualRegistration(
        candidateB.id,
        fixture.competitionId,
        tx,
        wibInstantOf(9, "00:00"),
        fixture.matematika,
      );

      const paymentsA = await paymentsOfRegistrations(tx, [registrationA.id]);
      const paymentsB = await paymentsOfRegistrations(tx, [registrationB.id]);
      expect(
        paymentsA.map((payment) => ({
          grossAmount: payment.grossAmount,
          currency: payment.currency,
          origin: payment.origin,
        })),
      ).toEqual([{ grossAmount: 50_000, currency: "IDR", origin: "manual_transfer" }]);
      expect(
        paymentsB.map((payment) => ({
          grossAmount: payment.grossAmount,
          currency: payment.currency,
          origin: payment.origin,
        })),
      ).toEqual([{ grossAmount: 75_000, currency: "IDR", origin: "manual_transfer" }]);
    });
  });

  it("P2 clamps the deadline at the close of the registration's cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidateC = await seedCandidate(tx, "c");
      const candidateD = await seedCandidate(tx, "d");

      const registrationC = await createIndividualRegistration(
        candidateC.id,
        fixture.competitionId,
        tx,
        wibInstantOf(11, "10:00"),
        fixture.matematika,
      );
      const registrationD = await createIndividualRegistration(
        candidateD.id,
        fixture.competitionId,
        tx,
        wibInstantOf(5, "10:00"),
        fixture.matematika,
      );

      const [paymentC] = await paymentsOfRegistrations(tx, [registrationC.id]);
      const [paymentD] = await paymentsOfRegistrations(tx, [registrationD.id]);
      expect(paymentC!.dueAt?.getTime()).toBe(wibInstantOf(12, "23:59").getTime());
      expect(paymentD!.dueAt?.getTime()).toBe(wibInstantOf(8, "10:00").getTime());
    });
  });

  it("P3 creates no payment for a free cabang of a paid competition", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidateE = await seedCandidate(tx, "e");

      const answer = await registerViaRoute(tx, candidateE.id, fixture.competitionId, {
        categoryId: fixture.biologi,
      });

      expect(answer.status).toBe(201);
      const registrationId = (answer.body.registration as { id: string }).id;
      expect(await paymentsOfRegistrations(tx, [registrationId])).toEqual([]);
    });
  });

  it("P4 a team pays its cabang's wave price once", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const captain = await seedCandidate(tx, "captain");
      const teamId = await createTeamOk(
        tx,
        captain,
        fixture.competitionId,
        fixture.fisika,
        "Tim A",
      );
      const firstMember = await seedCandidate(tx, "member1");
      const secondMember = await seedCandidate(tx, "member2");
      await joinOk(tx, captain, teamId, firstMember);
      await joinOk(tx, captain, teamId, secondMember);

      const answer = await submitViaRoute(tx, captain.id, fixture.competitionId, teamId);

      expect(answer.status).toBe(201);
      const registrations = await registrationRowsOfTeam(tx, teamId);
      expect(registrations).toHaveLength(3);
      expect(registrations.map((row) => row.categoryId)).toEqual([
        fixture.fisika,
        fixture.fisika,
        fixture.fisika,
      ]);
      expect(registrations.map((row) => row.status)).toEqual([
        "confirmed",
        "confirmed",
        "confirmed",
      ]);
      const captainRegistration = registrations.find((row) => row.studentId === captain.id);
      const payments = await paymentsOfRegistrations(
        tx,
        registrations.map((row) => row.id),
      );
      expect(
        payments.map((payment) => ({
          competitionRegistrationId: payment.competitionRegistrationId,
          payerUserId: payment.payerUserId,
          grossAmount: payment.grossAmount,
          currency: payment.currency,
        })),
      ).toEqual([
        {
          competitionRegistrationId: captainRegistration!.id,
          payerUserId: captain.id,
          grossAmount: 60_000,
          currency: "IDR",
        },
      ]);
    });
  });

  it("P5 a registration through the route takes the wave in force at the run's clock", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidateF = await seedCandidate(tx, "f");

      const answer = await registerViaRoute(tx, candidateF.id, fixture.competitionId, {
        categoryId: fixture.matematika,
      });

      expect(answer.status).toBe(201);
      const registrationId = (answer.body.registration as { id: string }).id;
      const payments = await paymentsOfRegistrations(tx, [registrationId]);
      expect(payments.map((payment) => [payment.grossAmount, payment.currency])).toEqual([
        [50_000, "IDR"],
      ]);
    });
  });
});

// The amount the registration page is given for a cabang, read through the loader of that page.
const shownFeeOf = async (
  tx: Database,
  competitionId: string,
  categoryId: string,
): Promise<number | null> => {
  const cabang = await loadPublicCategoryViews(tx, competitionId);
  return cabang.find((entry) => entry.id === categoryId)!.todayPrice;
};

const refusalOf = (answer: Answer): [number, unknown] => [
  answer.status,
  (answer.body.error as { code?: unknown } | undefined)?.code,
];

const registrationRowsOfStudent = (tx: Database, studentId: string) =>
  tx
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.studentId, studentId));

const fullTeam = async (
  tx: Database,
  competitionId: string,
  categoryId: string,
): Promise<{ captain: Candidate; teamId: string }> => {
  const captain = await seedCandidate(tx, "captain");
  const teamId = await createTeamOk(tx, captain, competitionId, categoryId, "Tim Biaya");
  await joinOk(tx, captain, teamId, await seedCandidate(tx, "member1"));
  await joinOk(tx, captain, teamId, await seedCandidate(tx, "member2"));
  return { captain, teamId };
};

describe.skipIf(skipWithoutDatabase)("a registration states the fee the page showed", () => {
  it("registers a person at the fee of a paid cabang as the page gets it", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidate = await seedCandidate(tx, "paid");
      const shown = await shownFeeOf(tx, fixture.competitionId, fixture.matematika);
      expect(shown).toBe(50_000);

      const answer = await registerViaRoute(tx, candidate.id, fixture.competitionId, {
        categoryId: fixture.matematika,
        expectedFeeAmount: shown,
      });

      expect(answer.status).toBe(201);
    });
  });

  it("refuses a person whose page showed an earlier price, and writes nothing", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidate = await seedCandidate(tx, "late");
      const shown = await shownFeeOf(tx, fixture.competitionId, fixture.matematika);

      const registering = createIndividualRegistration(
        candidate.id,
        fixture.competitionId,
        tx,
        wibInstantOf(9, "00:00"),
        fixture.matematika,
        shown,
      );

      await expect(registering).rejects.toMatchObject({
        code: "registration_fee_changed",
        status: 409,
        message: "Biaya pendaftaran berubah. Muat ulang halaman untuk melihat biaya terbaru.",
      });
      expect(await registrationRowsOfStudent(tx, candidate.id)).toEqual([]);
    });
  });

  it.each([0, null])("reads %s as no fee for a person on a free cabang", async (stated) => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidate = await seedCandidate(tx, "free");
      expect(await shownFeeOf(tx, fixture.competitionId, fixture.biologi)).toBe(0);

      const answer = await registerViaRoute(tx, candidate.id, fixture.competitionId, {
        categoryId: fixture.biologi,
        expectedFeeAmount: stated,
      });

      expect(answer.status).toBe(201);
    });
  });

  it.each([
    { cabang: "matematika" as const, stated: null },
    { cabang: "matematika" as const, stated: 0 },
    { cabang: "biologi" as const, stated: 50_000 },
  ])("refuses a person who states $stated for $cabang", async ({ cabang, stated }) => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const candidate = await seedCandidate(tx, "wrong");

      const answer = await registerViaRoute(tx, candidate.id, fixture.competitionId, {
        categoryId: fixture[cabang],
        expectedFeeAmount: stated,
      });

      expect(refusalOf(answer)).toEqual([409, "registration_fee_changed"]);
      expect(await registrationRowsOfStudent(tx, candidate.id)).toEqual([]);
    });
  });

  it("submits a team at the fee of a paid cabang as the page gets it", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { captain, teamId } = await fullTeam(tx, fixture.competitionId, fixture.fisika);
      const shown = await shownFeeOf(tx, fixture.competitionId, fixture.fisika);
      expect(shown).toBe(60_000);

      const answer = await submitViaRoute(tx, captain.id, fixture.competitionId, teamId, {
        expectedFeeAmount: shown,
      });

      expect(answer.status).toBe(201);
    });
  });

  it.each([
    { cabang: "fisika" as const, stated: 45_000 },
    { cabang: "fisika" as const, stated: null },
    { cabang: "kimia" as const, stated: 60_000 },
  ])("refuses a team that states $stated for $cabang", async ({ cabang, stated }) => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { captain, teamId } = await fullTeam(tx, fixture.competitionId, fixture[cabang]);

      const answer = await submitViaRoute(tx, captain.id, fixture.competitionId, teamId, {
        expectedFeeAmount: stated,
      });

      expect(refusalOf(answer)).toEqual([409, "registration_fee_changed"]);
      expect(await registrationRowsOfTeam(tx, teamId)).toEqual([]);
    });
  });

  it.each([0, null])("reads %s as no fee for a team on a free cabang", async (stated) => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { captain, teamId } = await fullTeam(tx, fixture.competitionId, fixture.kimia);
      expect(await shownFeeOf(tx, fixture.competitionId, fixture.kimia)).toBe(0);

      const answer = await submitViaRoute(tx, captain.id, fixture.competitionId, teamId, {
        expectedFeeAmount: stated,
      });

      expect(answer.status).toBe(201);
    });
  });
});
