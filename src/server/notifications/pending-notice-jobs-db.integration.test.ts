// @vitest-environment node
//
// THE TWO NOTICE JOBS THE SWEEP ENQUEUES, AGAINST A REAL POSTGRES.
//
// A published competition is built through createCompetitionDraft, the categories route and the
// publish route. Candidates register and cancel through the registration routes. The jobs run
// directly against the test transaction. A row is inserted directly only where no production path is
// run: the staff membership of the organizer, because no invitation is sent here.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, asc, eq, inArray } from "drizzle-orm";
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
  notifications,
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

// Every export of the email module is a spy that resolves, so a test can tell which one a job called.
vi.mock("@/server/notifications/notification-email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/notifications/notification-email")>();
  return Object.fromEntries(
    Object.keys(actual).map((name) => [name, vi.fn(async () => undefined)]),
  );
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
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import * as notificationEmail from "@/server/notifications/notification-email";
import { sendCompetitionEditedEmail } from "@/server/notifications/notification-email";
import {
  processCompetitionEditedJob,
  type CompetitionEditedJob,
} from "@/server/async/jobs/competition-edited";
import {
  processOrganizerActivityJob,
  type OrganizerActivityJob,
} from "@/server/async/jobs/organizer-activity";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  vi.mocked(sendCompetitionEditedEmail).mockReset();
  vi.mocked(sendCompetitionEditedEmail).mockResolvedValue(undefined);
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

// A run that repeats must find the rows of its first run. The database stamps a row with the start
// of the test's transaction, so an epoch of the test's own "now" could fall after that stamp. An epoch
// one minute back keeps every row the test writes at or after it.
const freshEpoch = (): number => Date.now() - 60_000;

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
      email: `pendingjobs_${label}_${id}@example.test`,
      username: `pendingjobs_${label}_${id}`,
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
      slug: `pendingjobs-inst-${id}`,
      institutionType: "company",
      displayName: `Penyelenggara Jobs ${id}`,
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
  const email = `pendingjobs_${label}_${id}@example.test`.toLowerCase();
  const username = `pendingjobs_${label}_${id}`.toLowerCase();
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

type Published = { host: Host; competitionId: string; cabangIds: string[] };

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
    host,
    competitionId,
    cabangIds: titles.map((title) => saved.find((cabang) => cabang.title === title)!.id),
  };
};

type Registered = { candidate: Candidate; registrationId: string };

const registerIndividual = async (
  tx: Database,
  competitionId: string,
  categoryId: string,
  label: string,
): Promise<Registered> => {
  const candidate = await seedCandidate(tx, label);
  const answer = await registerViaRoute(tx, candidate.id, competitionId, { categoryId });
  expect(answer.status).toBe(201);
  const registrationId = (answer.body.registration as { id: string }).id;
  return { candidate, registrationId };
};

// ── Jobs and readers ─────────────────────────────────────────────────────────────────────────

const runEditedJob = (tx: Database, data: Record<string, unknown>): Promise<void> => {
  routeState.transaction = tx;
  return processCompetitionEditedJob({ id: "job_edit", data } as unknown as CompetitionEditedJob);
};

const runActivityJob = (tx: Database, data: Record<string, unknown>): Promise<void> => {
  routeState.transaction = tx;
  return processOrganizerActivityJob({
    id: "job_activity",
    data,
  } as unknown as OrganizerActivityJob);
};

const inboxOf = (tx: Database, userIds: string[], type: string) =>
  tx
    .select({
      userId: notifications.userId,
      title: notifications.title,
      body: notifications.body,
    })
    .from(notifications)
    .where(and(inArray(notifications.userId, userIds), eq(notifications.type, type)))
    .orderBy(asc(notifications.userId));

const EDIT_TITLE = "Kompetisi diperbarui";
const EDIT_BODY_BIOLOGI =
  '"Olimpiade Sains Nasional" · Biologi diperbarui oleh penyelenggara. Bagian yang berubah: jadwal, deskripsi.';

// Biologi: a and b. Fisika: c. d registered in Biologi and cancelled.
const registrantsOfTwoCabang = async (tx: Database, published: Published) => {
  const [biologi, fisika] = published.cabangIds as [string, string];
  const a = await registerIndividual(tx, published.competitionId, biologi, "a");
  const b = await registerIndividual(tx, published.competitionId, biologi, "b");
  const c = await registerIndividual(tx, published.competitionId, fisika, "c");
  const d = await registerIndividual(tx, published.competitionId, biologi, "d");
  const cancelled = await cancelRegistrationViaRoute(
    tx,
    d.candidate.id,
    published.competitionId,
    d.registrationId,
  );
  expect(cancelled.status).toBe(200);
  return { biologi, fisika, a, b, c, d };
};

describe.skipIf(skipWithoutDatabase)("the edit notice job", () => {
  it("the edit job notifies the registrants of that cabang only", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const { biologi, a, b, c, d } = await registrantsOfTwoCabang(tx, published);

      await runEditedJob(tx, {
        competitionId: published.competitionId,
        categoryId: biologi,
        changedFields: ["registrationEndAt", "description"],
        epoch: freshEpoch(),
      });

      const everyone = [a, b, c, d].map((entry) => entry.candidate.id);
      expect(await inboxOf(tx, everyone, "competition_edited")).toEqual(
        [a, b]
          .map((entry) => ({
            userId: entry.candidate.id,
            title: EDIT_TITLE,
            body: EDIT_BODY_BIOLOGI,
          }))
          .sort((left, right) => left.userId.localeCompare(right.userId)),
      );
      const emailed = vi.mocked(sendCompetitionEditedEmail).mock.calls.map(([input]) => input);
      expect(emailed).toHaveLength(2);
      expect(emailed.map((input) => input.recipientId).sort()).toEqual(
        [a.candidate.id, b.candidate.id].sort(),
      );
      for (const input of emailed) {
        expect(input).toEqual(
          expect.objectContaining({
            competitionTitle: "Olimpiade Sains Nasional",
            changeCategories: ["jadwal", "deskripsi"],
          }),
        );
      }
    });
  });

  it("the edit job names no cabang for a competition of one cabang", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi"]);
      const [biologi] = published.cabangIds as [string];
      const a = await registerIndividual(tx, published.competitionId, biologi, "a");

      await runEditedJob(tx, {
        competitionId: published.competitionId,
        categoryId: biologi,
        changedFields: ["description"],
        epoch: freshEpoch(),
      });

      expect(await inboxOf(tx, [a.candidate.id], "competition_edited")).toEqual([
        {
          userId: a.candidate.id,
          title: EDIT_TITLE,
          body: '"Olimpiade Sains Nasional" diperbarui oleh penyelenggara. Bagian yang berubah: deskripsi.',
        },
      ]);
    });
  });

  it("a second run of the edit job writes no second row and sends no second email", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const { biologi, a, b } = await registrantsOfTwoCabang(tx, published);
      const data = {
        competitionId: published.competitionId,
        categoryId: biologi,
        changedFields: ["registrationEndAt", "description"],
        epoch: freshEpoch(),
      };

      await runEditedJob(tx, data);
      await runEditedJob(tx, data);

      const rows = await inboxOf(tx, [a.candidate.id, b.candidate.id], "competition_edited");
      expect(rows.map((row) => row.userId).sort()).toEqual([a.candidate.id, b.candidate.id].sort());
      expect(sendCompetitionEditedEmail).toHaveBeenCalledTimes(2);
    });
  });

  it("an email that fails for one registrant does not stop the others", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const { biologi, a, b } = await registrantsOfTwoCabang(tx, published);
      vi.mocked(sendCompetitionEditedEmail).mockImplementation(async (input) => {
        if (input.recipientId === a.candidate.id) throw new Error("mailbox refused");
      });

      await expect(
        runEditedJob(tx, {
          competitionId: published.competitionId,
          categoryId: biologi,
          changedFields: ["description"],
          epoch: freshEpoch(),
        }),
      ).resolves.toBeUndefined();

      const rows = await inboxOf(tx, [a.candidate.id, b.candidate.id], "competition_edited");
      expect(rows.map((row) => row.userId).sort()).toEqual([a.candidate.id, b.candidate.id].sort());
      const emailed = vi.mocked(sendCompetitionEditedEmail).mock.calls.map(([input]) => input);
      expect(emailed.map((input) => input.recipientId).sort()).toEqual(
        [a.candidate.id, b.candidate.id].sort(),
      );
    });
  });

  it("a job without a cabang ends without a notice", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const { a, b } = await registrantsOfTwoCabang(tx, published);

      await expect(
        runEditedJob(tx, {
          competitionId: published.competitionId,
          changedFields: ["description"],
          epoch: freshEpoch(),
        }),
      ).resolves.toBeUndefined();

      expect(await inboxOf(tx, [a.candidate.id, b.candidate.id], "competition_edited")).toEqual([]);
      expect(sendCompetitionEditedEmail).not.toHaveBeenCalled();
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the organizer activity job", () => {
  const ORGANIZER_BODY = '"Olimpiade Sains Nasional". Buka halaman peserta untuk melihatnya.';

  const emailSpiesCalled = (): string[] =>
    Object.entries(notificationEmail)
      .filter(([, value]) => vi.isMockFunction(value) && vi.mocked(value).mock.calls.length > 0)
      .map(([name]) => name);

  it("the organizer job notifies every owner and staff member of the institution and nobody else", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      // Stand-in: no invitation path is run, so the staff and member rows are planted.
      const staffId = await seedHostUser(tx, "staff");
      const memberId = await seedHostUser(tx, "member");
      await tx.insert(institutionMemberships).values([
        {
          institutionId: published.host.institutionId,
          userId: staffId,
          membershipRole: "institution_staff",
          status: "active",
        },
        {
          institutionId: published.host.institutionId,
          userId: memberId,
          membershipRole: "institution_member",
          status: "active",
        },
      ]);
      const otherHost = await seedHost(tx);
      const candidate = await seedCandidate(tx, "bystander");

      await runActivityJob(tx, {
        categoryId: biologi,
        activityKind: "registration",
        count: 3,
        epoch: freshEpoch(),
      });

      const everyone = [published.host.ownerId, staffId, memberId, otherHost.ownerId, candidate.id];
      expect(await inboxOf(tx, everyone, "organizer_activity")).toEqual(
        [published.host.ownerId, staffId]
          .map((userId) => ({
            userId,
            title: "Biologi: 3 pendaftar baru",
            body: ORGANIZER_BODY,
          }))
          .sort((left, right) => left.userId.localeCompare(right.userId)),
      );
      expect(emailSpiesCalled()).toEqual([]);
    });
  });

  it("the organizer title names the kind and, for one cabang, the competition", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      const ownerId = published.host.ownerId;
      const epoch = freshEpoch();

      await runActivityJob(tx, { categoryId: biologi, activityKind: "document", count: 1, epoch });
      await runActivityJob(tx, {
        categoryId: biologi,
        activityKind: "submission",
        count: 12,
        epoch: epoch + 1,
      });

      const single = await publishedWithCabang(tx, ["Biologi"]);
      const [onlyCabang] = single.cabangIds as [string];
      await runActivityJob(tx, {
        categoryId: onlyCabang,
        activityKind: "registration",
        count: 2,
        epoch: epoch + 2,
      });

      const ownerTitles = (await inboxOf(tx, [ownerId], "organizer_activity")).map(
        (row) => row.title,
      );
      const singleOwnerTitles = (
        await inboxOf(tx, [single.host.ownerId], "organizer_activity")
      ).map((row) => row.title);
      expect(ownerTitles.sort()).toEqual(["Biologi: 1 dokumen baru", "Biologi: 12 karya baru"]);
      expect(singleOwnerTitles).toEqual(["Olimpiade Sains Nasional: 2 pendaftar baru"]);
    });
  });

  it("a second run of the organizer job writes no second row", async () => {
    await inRollback(async (tx) => {
      const published = await publishedWithCabang(tx, ["Biologi", "Fisika"]);
      const [biologi] = published.cabangIds as [string, string];
      const data = {
        categoryId: biologi,
        activityKind: "registration",
        count: 3,
        epoch: freshEpoch(),
      };

      await runActivityJob(tx, data);
      await runActivityJob(tx, data);

      expect(await inboxOf(tx, [published.host.ownerId], "organizer_activity")).toHaveLength(1);
    });
  });
});
