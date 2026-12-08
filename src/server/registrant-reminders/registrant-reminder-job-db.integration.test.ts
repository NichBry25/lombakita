// @vitest-environment node
//
// THE REGISTRANT REMINDER JOB, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. Candidates register and
// cancel through their routes, and the job runs on the payload the sweep enqueues. A row is changed
// directly only where no production path reaches it, and each such place says so. Every test runs
// inside a transaction that is always rolled back. The email send is a spy, so the calls it received
// and the inbox rows stored are what each test reads.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { formatWib } from "@/lib/dates/date-format";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitions,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  notifications,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";
import type { Database } from "@/server/db/client";
import type { RegistrantReminderKind } from "@/server/async/contracts";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      routeState.transaction = tx as unknown as Database;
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

// The job sends its email itself, and this process has no mail provider.
vi.mock("@/server/notifications/notification-email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/notifications/notification-email")>();
  return { ...actual, sendRegistrantReminderEmail: vi.fn(async () => undefined) };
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
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import {
  processRegistrantReminderJob,
  type RegistrantReminderJob,
} from "@/server/async/jobs/registrant-reminder";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { sendRegistrantReminderEmail } from "@/server/notifications/notification-email";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  vi.clearAllMocks();
  routeState.transaction = null;
  routeState.actorUserId = null;
});

const emailSpy = vi.mocked(sendRegistrantReminderEmail);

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

const BIOLOGI_DEADLINE = wibInstantOf(24, "17:00");
const EVENT_START = wibInstantOf(20, "10:00");

// The database sets created_at of an inbox row to the start of the transaction, and the duplicate
// check counts rows at or after the epoch. An epoch of now would sit after every row this test
// writes, so each test claims a minute earlier.
const claimEpoch = (): number => Date.now() - 60_000;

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
      email: `regjob_${label}_${id}@example.test`,
      username: `regjob_${label}_${id}`,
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
      slug: `regjob-inst-${id}`,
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
  const email = `regjob_${label}_${id}@example.test`.toLowerCase();
  const username = `regjob_${label}_${id}`.toLowerCase();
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

type Published = { host: Host; competitionId: string; biologi: string };

const BIOLOGI_AT_17 = { date: dateAfter(24), time: "17:00" };

// A published competition of Biologi alone, or of Biologi and Fisika when `withFisika` is set.
const publishedBiologi = async (
  tx: Database,
  options: { withFisika: boolean; biologiDeadline?: { date: string; time: string | null } },
): Promise<Published> => {
  const host = await seedHost(tx);
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const biologiRequest = {
    id: firstId,
    ...newCabang("Biologi", { submissionDeadline: options.biologiDeadline ?? BIOLOGI_AT_17 }),
  };
  const requests = options.withFisika
    ? [
        biologiRequest,
        newCabang("Fisika", { submissionDeadline: { date: dateAfter(24), time: "18:00" } }),
      ]
    : [biologiRequest];
  const saved = await saveCabang(tx, host, competitionId, requests);
  const published = await publishAs(tx, host, competitionId);
  expect(published.status).toBe(200);
  const biologi = saved.find((cabang) => cabang.title === "Biologi")!.id;
  return { host, competitionId, biologi };
};

type Registered = { candidate: Candidate; registrationId: string };

const registerIn = async (
  tx: Database,
  competitionId: string,
  categoryId: string,
): Promise<Registered> => {
  const candidate = await seedCandidate(tx, "a");
  const answer = await registerViaRoute(tx, candidate.id, competitionId, { categoryId });
  expect(answer.status).toBe(201);
  const registrationId = (answer.body.registration as { id: string }).id;
  return { candidate, registrationId };
};

// ── Readers ──────────────────────────────────────────────────────────────────────────────────

const inboxRowsOf = (tx: Database, userId: string) =>
  tx
    .select({ title: notifications.title, body: notifications.body })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, "registrant_reminder")));

const slugOf = async (tx: Database, competitionId: string): Promise<string> => {
  const [row] = await tx
    .select({ slug: competitions.slug })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!.slug;
};

const storedDeadlineOf = async (tx: Database, categoryId: string): Promise<Date> => {
  const [row] = await tx
    .select({ deadline: competitionCategories.submissionDeadlineAt })
    .from(competitionCategories)
    .where(eq(competitionCategories.id, categoryId));
  return row!.deadline!;
};

const runJob = (input: {
  userId: string;
  categoryId: string;
  reminderKind: RegistrantReminderKind;
  dueFor: Date;
}): Promise<void> => {
  const job = {
    id: "job_1",
    data: {
      userId: input.userId,
      categoryId: input.categoryId,
      reminderKind: input.reminderKind,
      dueFor: input.dueFor.toISOString(),
      epoch: claimEpoch(),
    },
  } as unknown as RegistrantReminderJob;
  return processRegistrantReminderJob(job);
};

describe.skipIf(skipWithoutDatabase)("the registrant reminder job", () => {
  it("the submission reminder writes the three day title, its body and one email", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, biologi } = await publishedBiologi(tx, { withFisika: true });
      const { candidate } = await registerIn(tx, competitionId, biologi);
      const body = `Olimpiade Sains Nasional · Biologi: ${formatWib(BIOLOGI_DEADLINE, "longDateTime")}.`;

      await runJob({
        userId: candidate.id,
        categoryId: biologi,
        reminderKind: "submission_three_days",
        dueFor: BIOLOGI_DEADLINE,
      });

      expect(await inboxRowsOf(tx, candidate.id)).toEqual([
        { title: "Batas pengumpulan karya 3 hari lagi", body },
      ]);
      expect(emailSpy).toHaveBeenCalledTimes(1);
      expect(emailSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          toEmail: candidate.email,
          recipientId: candidate.id,
          subject: "Batas pengumpulan karya 3 hari lagi · Olimpiade Sains Nasional",
          body,
          institutionSlug: host.institutionSlug,
          competitionSlug: await slugOf(tx, competitionId),
        }),
      );
    });
  });

  it("the one day reminder carries its own title and subject", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologi(tx, { withFisika: true });
      const { candidate } = await registerIn(tx, competitionId, biologi);

      await runJob({
        userId: candidate.id,
        categoryId: biologi,
        reminderKind: "submission_one_day",
        dueFor: BIOLOGI_DEADLINE,
      });

      const rows = await inboxRowsOf(tx, candidate.id);
      expect(rows.map((row) => row.title)).toEqual(["Batas pengumpulan karya besok"]);
      expect(emailSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: "Batas pengumpulan karya besok · Olimpiade Sains Nasional",
        }),
      );
    });
  });

  it("the event start reminder says the competition starts tomorrow, with the time", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologi(tx, { withFisika: true });
      const { candidate } = await registerIn(tx, competitionId, biologi);

      await runJob({
        userId: candidate.id,
        categoryId: biologi,
        reminderKind: "event_start_one_day",
        dueFor: EVENT_START,
      });

      expect(await inboxRowsOf(tx, candidate.id)).toEqual([
        {
          title: "Lomba dimulai besok",
          body: `Olimpiade Sains Nasional · Biologi: ${formatWib(EVENT_START, "longDateTime")}.`,
        },
      ]);
      expect(emailSpy).toHaveBeenCalledWith(
        expect.objectContaining({ subject: "Lomba dimulai besok · Olimpiade Sains Nasional" }),
      );
    });
  });

  it("a date-only deadline shows its date without a time", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologi(tx, {
        withFisika: true,
        biologiDeadline: { date: dateAfter(24), time: null },
      });
      const { candidate } = await registerIn(tx, competitionId, biologi);
      const storedDeadline = await storedDeadlineOf(tx, biologi);

      await runJob({
        userId: candidate.id,
        categoryId: biologi,
        reminderKind: "submission_three_days",
        dueFor: storedDeadline,
      });

      const rows = await inboxRowsOf(tx, candidate.id);
      expect(rows.map((row) => row.body)).toEqual([
        `Olimpiade Sains Nasional · Biologi: ${formatWib(storedDeadline, "longDate")}.`,
      ]);
    });
  });

  it("a competition of one cabang names no cabang", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologi(tx, { withFisika: false });
      const { candidate } = await registerIn(tx, competitionId, biologi);

      await runJob({
        userId: candidate.id,
        categoryId: biologi,
        reminderKind: "submission_three_days",
        dueFor: BIOLOGI_DEADLINE,
      });

      const rows = await inboxRowsOf(tx, candidate.id);
      expect(rows.map((row) => row.body)).toEqual([
        `Olimpiade Sains Nasional: ${formatWib(BIOLOGI_DEADLINE, "longDateTime")}.`,
      ]);
    });
  });

  it("a registrant who cancelled after the claim is told nothing", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologi(tx, { withFisika: true });
      const { candidate, registrationId } = await registerIn(tx, competitionId, biologi);
      const cancelled = await cancelRegistrationViaRoute(
        tx,
        candidate.id,
        competitionId,
        registrationId,
      );
      expect(cancelled.status).toBe(200);

      await runJob({
        userId: candidate.id,
        categoryId: biologi,
        reminderKind: "submission_three_days",
        dueFor: BIOLOGI_DEADLINE,
      });

      expect(await inboxRowsOf(tx, candidate.id)).toEqual([]);
      expect(emailSpy).not.toHaveBeenCalled();
    });
  });

  it("a competition frozen after the claim tells nothing", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologi(tx, { withFisika: true });
      const { candidate } = await registerIn(tx, competitionId, biologi);
      // Planted: no freeze path runs in this harness, and the table checks that both columns are set.
      await tx
        .update(competitions)
        .set({ frozenAt: new Date(), frozenReason: "pemeriksaan" })
        .where(eq(competitions.id, competitionId));

      await runJob({
        userId: candidate.id,
        categoryId: biologi,
        reminderKind: "submission_three_days",
        dueFor: BIOLOGI_DEADLINE,
      });

      expect(await inboxRowsOf(tx, candidate.id)).toEqual([]);
      expect(emailSpy).not.toHaveBeenCalled();
    });
  });

  it("a retry after an email failure writes no second inbox row and sends the email again", async () => {
    await inRollback(async (tx) => {
      const { competitionId, biologi } = await publishedBiologi(tx, { withFisika: true });
      const { candidate } = await registerIn(tx, competitionId, biologi);
      emailSpy.mockRejectedValueOnce(new Error("provider down"));
      const reminder = {
        userId: candidate.id,
        categoryId: biologi,
        reminderKind: "submission_three_days" as const,
        dueFor: BIOLOGI_DEADLINE,
      };

      await expect(runJob(reminder)).rejects.toThrow("provider down");
      expect(await inboxRowsOf(tx, candidate.id)).toHaveLength(1);

      await expect(runJob(reminder)).resolves.toBeUndefined();
      expect(await inboxRowsOf(tx, candidate.id)).toHaveLength(1);
      expect(emailSpy).toHaveBeenCalledTimes(2);
    });
  });
});
