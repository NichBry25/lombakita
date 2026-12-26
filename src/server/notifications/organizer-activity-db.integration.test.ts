// @vitest-environment node
//
// THE ORGANIZER ACTIVITY COUNTS, THROUGH THE REAL ROUTES AND SERVICES, AGAINST A REAL POSTGRES.
//
// A published competition is built through createCompetitionDraft, the categories route and the
// publish route. Candidates register, teams form and submit, members join, documents are requested,
// uploaded and finalized, and work files are submitted through the routes and the services their
// routes call. Every test runs inside a transaction that is always rolled back.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, asc, eq } from "drizzle-orm";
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

const counterControl = vi.hoisted(() => ({ fail: false }));

const enqueueSpies = vi.hoisted(() => ({
  enqueueOrganizerActivity: vi.fn(),
}));

// Object storage has no bucket here. The presign is a spy, the head answers a size, and the header
// bytes answer the type the stored key's folder holds: a JPEG for a document, a PDF for an entry.
const storage = vi.hoisted(() => ({
  presign: vi.fn(async (key: string) => `https://r2.test/${key}`),
  jpegHead: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
  pdfHead: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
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

// The counter runs the real code. While counterControl.fail is set it is handed a database whose
// reads and writes refuse, which is how a counter that fails is built without touching production code.
vi.mock("@/server/notifications/organizer-activity-batch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/notifications/organizer-activity-batch")>();
  const refusingDatabase = {
    select: () => {
      throw new Error("counter refused");
    },
    insert: () => {
      throw new Error("counter refused");
    },
  } as unknown as Database;
  return {
    ...actual,
    recordOrganizerActivityQuietly: (
      callerDatabase: Database,
      input: Parameters<typeof actual.recordOrganizerActivityQuietly>[1],
    ) =>
      actual.recordOrganizerActivityQuietly(
        counterControl.fail ? refusingDatabase : callerDatabase,
        input,
      ),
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

vi.mock("@/server/storage/r2.client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/storage/r2.client")>();
  return {
    ...actual,
    isR2Available: () => true,
    generatePresignedPutUrl: storage.presign,
    headObject: async () => ({ sizeBytes: 1024 }),
    readObjectHead: async (key: string) =>
      key.startsWith("submissions/") ? storage.pdfHead : storage.jpegHead,
    listObjects: async () => [],
    deleteObject: async () => undefined,
  };
});

vi.mock("@/server/storage/upload-rate-limit", () => ({
  assertUploadUrlAllowed: async () => null,
}));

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
import { recordOrganizerActivity } from "@/server/notifications/organizer-activity-batch";
import { runPendingNoticeSweep } from "@/server/notifications/pending-notice-sweep";
import {
  createDocumentRequestsForRegistrations,
  finalizeRequestDocumentUpload,
  prepareRequestDocumentUpload,
} from "@/server/registration-documents/registration-document-service";
import {
  createOrReplaceSubmission,
  generateSubmissionUploadUrl,
} from "@/server/submissions/submission-service";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  counterControl.fail = false;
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
      email: `orgactivity_${label}_${id}@example.test`,
      username: `orgactivity_${label}_${id}`,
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
      slug: `orgactivity-inst-${id}`,
      institutionType: "company",
      displayName: `Penyelenggara Aktivitas ${id}`,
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
  const email = `orgactivity_${label}_${id}@example.test`.toLowerCase();
  const username = `orgactivity_${label}_${id}`.toLowerCase();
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

type Published = { host: Host; competitionId: string; biologi: string; fisika: string };

// A published competition of Biologi (individual) and Fisika. A team of 2 to 3 can enter Fisika, and
// a single candidate can too, because the production path refuses an individual entry in a cabang
// that takes teams only.
const publishedBiologiAndFisika = async (tx: Database): Promise<Published> => {
  const host = await seedHost(tx);
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const answer = await putCategories(tx, host.ownerId, competitionId, [
    {
      id: firstId,
      ...newCabang("Biologi", { registrationEnd: { date: dateAfter(10), time: null } }),
    },
    newCabang("Fisika", { mode: "both", minTeamSize: 2, maxTeamSize: 3 }),
  ]);
  expect(answer.status).toBe(200);
  const saved = answer.body.categories as StoredCabang[];
  const published = await publishAs(tx, host, competitionId);
  expect(published.status).toBe(200);
  const idOf = (title: string): string => saved.find((cabang) => cabang.title === title)!.id;
  return { host, competitionId, biologi: idOf("Biologi"), fisika: idOf("Fisika") };
};

// ── Entries ──────────────────────────────────────────────────────────────────────────────────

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

// A member who joins a team: invited by the captain and accepted by the invitee.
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

// A team of three formed and submitted through the routes, in the cabang named.
const submitTeamOfThree = async (
  tx: Database,
  competitionId: string,
  categoryId: string,
  name: string,
  label: string,
): Promise<void> => {
  const captain = await seedCandidate(tx, `${label}c`);
  const teamId = await createTeamOk(tx, captain, competitionId, categoryId, name);
  for (const memberLabel of [`${label}m`, `${label}n`]) {
    await joinOk(tx, captain, teamId, await seedCandidate(tx, memberLabel));
  }
  const submitted = await submitViaRoute(tx, captain.id, competitionId, teamId);
  expect(submitted.status).toBe(201);
};

const submitEntryFile = async (
  tx: Database,
  competitionId: string,
  entry: Registered,
  fileName: string,
): Promise<void> => {
  const entryAt = wibInstantOf(20, "11:00");
  const grant = await generateSubmissionUploadUrl(
    competitionId,
    entry.registrationId,
    entry.candidate.id,
    { fileName, sizeBytes: 1024 },
    tx,
    entryAt,
  );
  await createOrReplaceSubmission(
    competitionId,
    entry.registrationId,
    entry.candidate.id,
    { fileKey: grant.fileKey, fileName, fileSizeBytes: null },
    tx,
    entryAt,
  );
};

// ── Row readers ──────────────────────────────────────────────────────────────────────────────

const activityRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select({
      categoryId: pendingOrganizerActivity.categoryId,
      activityKind: pendingOrganizerActivity.activityKind,
      count: pendingOrganizerActivity.count,
      firstAt: pendingOrganizerActivity.firstAt,
      lastAt: pendingOrganizerActivity.lastAt,
    })
    .from(pendingOrganizerActivity)
    .innerJoin(
      competitionCategories,
      eq(competitionCategories.id, pendingOrganizerActivity.categoryId),
    )
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(pendingOrganizerActivity.categoryId), asc(pendingOrganizerActivity.activityKind));

const countsOf = async (tx: Database, competitionId: string) =>
  (await activityRowsOf(tx, competitionId)).map((row) => ({
    categoryId: row.categoryId,
    activityKind: row.activityKind,
    count: row.count,
  }));

describe.skipIf(skipWithoutDatabase)("the organizer activity counts", () => {
  it("a new individual registration counts one registration for its cabang", async () => {
    await inRollback(async (tx) => {
      const published = await publishedBiologiAndFisika(tx);
      await registerIndividual(tx, published.competitionId, published.biologi, "a");
      await registerIndividual(tx, published.competitionId, published.biologi, "b");
      await registerIndividual(tx, published.competitionId, published.fisika, "c");

      expect(await countsOf(tx, published.competitionId)).toEqual(
        [
          { categoryId: published.biologi, activityKind: "registration", count: 2 },
          { categoryId: published.fisika, activityKind: "registration", count: 1 },
        ].sort((left, right) => left.categoryId.localeCompare(right.categoryId)),
      );
    });
  });

  it("a submitted team counts once, however many members", async () => {
    await inRollback(async (tx) => {
      const published = await publishedBiologiAndFisika(tx);

      await submitTeamOfThree(
        tx,
        published.competitionId,
        published.fisika,
        "Tim Garuda",
        "garuda",
      );

      expect(await countsOf(tx, published.competitionId)).toEqual([
        { categoryId: published.fisika, activityKind: "registration", count: 1 },
      ]);
    });
  });

  it("a member who joins a submitted team counts once more", async () => {
    await inRollback(async (tx) => {
      const published = await publishedBiologiAndFisika(tx);
      const captain = await seedCandidate(tx, "captain");
      const teamId = await createTeamOk(
        tx,
        captain,
        published.competitionId,
        published.fisika,
        "Tim Rajawali",
      );
      await joinOk(tx, captain, teamId, await seedCandidate(tx, "member"));
      const submitted = await submitViaRoute(tx, captain.id, published.competitionId, teamId);
      expect(submitted.status).toBe(201);

      await joinOk(tx, captain, teamId, await seedCandidate(tx, "latecomer"));

      expect(await countsOf(tx, published.competitionId)).toEqual([
        { categoryId: published.fisika, activityKind: "registration", count: 2 },
      ]);
    });
  });

  it("a document counts at finalize and not at prepare", async () => {
    await inRollback(async (tx) => {
      const published = await publishedBiologiAndFisika(tx);
      const registered = await registerIndividual(
        tx,
        published.competitionId,
        published.biologi,
        "doc",
      );
      const requested = await createDocumentRequestsForRegistrations(
        published.host.institutionId,
        published.competitionId,
        published.host.ownerId,
        [registered.registrationId],
        { title: "Kartu pelajar", instructions: null, dueAt: wibInstantOf(19, "10:00") },
        tx,
      );
      const requestId = requested.created[0]!.requestId;
      const file = {
        originalFileName: "kartu.jpg",
        contentType: "image/jpeg",
        fileSizeBytes: 100,
      };

      const grant = await prepareRequestDocumentUpload(
        registered.candidate.id,
        requestId,
        file,
        tx,
      );

      const afterPrepare = await countsOf(tx, published.competitionId);
      expect(afterPrepare.filter((row) => row.activityKind === "document")).toEqual([]);

      await finalizeRequestDocumentUpload(
        registered.candidate.id,
        requestId,
        { r2Key: grant.r2Key, originalFileName: "kartu.jpg" },
        tx,
      );

      const afterFinalize = await countsOf(tx, published.competitionId);
      expect(afterFinalize.filter((row) => row.activityKind === "document")).toEqual([
        { categoryId: published.biologi, activityKind: "document", count: 1 },
      ]);
    });
  });

  it("a submission counts and a replacement counts again", async () => {
    await inRollback(async (tx) => {
      const published = await publishedBiologiAndFisika(tx);
      const registered = await registerIndividual(
        tx,
        published.competitionId,
        published.biologi,
        "karya",
      );

      await submitEntryFile(tx, published.competitionId, registered, "karya.pdf");
      await submitEntryFile(tx, published.competitionId, registered, "karya-baru.pdf");

      const counts = await countsOf(tx, published.competitionId);
      expect(counts.filter((row) => row.activityKind === "submission")).toEqual([
        { categoryId: published.biologi, activityKind: "submission", count: 2 },
      ]);
    });
  });

  it("a counter that fails does not undo the registration", async () => {
    await inRollback(async (tx) => {
      const published = await publishedBiologiAndFisika(tx);
      const candidate = await seedCandidate(tx, "failing");
      counterControl.fail = true;

      const answer = await registerViaRoute(tx, candidate.id, published.competitionId, {
        categoryId: published.biologi,
      });

      counterControl.fail = false;
      expect(answer.status).toBe(201);
      const registrations = await tx
        .select({ id: competitionRegistrations.id })
        .from(competitionRegistrations)
        .where(eq(competitionRegistrations.studentId, candidate.id));
      expect(registrations).toHaveLength(1);
      expect(await countsOf(tx, published.competitionId)).toEqual([]);
    });
  });

  it("the counter adds, keeps the first time and takes the clock of its caller", async () => {
    await inRollback(async (tx) => {
      const published = await publishedBiologiAndFisika(tx);
      const registered = await registerIndividual(
        tx,
        published.competitionId,
        published.biologi,
        "clock",
      );
      const [afterRoute] = await activityRowsOf(tx, published.competitionId);

      await recordOrganizerActivity(
        tx,
        { registrationId: registered.registrationId, activityKind: "registration" },
        new Date("2026-12-10T03:00:00.000Z"),
      );
      await recordOrganizerActivity(
        tx,
        { registrationId: registered.registrationId, activityKind: "registration" },
        new Date("2026-12-10T03:07:00.000Z"),
      );

      const rows = await activityRowsOf(tx, published.competitionId);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.count).toBe(3);
      expect(rows[0]!.firstAt).toEqual(afterRoute!.firstAt);
      expect(rows[0]!.lastAt).toEqual(new Date("2026-12-10T03:07:00.000Z"));
    });
  });

  it("a counted registration is claimed by the sweep ten minutes later and sent once", async () => {
    await inRollback(async (tx) => {
      const published = await publishedBiologiAndFisika(tx);
      for (const label of ["a", "b", "c"]) {
        await registerIndividual(tx, published.competitionId, published.biologi, label);
      }
      const [row] = await activityRowsOf(tx, published.competitionId);

      await runPendingNoticeSweep(new Date(Date.now() + 11 * 60 * 1000), tx);

      // Rows of other tests may be claimed in the same transaction, so only this cabang counts.
      const jobs = enqueueSpies.enqueueOrganizerActivity.mock.calls
        .map(([job]) => job as { categoryId: string })
        .filter((job) => job.categoryId === published.biologi);
      expect(jobs).toEqual([
        {
          categoryId: published.biologi,
          activityKind: "registration",
          count: 3,
          epoch: row!.lastAt.getTime(),
        },
      ]);
      expect(await activityRowsOf(tx, published.competitionId)).toEqual([]);
    });
  });
});
