// @vitest-environment node
//
// THE SWEEP OF THE PENDING NOTICE TABLES, AGAINST A REAL POSTGRES.
//
// A published competition is built through createCompetitionDraft, the categories route and the
// publish route. An edit row is written by the real recordCabangEditNotices with an explicit clock.
// An activity row is inserted directly, because waiting ten minutes for a count to go quiet has no
// production path; the counting itself is proven in organizer-activity-db.integration.test.ts. Rows
// of other tests may be claimed inside a test's transaction, so every assertion reads the enqueue
// calls filtered by this test's own cabang and its own rows.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, asc, eq, inArray } from "drizzle-orm";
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
  pendingCabangEditNotices,
  pendingOrganizerActivity,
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
  enqueueOrganizerActivity: vi.fn(),
}));

// This process has no queue, so every enqueue is a spy that resolves.
vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues, ...enqueueSpies };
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
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { recordCabangEditNotices } from "@/server/competitions/cabang-edit-notice-batch";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { runPendingNoticeSweep } from "@/server/notifications/pending-notice-sweep";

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
const MINUTE_MS = 60 * 1000;

// ── Dates ────────────────────────────────────────────────────────────────────────────────────
// Every date is counted from one WIB day 90 days ahead, so the suite never runs past its own dates.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_DATE = new Date(Date.now() + 90 * DAY_MS + WIB_OFFSET_MS).toISOString().slice(0, 10);

const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${dateAfter(days)}T${time}:00+07:00`);

// The clock of the sweep tests, and a time a span after it.
const T0 = new Date("2026-12-10T03:00:00.000Z");
const after = (span: number): Date => new Date(T0.getTime() + span);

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
      email: `pendingsweep_${label}_${id}@example.test`,
      username: `pendingsweep_${label}_${id}`,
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
      slug: `pendingsweep-inst-${id}`,
      institutionType: "company",
      displayName: `Penyelenggara Sweep ${id}`,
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

type Published = { competitionId: string; cabangIds: string[] };

// A published competition with one free individual cabang per title, built through the routes.
const publishedWithCabang = async (tx: Database, titles: string[]): Promise<Published> => {
  const host = await seedHost(tx);
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const requests = titles.map((title, index) =>
    index === 0
      ? {
          id: firstId,
          ...newCabang(title, { registrationEnd: { date: dateAfter(10), time: null } }),
        }
      : newCabang(title),
  );
  const answer = await putCategories(tx, host.ownerId, competitionId, requests);
  expect(answer.status).toBe(200);
  const saved = answer.body.categories as StoredCabang[];
  const published = await publishAs(tx, host, competitionId);
  expect(published.status).toBe(200);
  return {
    competitionId,
    cabangIds: titles.map((title) => saved.find((cabang) => cabang.title === title)!.id),
  };
};

// ── Pending rows ─────────────────────────────────────────────────────────────────────────────

const writeEditRow = (
  tx: Database,
  published: Published,
  cabangId: string,
  changedFields: string[],
  at: Date,
) =>
  recordCabangEditNotices(
    tx,
    { competitionId: published.competitionId, categoryId: cabangId, changedFields },
    at,
  );

const writeActivityRow = async (
  tx: Database,
  categoryId: string,
  activityKind: "registration" | "document" | "submission",
  firstAt: Date,
  lastAt: Date,
  count = 3,
): Promise<void> => {
  await tx
    .insert(pendingOrganizerActivity)
    .values({ categoryId, activityKind, count, firstAt, lastAt });
};

const editRowsOf = (tx: Database, categoryIds: string[]) =>
  tx
    .select({
      categoryId: pendingCabangEditNotices.categoryId,
      changedFields: pendingCabangEditNotices.changedFields,
    })
    .from(pendingCabangEditNotices)
    .where(inArray(pendingCabangEditNotices.categoryId, categoryIds))
    .orderBy(asc(pendingCabangEditNotices.categoryId));

const activityRowsOf = (tx: Database, categoryIds: string[]) =>
  tx
    .select({
      categoryId: pendingOrganizerActivity.categoryId,
      activityKind: pendingOrganizerActivity.activityKind,
      count: pendingOrganizerActivity.count,
    })
    .from(pendingOrganizerActivity)
    .where(inArray(pendingOrganizerActivity.categoryId, categoryIds))
    .orderBy(asc(pendingOrganizerActivity.categoryId), asc(pendingOrganizerActivity.activityKind));

type EditJob = {
  competitionId: string;
  categoryId: string;
  changedFields: string[];
  epoch: number;
};
type ActivityJob = { categoryId: string; activityKind: string; count: number; epoch: number };

const editJobsOf = (categoryIds: string[]): EditJob[] =>
  enqueueSpies.enqueueCompetitionEdited.mock.calls
    .map(([job]) => job as EditJob)
    .filter((job) => categoryIds.includes(job.categoryId));

const activityJobsOf = (categoryIds: string[]): ActivityJob[] =>
  enqueueSpies.enqueueOrganizerActivity.mock.calls
    .map(([job]) => job as ActivityJob)
    .filter((job) => categoryIds.includes(job.categoryId));

describe.skipIf(skipWithoutDatabase)("the sweep of pending edit notices", () => {
  it("a batch waits out its quiet window", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      await writeEditRow(tx, published, biologi, ["description"], T0);

      await runPendingNoticeSweep(after(9 * MINUTE_MS + 59_000), tx);

      expect(editJobsOf([biologi])).toEqual([]);
      expect(await editRowsOf(tx, [biologi])).toHaveLength(1);

      await runPendingNoticeSweep(after(10 * MINUTE_MS), tx);

      expect(await editRowsOf(tx, [biologi])).toEqual([]);
      expect(editJobsOf([biologi])).toEqual([
        {
          competitionId: published.competitionId,
          categoryId: biologi,
          changedFields: ["description"],
          epoch: T0.getTime(),
        },
      ]);
    });
  });

  it("another edit inside the window moves the window", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      await writeEditRow(tx, published, biologi, ["description"], T0);
      await writeEditRow(tx, published, biologi, ["title"], after(8 * MINUTE_MS));

      await runPendingNoticeSweep(after(17 * MINUTE_MS + 59_000), tx);
      expect(editJobsOf([biologi])).toEqual([]);

      await runPendingNoticeSweep(after(18 * MINUTE_MS), tx);

      expect(editJobsOf([biologi])).toEqual([
        {
          competitionId: published.competitionId,
          categoryId: biologi,
          changedFields: ["description", "title"],
          epoch: after(8 * MINUTE_MS).getTime(),
        },
      ]);
    });
  });

  it("a batch is claimed 60 minutes after its first edit", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      await writeEditRow(tx, published, biologi, ["description"], T0);
      await writeEditRow(tx, published, biologi, ["title"], after(55 * MINUTE_MS));

      await runPendingNoticeSweep(after(59 * MINUTE_MS + 59_000), tx);
      expect(editJobsOf([biologi])).toEqual([]);

      await runPendingNoticeSweep(after(60 * MINUTE_MS), tx);

      expect(editJobsOf([biologi])).toEqual([
        {
          competitionId: published.competitionId,
          categoryId: biologi,
          changedFields: ["description", "title"],
          epoch: after(55 * MINUTE_MS).getTime(),
        },
      ]);
    });
  });

  it("a failed enqueue leaves the batch for the next sweep", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      await writeEditRow(tx, published, biologi, ["description"], T0);
      let failuresLeft = 1;
      enqueueSpies.enqueueCompetitionEdited.mockImplementation(async (job: EditJob) => {
        if (job.categoryId === biologi && failuresLeft > 0) {
          failuresLeft -= 1;
          throw new Error("queue down");
        }
        return {};
      });

      await runPendingNoticeSweep(after(10 * MINUTE_MS), tx);

      expect(await editRowsOf(tx, [biologi])).toEqual([
        { categoryId: biologi, changedFields: ["description"] },
      ]);

      await runPendingNoticeSweep(after(11 * MINUTE_MS), tx);

      expect(await editRowsOf(tx, [biologi])).toEqual([]);
      const jobs = editJobsOf([biologi]);
      expect(jobs).toHaveLength(2);
      expect(jobs[1]).toEqual(jobs[0]);
    });
  });

  it("a claimed batch is not claimed again", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      await writeEditRow(tx, published, biologi, ["description"], T0);

      await runPendingNoticeSweep(after(10 * MINUTE_MS), tx);
      await runPendingNoticeSweep(after(11 * MINUTE_MS), tx);

      expect(editJobsOf([biologi])).toHaveLength(1);
    });
  });

  it("one cabang's batch does not claim another's", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi, fisika] = published.cabangIds as [string, string];
      await writeEditRow(tx, published, biologi, ["description"], T0);
      await writeEditRow(tx, published, fisika, ["description"], after(5 * MINUTE_MS));

      await runPendingNoticeSweep(after(10 * MINUTE_MS), tx);

      expect(editJobsOf([biologi, fisika]).map((job) => job.categoryId)).toEqual([biologi]);
      expect(await editRowsOf(tx, [biologi, fisika])).toEqual([
        { categoryId: fisika, changedFields: ["description"] },
      ]);
    });
  });

  it("a sweep claims at most the number it is given, oldest first", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika", "Kimia"]);
      const [biologi, fisika, kimia] = published.cabangIds as [string, string, string];
      await writeEditRow(tx, published, biologi, ["description"], new Date("2020-01-01T00:00:00Z"));
      await writeEditRow(tx, published, fisika, ["description"], new Date("2020-01-01T00:01:00Z"));
      await writeEditRow(tx, published, kimia, ["description"], new Date("2020-01-01T00:02:00Z"));

      await runPendingNoticeSweep(T0, tx, 2);

      expect(editJobsOf([biologi, fisika, kimia]).map((job) => job.categoryId)).toEqual([
        biologi,
        fisika,
      ]);
      expect(await editRowsOf(tx, [biologi, fisika, kimia])).toEqual([
        { categoryId: kimia, changedFields: ["description"] },
      ]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the sweep of pending organizer activity", () => {
  it("a batch waits out its quiet window", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      await writeActivityRow(tx, biologi, "registration", T0, T0);

      await runPendingNoticeSweep(after(9 * MINUTE_MS + 59_000), tx);

      expect(activityJobsOf([biologi])).toEqual([]);
      expect(await activityRowsOf(tx, [biologi])).toHaveLength(1);

      await runPendingNoticeSweep(after(10 * MINUTE_MS), tx);

      expect(await activityRowsOf(tx, [biologi])).toEqual([]);
      expect(activityJobsOf([biologi])).toEqual([
        { categoryId: biologi, activityKind: "registration", count: 3, epoch: T0.getTime() },
      ]);
    });
  });

  it("another edit inside the window moves the window", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      await writeActivityRow(tx, biologi, "registration", T0, after(8 * MINUTE_MS));

      await runPendingNoticeSweep(after(17 * MINUTE_MS + 59_000), tx);
      expect(activityJobsOf([biologi])).toEqual([]);

      await runPendingNoticeSweep(after(18 * MINUTE_MS), tx);

      expect(activityJobsOf([biologi])).toEqual([
        {
          categoryId: biologi,
          activityKind: "registration",
          count: 3,
          epoch: after(8 * MINUTE_MS).getTime(),
        },
      ]);
    });
  });

  it("a batch is claimed 60 minutes after its first edit", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      await writeActivityRow(tx, biologi, "registration", T0, after(55 * MINUTE_MS));

      await runPendingNoticeSweep(after(59 * MINUTE_MS + 59_000), tx);
      expect(activityJobsOf([biologi])).toEqual([]);

      await runPendingNoticeSweep(after(60 * MINUTE_MS), tx);

      expect(activityJobsOf([biologi])).toEqual([
        {
          categoryId: biologi,
          activityKind: "registration",
          count: 3,
          epoch: after(55 * MINUTE_MS).getTime(),
        },
      ]);
    });
  });

  it("a failed enqueue leaves the batch for the next sweep", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      await writeActivityRow(tx, biologi, "registration", T0, T0);
      let failuresLeft = 1;
      enqueueSpies.enqueueOrganizerActivity.mockImplementation(async (job: ActivityJob) => {
        if (job.categoryId === biologi && failuresLeft > 0) {
          failuresLeft -= 1;
          throw new Error("queue down");
        }
        return {};
      });

      await runPendingNoticeSweep(after(10 * MINUTE_MS), tx);

      expect(await activityRowsOf(tx, [biologi])).toEqual([
        { categoryId: biologi, activityKind: "registration", count: 3 },
      ]);

      await runPendingNoticeSweep(after(11 * MINUTE_MS), tx);

      expect(await activityRowsOf(tx, [biologi])).toEqual([]);
      const jobs = activityJobsOf([biologi]);
      expect(jobs).toHaveLength(2);
      expect(jobs[1]).toEqual(jobs[0]);
    });
  });

  it("a claimed batch is not claimed again", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      await writeActivityRow(tx, biologi, "registration", T0, T0);

      await runPendingNoticeSweep(after(10 * MINUTE_MS), tx);
      await runPendingNoticeSweep(after(11 * MINUTE_MS), tx);

      expect(activityJobsOf([biologi])).toHaveLength(1);
    });
  });

  it("one cabang's batch does not claim another's", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      await writeActivityRow(tx, biologi, "registration", T0, T0);
      await writeActivityRow(tx, biologi, "document", after(5 * MINUTE_MS), after(5 * MINUTE_MS));

      await runPendingNoticeSweep(after(10 * MINUTE_MS), tx);

      expect(activityJobsOf([biologi]).map((job) => job.activityKind)).toEqual(["registration"]);
      expect(await activityRowsOf(tx, [biologi])).toEqual([
        { categoryId: biologi, activityKind: "document", count: 3 },
      ]);
    });
  });
});
