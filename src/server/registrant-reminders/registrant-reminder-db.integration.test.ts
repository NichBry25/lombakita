// @vitest-environment node
//
// THE REGISTRANT REMINDER SWEEP AND ITS CLAIM, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. Candidates register,
// cancel and form teams through their routes, and an account saves a competition through the service
// its route calls. A row is planted or changed directly only where no production path reaches it,
// and each such place says so. Every sweep runs on an explicit clock, and every assertion reads the
// enqueue calls and the stored rows of this test's own accounts, because other rows of the database
// can be due at the same instant. Every test runs inside a transaction that is always rolled back.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { logger } from "@/lib/logger";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  registrantReminders,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";
import type { Database } from "@/server/db/client";
import type { RegistrantReminderKind, RegistrantReminderPayload } from "@/server/async/contracts";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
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

// This process has no queue, so every enqueue is a spy that resolves.
vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues };
});

// The lock module is wrapped, not replaced: the real lock is taken first, then the call is recorded
// and the hook runs while the lock is held. A test sets the hook to plant what a sweep that
// committed in parallel would have written, which a single connection cannot do on its own.
const lockProbe = vi.hoisted(() => ({
  hook: null as
    | null
    | ((
        tx: Parameters<
          typeof import("@/server/registrant-reminders/registrant-reminder-lock").acquireRegistrantReminderLock
        >[0],
        competitionId: string,
        userId: string,
      ) => Promise<void>),
  calls: [] as [string, string][],
}));

vi.mock("@/server/registrant-reminders/registrant-reminder-lock", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/registrant-reminders/registrant-reminder-lock")>();
  return {
    ...actual,
    acquireRegistrantReminderLock: async (
      tx: Parameters<typeof actual.acquireRegistrantReminderLock>[0],
      competitionId: string,
      userId: string,
    ) => {
      await actual.acquireRegistrantReminderLock(tx, competitionId, userId);
      lockProbe.calls.push([competitionId, userId]);
      await lockProbe.hook?.(tx, competitionId, userId);
    },
  };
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
import { DELETE as cancelRegistrationRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/[registrationId]/route";
import { POST as createTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/route";
import { POST as submitTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/[teamId]/registrations/route";
import { POST as acceptRoute } from "@/app/api/v1/me/invitations/team/[invitationId]/accept/route";
import { POST as inviteRoute } from "@/app/api/v1/teams/[teamId]/invitations/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { enqueueRegistrantReminder } from "@/server/async/enqueue";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import {
  claimAndEnqueueRegistrantReminder,
  runRegistrantReminderSweep,
} from "@/server/registrant-reminders/registrant-reminder-service";
import { saveCompetition } from "@/server/saved-competitions/saved-competition-service";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  vi.clearAllMocks();
  lockProbe.hook = null;
  lockProbe.calls.length = 0;
  routeState.transaction = null;
  routeState.actorUserId = null;
});

const enqueueSpy = vi.mocked(enqueueRegistrantReminder);

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

// ── Dates ────────────────────────────────────────────────────────────────────────────────────
// Every date is counted from one WIB day 90 days ahead, so the suite never runs past its own dates.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_DATE = new Date(Date.now() + 90 * DAY_MS + WIB_OFFSET_MS).toISOString().slice(0, 10);

const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${dateAfter(days)}T${time}:00+07:00`);

const minutes = (instant: Date, count: number): Date =>
  new Date(instant.getTime() + count * MINUTE_MS);

const BIOLOGI_DEADLINE = wibInstantOf(24, "17:00");
const FISIKA_DEADLINE = wibInstantOf(24, "18:00");
const EVENT_START = wibInstantOf(20, "10:00");
const THREE_DAYS_BEFORE_BIOLOGI = minutes(BIOLOGI_DEADLINE, -72 * 60);
const ONE_DAY_BEFORE_BIOLOGI = minutes(BIOLOGI_DEADLINE, -24 * 60);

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
      email: `regrem_${label}_${id}@example.test`,
      username: `regrem_${label}_${id}`,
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
      slug: `regrem-inst-${id}`,
      institutionType: "company",
      displayName: `Penyelenggara Pengingat ${id}`,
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

type Candidate = { id: string; email: string; username: string };

// A candidate no workspace holds.
const seedCandidate = async (tx: Database, label: string): Promise<Candidate> => {
  const id = uniqueSuffix();
  const email = `regrem_${label}_${id}@example.test`.toLowerCase();
  const username = `regrem_${label}_${id}`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({ email, username, emailVerified: new Date(), candidateVerifiedAt: new Date() })
    .returning({ id: users.id });
  return { id: user!.id, email, username };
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

const cancelRegistrationViaRoute = async (
  tx: Database,
  candidateId: string,
  competitionId: string,
  registrationId: string,
): Promise<Answer> => {
  stageActor(tx, candidateId);
  const response = await cancelRegistrationRoute(
    new Request(
      `https://lombakita.test/api/v1/competitions/${competitionId}/registrations/${registrationId}`,
      {
        method: "DELETE",
        headers: { "content-type": "application/json", "X-Expected-User-Id": candidateId },
        body: JSON.stringify({ cancellationReason: "Berhalangan hadir" }),
      },
    ),
    { params: Promise.resolve({ competitionId, registrationId }) },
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

// A cabang request that passes every rule of a draft and of the publish checklist.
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
// created through the production path. Its event start is on day 20.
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
      eventStartAt: EVENT_START,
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

type TwoCabang = { host: Host; competitionId: string; biologi: string; fisika: string };

const BIOLOGI_AT_17 = { date: dateAfter(24), time: "17:00" };
const FISIKA_AT_18 = { date: dateAfter(24), time: "18:00" };

// A published competition of two individual cabang: Biologi closes its submissions at 17:00 of
// day 24 and Fisika at 18:00. The Biologi deadline can be overridden.
const publishedBiologiFisika = async (
  tx: Database,
  biologiDeadline: { date: string; time: string | null } = BIOLOGI_AT_17,
): Promise<TwoCabang> => {
  const host = await seedHost(tx);
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const saved = await saveCabang(tx, host, competitionId, [
    { id: firstId, ...newCabang("Biologi", { submissionDeadline: biologiDeadline }) },
    newCabang("Fisika", { submissionDeadline: FISIKA_AT_18 }),
  ]);
  const published = await publishAs(tx, host, competitionId);
  expect(published.status).toBe(200);
  const idOf = (title: string): string => saved.find((cabang) => cabang.title === title)!.id;
  return { host, competitionId, biologi: idOf("Biologi"), fisika: idOf("Fisika") };
};

type Registered = { candidate: Candidate; registrationId: string };

const registerIn = async (
  tx: Database,
  competitionId: string,
  categoryId: string,
  label: string,
  candidate?: Candidate,
): Promise<Registered> => {
  const registrant = candidate ?? (await seedCandidate(tx, label));
  const answer = await registerViaRoute(tx, registrant.id, competitionId, { categoryId });
  expect(answer.status).toBe(201);
  const registrationId = (answer.body.registration as { id: string }).id;
  return { candidate: registrant, registrationId };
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

// ── Readers ──────────────────────────────────────────────────────────────────────────────────

const callsOf = (
  userId: string,
  reminderKind?: RegistrantReminderKind,
): RegistrantReminderPayload[] =>
  enqueueSpy.mock.calls
    .map(([payload]) => payload)
    .filter(
      (payload) =>
        payload.userId === userId &&
        (reminderKind === undefined || payload.reminderKind === reminderKind),
    );

const reminderRowsOf = (tx: Database, userId: string, reminderKind?: RegistrantReminderKind) =>
  tx
    .select({
      categoryId: registrantReminders.categoryId,
      userId: registrantReminders.userId,
      reminderKind: registrantReminders.reminderKind,
      dueFor: registrantReminders.dueFor,
      sentAt: registrantReminders.sentAt,
    })
    .from(registrantReminders)
    .where(eq(registrantReminders.userId, userId))
    .orderBy(asc(registrantReminders.dueFor), asc(registrantReminders.categoryId))
    .then((rows) =>
      reminderKind === undefined ? rows : rows.filter((row) => row.reminderKind === reminderKind),
    );

const storedDeadlineOf = async (tx: Database, categoryId: string): Promise<Date> => {
  const [row] = await tx
    .select({ deadline: competitionCategories.submissionDeadlineAt })
    .from(competitionCategories)
    .where(eq(competitionCategories.id, categoryId));
  return row!.deadline!;
};

describe.skipIf(skipWithoutDatabase)("the registrant reminder sweep", () => {
  it("a registrant is reminded 72 hours before a timed deadline and not a minute earlier", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");

      await runRegistrantReminderSweep(minutes(THREE_DAYS_BEFORE_BIOLOGI, -1), tx);
      expect(callsOf(candidate.id)).toEqual([]);
      expect(await reminderRowsOf(tx, candidate.id)).toEqual([]);

      await runRegistrantReminderSweep(THREE_DAYS_BEFORE_BIOLOGI, tx);
      expect(callsOf(candidate.id)).toEqual([
        {
          userId: candidate.id,
          categoryId: biologi,
          reminderKind: "submission_three_days",
          dueFor: BIOLOGI_DEADLINE.toISOString(),
          epoch: THREE_DAYS_BEFORE_BIOLOGI.getTime(),
        },
      ]);
      expect(await reminderRowsOf(tx, candidate.id)).toEqual([
        {
          categoryId: biologi,
          userId: candidate.id,
          reminderKind: "submission_three_days",
          dueFor: BIOLOGI_DEADLINE,
          sentAt: THREE_DAYS_BEFORE_BIOLOGI,
        },
      ]);
    });
  });

  it("a registrant is reminded 24 hours before a timed deadline", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");

      await runRegistrantReminderSweep(minutes(ONE_DAY_BEFORE_BIOLOGI, -1), tx);
      expect(callsOf(candidate.id, "submission_one_day")).toEqual([]);

      await runRegistrantReminderSweep(ONE_DAY_BEFORE_BIOLOGI, tx);
      expect(callsOf(candidate.id, "submission_one_day")).toEqual([
        {
          userId: candidate.id,
          categoryId: biologi,
          reminderKind: "submission_one_day",
          dueFor: BIOLOGI_DEADLINE.toISOString(),
          epoch: ONE_DAY_BEFORE_BIOLOGI.getTime(),
        },
      ]);
    });
  });

  it("a date-only deadline counts from 09:00 WIB of its date", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx, {
        date: dateAfter(24),
        time: null,
      });
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");
      const storedDeadline = await storedDeadlineOf(tx, biologi);

      await runRegistrantReminderSweep(wibInstantOf(21, "08:59"), tx);
      expect(callsOf(candidate.id)).toEqual([]);

      await runRegistrantReminderSweep(wibInstantOf(21, "09:00"), tx);
      const threeDays = callsOf(candidate.id, "submission_three_days");
      expect(threeDays).toHaveLength(1);
      expect(threeDays[0]?.dueFor).toBe(storedDeadline.toISOString());

      await runRegistrantReminderSweep(wibInstantOf(23, "09:00"), tx);
      expect(callsOf(candidate.id, "submission_one_day")).toHaveLength(1);
    });
  });

  it("a reminder 23 hours 59 minutes late is still sent", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");

      await runRegistrantReminderSweep(minutes(THREE_DAYS_BEFORE_BIOLOGI, 23 * 60 + 59), tx);

      expect(callsOf(candidate.id, "submission_three_days")).toHaveLength(1);
    });
  });

  it("a reminder more than 24 hours late is not sent", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");

      await runRegistrantReminderSweep(minutes(THREE_DAYS_BEFORE_BIOLOGI, 24 * 60 + 1), tx);

      expect(callsOf(candidate.id, "submission_three_days")).toEqual([]);
      expect(await reminderRowsOf(tx, candidate.id, "submission_three_days")).toEqual([]);
    });
  });

  it("a registrant is reminded 24 hours before the competition event start", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");
      const reminderClock = minutes(EVENT_START, -24 * 60);

      await runRegistrantReminderSweep(minutes(EVENT_START, -24 * 60 - 1), tx);
      expect(callsOf(candidate.id, "event_start_one_day")).toEqual([]);

      await runRegistrantReminderSweep(reminderClock, tx);
      expect(callsOf(candidate.id, "event_start_one_day")).toEqual([
        {
          userId: candidate.id,
          categoryId: biologi,
          reminderKind: "event_start_one_day",
          dueFor: EVENT_START.toISOString(),
          epoch: reminderClock.getTime(),
        },
      ]);
    });
  });

  it("a registrant of two cabang gets one event start reminder, for the first cabang", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi, fisika } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");
      await registerIn(tx, competitionId, fisika, "a", candidate);
      const reminderClock = minutes(EVENT_START, -24 * 60);

      await runRegistrantReminderSweep(reminderClock, tx);
      const firstRun = callsOf(candidate.id, "event_start_one_day");
      expect(firstRun).toHaveLength(1);
      expect(firstRun[0]?.categoryId).toBe(biologi);
      expect(await reminderRowsOf(tx, candidate.id, "event_start_one_day")).toHaveLength(1);

      await runRegistrantReminderSweep(minutes(reminderClock, 15), tx);
      expect(callsOf(candidate.id, "event_start_one_day")).toHaveLength(1);
      expect(await reminderRowsOf(tx, candidate.id, "event_start_one_day")).toHaveLength(1);
    });
  });

  it("each registrant of a cabang gets one reminder and a registrant of another cabang gets none for it", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi, fisika } = await publishedBiologiFisika(tx);
      const a = await registerIn(tx, competitionId, biologi, "a");
      const b = await registerIn(tx, competitionId, biologi, "b");
      const c = await registerIn(tx, competitionId, fisika, "c");

      await runRegistrantReminderSweep(THREE_DAYS_BEFORE_BIOLOGI, tx);

      const forA = callsOf(a.candidate.id, "submission_three_days");
      const forB = callsOf(b.candidate.id, "submission_three_days");
      expect(forA).toHaveLength(1);
      expect(forB).toHaveLength(1);
      expect(forA[0]?.categoryId).toBe(biologi);
      expect(forB[0]?.categoryId).toBe(biologi);
      expect(callsOf(c.candidate.id, "submission_three_days")).toEqual([]);
    });
  });

  it("a registrant of two cabang gets a reminder per cabang", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi, fisika } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");
      await registerIn(tx, competitionId, fisika, "a", candidate);

      await runRegistrantReminderSweep(minutes(FISIKA_DEADLINE, -72 * 60), tx);

      const calls = callsOf(candidate.id, "submission_three_days");
      expect(calls).toHaveLength(2);
      const dueForByCabang = new Map(calls.map((call) => [call.categoryId, call.dueFor]));
      expect(dueForByCabang.get(biologi)).toBe(BIOLOGI_DEADLINE.toISOString());
      expect(dueForByCabang.get(fisika)).toBe(FISIKA_DEADLINE.toISOString());
    });
  });

  it("a second sweep sends nothing again", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");

      await runRegistrantReminderSweep(THREE_DAYS_BEFORE_BIOLOGI, tx);
      await runRegistrantReminderSweep(minutes(THREE_DAYS_BEFORE_BIOLOGI, 15), tx);

      expect(callsOf(candidate.id, "submission_three_days")).toHaveLength(1);
      expect(await reminderRowsOf(tx, candidate.id, "submission_three_days")).toHaveLength(1);
    });
  });

  it("a pending_payment registration is reminded", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx);
      const { candidate, registrationId } = await registerIn(tx, competitionId, biologi, "a");
      // Planted: no code path writes pending_payment, but the enum keeps it.
      await tx
        .update(competitionRegistrations)
        .set({ status: "pending_payment" })
        .where(eq(competitionRegistrations.id, registrationId));

      await runRegistrantReminderSweep(THREE_DAYS_BEFORE_BIOLOGI, tx);

      expect(callsOf(candidate.id, "submission_three_days")).toHaveLength(1);
    });
  });

  it("a cancelled registration is not reminded", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx);
      const { candidate, registrationId } = await registerIn(tx, competitionId, biologi, "a");
      const cancelled = await cancelRegistrationViaRoute(
        tx,
        candidate.id,
        competitionId,
        registrationId,
      );
      expect(cancelled.status).toBe(200);

      await runRegistrantReminderSweep(THREE_DAYS_BEFORE_BIOLOGI, tx);

      expect(callsOf(candidate.id)).toEqual([]);
    });
  });

  it("a frozen competition is not reminded", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");
      // Planted: no freeze path runs in this harness, and the table checks that both columns are set.
      await tx
        .update(competitions)
        .set({ frozenAt: new Date(), frozenReason: "pemeriksaan" })
        .where(eq(competitions.id, competitionId));

      await runRegistrantReminderSweep(THREE_DAYS_BEFORE_BIOLOGI, tx);

      expect(callsOf(candidate.id)).toEqual([]);
    });
  });

  it("a cancelled competition is not reminded", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");
      // Planted: no cancel path runs inside this harness.
      await tx
        .update(competitions)
        .set({ cancelledAt: new Date(), cancellationReason: "fraud" })
        .where(eq(competitions.id, competitionId));

      await runRegistrantReminderSweep(THREE_DAYS_BEFORE_BIOLOGI, tx);

      expect(callsOf(candidate.id)).toEqual([]);
    });
  });

  it("a cancelled cabang is not reminded", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");
      // Planted: the cancel path for too few entries needs the real clock to pass the close, and the
      // table's checks need these three columns together.
      await tx
        .update(competitionCategories)
        .set({
          minimumParticipantEntries: 1,
          cancelledAt: wibInstantOf(18, "10:00"),
          cancellationReason: "insufficient_participants",
        })
        .where(eq(competitionCategories.id, biologi));

      await runRegistrantReminderSweep(THREE_DAYS_BEFORE_BIOLOGI, tx);

      expect(callsOf(candidate.id)).toEqual([]);
    });
  });

  it("an account that only saved the competition is not reminded here", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await publishedBiologiFisika(tx);
      const saver = await seedCandidate(tx, "saver");
      await saveCompetition(saver.id, competitionId, tx);

      await runRegistrantReminderSweep(THREE_DAYS_BEFORE_BIOLOGI, tx);

      expect(callsOf(saver.id)).toEqual([]);
    });
  });

  it("each member of a submitted team is reminded once", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const firstId = await firstCabangIdOf(tx, competitionId);
      const saved = await saveCabang(tx, host, competitionId, [
        { id: firstId, ...newCabang("Biologi", { submissionDeadline: BIOLOGI_AT_17 }) },
        newCabang("Tim", {
          mode: "team",
          minTeamSize: 2,
          maxTeamSize: 3,
          submissionDeadline: BIOLOGI_AT_17,
        }),
      ]);
      const published = await publishAs(tx, host, competitionId);
      expect(published.status).toBe(200);
      const timId = saved.find((cabang) => cabang.title === "Tim")!.id;

      const captain = await seedCandidate(tx, "captain");
      const teamId = await createTeamOk(tx, captain, competitionId, timId, "Tim Pengingat");
      const members = [await seedCandidate(tx, "m1"), await seedCandidate(tx, "m2")];
      for (const member of members) await joinOk(tx, captain, teamId, member);
      const submitted = await submitViaRoute(tx, captain.id, competitionId, teamId);
      expect(submitted.status).toBe(201);

      await runRegistrantReminderSweep(THREE_DAYS_BEFORE_BIOLOGI, tx);

      for (const member of [captain, ...members]) {
        const calls = callsOf(member.id, "submission_three_days");
        expect(calls).toHaveLength(1);
        expect(calls[0]?.categoryId).toBe(timId);
      }
    });
  });
});

// Moves the Biologi deadline one hour later, to 18:00, through the categories route.
const moveBiologiDeadlineToSix = async (tx: Database, fixture: TwoCabang): Promise<void> => {
  await saveCabang(tx, fixture.host, fixture.competitionId, [
    {
      id: fixture.biologi,
      ...newCabang("Biologi", { submissionDeadline: { date: dateAfter(24), time: "18:00" } }),
    },
    { id: fixture.fisika, ...newCabang("Fisika", { submissionDeadline: FISIKA_AT_18 }) },
  ]);
};

describe.skipIf(skipWithoutDatabase)("the repeat guard and the claim", () => {
  it("a deadline moved within a day of the send is not sent again", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, fixture.competitionId, fixture.biologi, "a");
      await runRegistrantReminderSweep(THREE_DAYS_BEFORE_BIOLOGI, tx);
      await moveBiologiDeadlineToSix(tx, fixture);

      await runRegistrantReminderSweep(minutes(THREE_DAYS_BEFORE_BIOLOGI, 60), tx);

      expect(callsOf(candidate.id, "submission_three_days")).toHaveLength(1);
      expect(await reminderRowsOf(tx, candidate.id, "submission_three_days")).toHaveLength(1);
    });
  });

  it("a deadline moved more than a day after the send is sent again", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, fixture.competitionId, fixture.biologi, "a");
      await runRegistrantReminderSweep(THREE_DAYS_BEFORE_BIOLOGI, tx);
      await moveBiologiDeadlineToSix(tx, fixture);

      await runRegistrantReminderSweep(minutes(THREE_DAYS_BEFORE_BIOLOGI, 24 * 60 + 1), tx);

      const calls = callsOf(candidate.id, "submission_three_days");
      expect(calls).toHaveLength(2);
      expect(calls[1]?.dueFor).toBe(FISIKA_DEADLINE.toISOString());
      const rows = await reminderRowsOf(tx, candidate.id, "submission_three_days");
      expect(rows.map((row) => row.dueFor)).toEqual([BIOLOGI_DEADLINE, FISIKA_DEADLINE]);
    });
  });

  it("a claim whose reminder row exists is not enqueued again", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");
      // Planted: the repeat guard would hide the conflict if the row were a recent send.
      await tx.insert(registrantReminders).values({
        categoryId: biologi,
        userId: candidate.id,
        reminderKind: "submission_three_days",
        dueFor: BIOLOGI_DEADLINE,
        sentAt: minutes(THREE_DAYS_BEFORE_BIOLOGI, -3 * 24 * 60),
      });

      const outcome = await claimAndEnqueueRegistrantReminder(
        {
          userId: candidate.id,
          categoryId: biologi,
          competitionId,
          reminderKind: "submission_three_days",
          dueFor: BIOLOGI_DEADLINE,
        },
        THREE_DAYS_BEFORE_BIOLOGI,
        tx,
      );

      expect(outcome).toBe("already_claimed");
      expect(callsOf(candidate.id)).toEqual([]);
      expect(await reminderRowsOf(tx, candidate.id, "submission_three_days")).toHaveLength(1);
    });
  });

  it("a failed enqueue leaves no claim row and the next sweep sends the reminder", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");
      const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
      let queueIsDown = true;
      // Other rows of the database can be due at the same instant, so only this account's call fails.
      enqueueSpy.mockImplementation(async (payload) => {
        if (queueIsDown && payload.userId === candidate.id) throw new Error("redis unavailable");
        return {} as Awaited<ReturnType<typeof enqueueRegistrantReminder>>;
      });

      try {
        await runRegistrantReminderSweep(THREE_DAYS_BEFORE_BIOLOGI, tx);

        expect(callsOf(candidate.id, "submission_three_days")).toHaveLength(1);
        expect(await reminderRowsOf(tx, candidate.id, "submission_three_days")).toEqual([]);
        expect(warnSpy).toHaveBeenCalledWith(
          "registrant.reminder.enqueue_failed",
          expect.objectContaining({ userId: candidate.id, categoryId: biologi }),
        );

        queueIsDown = false;
        const nextSweepAt = minutes(THREE_DAYS_BEFORE_BIOLOGI, 15);
        await runRegistrantReminderSweep(nextSweepAt, tx);

        const calls = callsOf(candidate.id, "submission_three_days");
        expect(calls).toHaveLength(2);
        expect(calls.map((call) => call.dueFor)).toEqual([
          BIOLOGI_DEADLINE.toISOString(),
          BIOLOGI_DEADLINE.toISOString(),
        ]);
        expect(calls[1]?.epoch).toBe(nextSweepAt.getTime());
        const rows = await reminderRowsOf(tx, candidate.id, "submission_three_days");
        expect(rows).toHaveLength(1);
        expect(rows[0]?.dueFor).toEqual(BIOLOGI_DEADLINE);
        expect(rows[0]?.sentAt).toEqual(nextSweepAt);
      } finally {
        enqueueSpy.mockImplementation(
          async () => ({}) as Awaited<ReturnType<typeof enqueueRegistrantReminder>>,
        );
        warnSpy.mockRestore();
      }
    });
  });

  it("a claim reads the other cabang's send only after it holds the person's lock", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi, fisika } = await publishedBiologiFisika(tx);
      const { candidate } = await registerIn(tx, competitionId, biologi, "a");
      await registerIn(tx, competitionId, fisika, "a", candidate);
      const reminderClock = minutes(EVENT_START, -24 * 60);
      // Planted: a sweep committing in parallel cannot be run on this harness's single connection,
      // so its claim for the other cabang is written at the moment the lock is granted.
      let claimPlanted = false;
      lockProbe.hook = async (lockedTx, _competitionId, userId) => {
        if (userId !== candidate.id || claimPlanted) return;
        claimPlanted = true;
        await lockedTx.insert(registrantReminders).values({
          categoryId: fisika,
          userId: candidate.id,
          reminderKind: "event_start_one_day",
          dueFor: EVENT_START,
          sentAt: minutes(reminderClock, -1),
        });
      };

      await runRegistrantReminderSweep(reminderClock, tx);

      const rows = await reminderRowsOf(tx, candidate.id, "event_start_one_day");
      expect({
        lockCalls: lockProbe.calls.filter(([, userId]) => userId === candidate.id),
        enqueued: callsOf(candidate.id, "event_start_one_day"),
        storedCabang: rows.map((row) => row.categoryId),
      }).toEqual({
        lockCalls: [
          [competitionId, candidate.id],
          [competitionId, candidate.id],
        ],
        enqueued: [],
        storedCabang: [fisika],
      });
    });
  });
});
