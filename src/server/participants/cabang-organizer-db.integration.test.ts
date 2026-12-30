// @vitest-environment node
//
// THE ORGANIZER READS ONE CABANG AT A TIME, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. Candidates register,
// teams form and submit, results are drafted and published, and a person cancels a registration
// through their routes. A transfer proof, a verdict, a document request and a submission go through
// the services their routes call. The counts, the participants list, the payment queue, the document
// lists and the three exports are read through the code the organizer's pages run. A row is planted
// directly only where no production path reaches it, and each such place says so. Every test runs
// inside a transaction that is always rolled back, so nothing it seeds survives it.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, eq, inArray, sql } from "drizzle-orm";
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
  userProfiles,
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

// Object storage has no bucket here. The presign is a spy, the head answers a size, and the header
// bytes answer the type the stored key's folder holds: a JPEG for a proof, a PDF for an entry.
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
  return { ...actual, ...spiedEnqueues };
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
    headObject: async () => ({ sizeBytes: 1024, lastModified: new Date() }),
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
import { DELETE as cancelRegistrationRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/[registrationId]/route";
import { POST as createTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/route";
import {
  DELETE as cancelTeamRoute,
  POST as submitTeamRoute,
} from "@/app/api/v1/competitions/[competitionId]/teams/[teamId]/registrations/route";
import { POST as acceptRoute } from "@/app/api/v1/me/invitations/team/[invitationId]/accept/route";
import { POST as inviteRoute } from "@/app/api/v1/teams/[teamId]/invitations/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { PUT as putResultRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/result/route";
import { POST as publishSingleResultRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/result/publish/route";
import { GET as registrantsExportRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/export/registrants/route";
import { GET as submissionsExportRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/export/submissions/route";
import { GET as resultsExportRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/export/results/route";
import { listCabangDashboardCards } from "@/server/competitions/cabang-dashboard-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { appendPaymentEvent } from "@/server/finance/payment-service";
import { mintManualExpiryEventKey } from "@/server/finance/idempotency-key";
import {
  generateManualProofUploadUrl,
  submitManualPaymentProof,
  verifyManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { loadOrganiserPaymentQueue } from "@/server/finance/organiser-payment-review";
import { listCompetitionParticipants } from "@/server/participants/participant-service";
import { removeParticipant } from "@/server/participants/participant-removal-service";
import { updateRegistrationReview } from "@/server/participants/review-service";
import {
  cancelDocumentRequest,
  createDocumentRequestsForRegistrations,
  finalizeRequestDocumentUpload,
  listDocumentRequestsForCompetition,
  listDocumentRequestTargets,
  listUnmetDocumentRegistrations,
  prepareRequestDocumentUpload,
  type DocumentRequestTarget,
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

const CATEGORY_REQUIRED_MESSAGE = "Pilih cabang lomba yang ingin diekspor.";
const CSV_BOM = "﻿";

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
      email: `cabangorg_${label}_${id}@example.test`,
      username: `cabangorg_${label}_${id}`,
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
      slug: `cabangorg-inst-${id}`,
      institutionType: "company",
      displayName: `Penyelenggara Cabang ${id}`,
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
  const email = `cabangorg_${label}_${id}@example.test`.toLowerCase();
  const username = `cabangorg_${label}_${id}`.toLowerCase();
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

// The owner publishes and acknowledges the fee disclosure of every wave of every paid cabang in the
// same request.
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

const cancelTeamViaRoute = async (
  tx: Database,
  captainId: string,
  competitionId: string,
  teamId: string,
): Promise<Answer> => {
  stageActor(tx, captainId);
  const response = await cancelTeamRoute(
    new Request(
      `https://lombakita.test/api/v1/competitions/${competitionId}/teams/${teamId}/registrations`,
      {
        method: "DELETE",
        headers: { "content-type": "application/json", "X-Expected-User-Id": captainId },
        body: JSON.stringify({ cancellationReason: "Berhalangan hadir" }),
      },
    ),
    { params: Promise.resolve({ competitionId, teamId }) },
  );
  return answerOf(response);
};

const resultUrlOf = (host: Host, competitionId: string, registrationId: string): string =>
  `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/registrations/${registrationId}/result`;

const draftResultViaRoute = async (
  tx: Database,
  host: Host,
  competitionId: string,
  registrationId: string,
  resultLabel: string,
): Promise<void> => {
  stageActor(tx, host.ownerId);
  const response = await putResultRoute(
    new Request(resultUrlOf(host, competitionId, registrationId), {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
      body: JSON.stringify({ resultLabel, resultNotes: null }),
    }),
    {
      params: Promise.resolve({
        institutionSlug: host.institutionSlug,
        competitionId,
        registrationId,
      }),
    },
  );
  const answer = await answerOf(response);
  expect(answer.status).toBe(200);
};

const publishSingleResultViaRoute = async (
  tx: Database,
  host: Host,
  competitionId: string,
  registrationId: string,
): Promise<void> => {
  stageActor(tx, host.ownerId);
  const response = await publishSingleResultRoute(
    new Request(`${resultUrlOf(host, competitionId, registrationId)}/publish`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
    }),
    {
      params: Promise.resolve({
        institutionSlug: host.institutionSlug,
        competitionId,
        registrationId,
      }),
    },
  );
  const answer = await answerOf(response);
  expect(answer.status).toBe(200);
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

const BIOLOGI_REQUEST = (firstId: string): CabangRequest => ({
  id: firstId,
  ...newCabang("Biologi", {
    registrationEnd: { date: dateAfter(10), time: null },
    minimumParticipantEntries: 3,
  }),
});

type PaidFourCabang = {
  competitionId: string;
  biologi: string;
  matematika: string;
  kimia: string;
  fisika: string;
};

// The four-cabang competition, published. Matematika charges Rp50.000 up to day 8 and Rp75.000
// after, Fisika charges Rp60.000, and Biologi and Kimia are free.
const publishedPaidFourCabang = async (tx: Database, host: Host): Promise<PaidFourCabang> => {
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

type SecondHostCabang = { host: Host; competitionId: string; biologi: string };

const publishedSecondHostCompetition = async (tx: Database): Promise<SecondHostCabang> => {
  const host = await seedHost(tx);
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const saved = await saveCabang(tx, host, competitionId, [BIOLOGI_REQUEST(firstId)]);
  const published = await publishAs(tx, host, competitionId);
  expect(published.status).toBe(200);
  return { host, competitionId, biologi: saved[0]!.id };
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

const paymentIdOfRegistration = async (tx: Database, registrationId: string): Promise<string> => {
  const [row] = await tx
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, registrationId));
  if (!row) throw new Error("No payment row");
  return row.id;
};

// ── The organizer fixture ────────────────────────────────────────────────────────────────────

type Registered = { candidate: Candidate; registrationId: string };

type TeamEntry = {
  teamId: string;
  captain: Candidate;
  members: Candidate[];
  rowIds: string[];
  captainRowId: string;
  rowIdOf: (candidate: Candidate) => string;
};

type Organizer = {
  host: Host;
  competitionId: string;
  cabang: PaidFourCabang;
  a: Registered;
  b: Registered;
  v: Registered;
  teamT: TeamEntry;
  teamU: TeamEntry;
};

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

// A team of three formed and submitted through the routes, in the cabang named.
const submitTeamOfThree = async (
  tx: Database,
  competitionId: string,
  categoryId: string,
  name: string,
  label: string,
): Promise<TeamEntry> => {
  const captain = await seedCandidate(tx, `${label}c`);
  const teamId = await createTeamOk(tx, captain, competitionId, categoryId, name);
  const members = [await seedCandidate(tx, `${label}m`), await seedCandidate(tx, `${label}n`)];
  for (const member of members) await joinOk(tx, captain, teamId, member);
  const submitted = await submitViaRoute(tx, captain.id, competitionId, teamId);
  expect(submitted.status).toBe(201);
  const rows = await registrationRowsOfTeam(tx, teamId);
  expect(rows).toHaveLength(3);
  const rowIdOf = (candidate: Candidate): string =>
    rows.find((row) => row.studentId === candidate.id)!.id;
  return {
    teamId,
    captain,
    members,
    rowIds: rows.map((row) => row.id),
    captainRowId: rowIdOf(captain),
    rowIdOf,
  };
};

// A draft result written and published through the result routes.
const publishResultOf = async (
  tx: Database,
  host: Host,
  competitionId: string,
  registrationId: string,
  resultLabel: string,
): Promise<void> => {
  await draftResultViaRoute(tx, host, competitionId, registrationId, resultLabel);
  await publishSingleResultViaRoute(tx, host, competitionId, registrationId);
};

const submitEntryFile = async (
  tx: Database,
  competitionId: string,
  entry: Registered,
): Promise<void> => {
  const entryAt = wibInstantOf(20, "11:00");
  const grant = await generateSubmissionUploadUrl(
    competitionId,
    entry.registrationId,
    entry.candidate.id,
    { fileName: "karya.pdf", sizeBytes: 1024 },
    tx,
    entryAt,
  );
  await createOrReplaceSubmission(
    competitionId,
    entry.registrationId,
    entry.candidate.id,
    { fileKey: grant.fileKey, fileName: "karya.pdf", fileSizeBytes: null },
    tx,
    entryAt,
  );
};

// The proof of a payment, filed by the payer.
const fileProofOf = async (
  tx: Database,
  payer: Candidate,
  registrationId: string,
): Promise<string> => {
  const paymentId = await paymentIdOfRegistration(tx, registrationId);
  const grant = await generateManualProofUploadUrl(
    paymentId,
    payer.id,
    { fileName: "bukti.jpg", sizeBytes: 2048 },
    tx,
  );
  const proof = await submitManualPaymentProof(
    {
      paymentId,
      submittedByUserId: payer.id,
      r2Key: grant.r2Key,
      originalFileName: "bukti.jpg",
    },
    tx,
  );
  return proof.id;
};

const buildOrganizer = async (tx: Database): Promise<Organizer> => {
  const host = await seedHost(tx);
  const cabang = await publishedPaidFourCabang(tx, host);
  const { competitionId } = cabang;

  // A: registered in Biologi with a name, a published result and a submission.
  const a = await registerIndividual(tx, competitionId, cabang.biologi, "andi");
  // Planted directly: no sign-up path runs here, and the name search reads this display name.
  await tx.insert(userProfiles).values({ userId: a.candidate.id, displayName: "Andi Wijaya" });
  await publishResultOf(tx, host, competitionId, a.registrationId, "Juara 1");
  await submitEntryFile(tx, competitionId, a);

  // B: registered in Biologi, then cancelled.
  const b = await registerIndividual(tx, competitionId, cabang.biologi, "budi");
  const cancelled = await cancelRegistrationViaRoute(
    tx,
    b.candidate.id,
    competitionId,
    b.registrationId,
  );
  expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);

  // T "Tim Garuda": no proof, and a document the host still asks for from one member.
  const teamT = await submitTeamOfThree(tx, competitionId, cabang.fisika, "Tim Garuda", "garuda");
  const requestedOfT = await createDocumentRequestsForRegistrations(
    host.institutionId,
    competitionId,
    host.ownerId,
    [teamT.rowIdOf(teamT.members[0]!)],
    { title: "Kartu pelajar", instructions: null, dueAt: wibInstantOf(19, "10:00") },
    tx,
  );
  expect(requestedOfT.created).toHaveLength(1);

  // U "Tim Rajawali": its proof is verified, and every request made of it is withdrawn.
  const teamU = await submitTeamOfThree(
    tx,
    competitionId,
    cabang.fisika,
    "Tim Rajawali",
    "rajawali",
  );
  const [paymentOfU] = await paymentsOfRegistrations(tx, [teamU.captainRowId]);
  expect(paymentOfU?.payerUserId).toBe(teamU.captain.id);
  const proofId = await fileProofOf(tx, teamU.captain, teamU.captainRowId);
  await verifyManualPaymentProof(host.institutionId, host.ownerId, proofId, tx);
  const requestedOfU = await createDocumentRequestsForRegistrations(
    host.institutionId,
    competitionId,
    host.ownerId,
    [teamU.rowIdOf(teamU.members[0]!)],
    { title: "Kartu pelajar", instructions: null, dueAt: wibInstantOf(19, "10:00") },
    tx,
  );
  expect(requestedOfU.created).toHaveLength(1);
  for (const request of requestedOfU.created) {
    await cancelDocumentRequest(host.institutionId, host.ownerId, request.requestId, tx);
  }

  // V: a proof left pending, and an expired event on its payment, which is not a payment.
  const v = await registerIndividual(tx, competitionId, cabang.matematika, "vina");
  await fileProofOf(tx, v.candidate, v.registrationId);
  const vPaymentId = await paymentIdOfRegistration(tx, v.registrationId);
  await appendPaymentEvent(
    { type: "system" },
    {
      paymentId: vPaymentId,
      eventType: "expired",
      occurredAt: new Date(Date.now() + 60_000),
      idempotencyKey: mintManualExpiryEventKey({ paymentId: vPaymentId }),
    },
    tx,
  );

  return { host, competitionId, cabang, a, b, v, teamT, teamU };
};

// ── Export routes ────────────────────────────────────────────────────────────────────────────

type ExportKind = "registrants" | "submissions" | "results";

const exportRoutes = {
  registrants: registrantsExportRoute,
  submissions: submissionsExportRoute,
  results: resultsExportRoute,
};

type ExportAnswer = {
  status: number;
  text: string;
  errorCode: string | null;
  contentDisposition: string | null;
};

const callExport = async (
  tx: Database,
  actorUserId: string,
  kind: ExportKind,
  host: Host,
  competitionId: string,
  categoryId?: string,
): Promise<ExportAnswer> => {
  stageActor(tx, actorUserId);
  const query = categoryId === undefined ? "" : `?categoryId=${categoryId}`;
  const response = await exportRoutes[kind](
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/export/${kind}${query}`,
      { method: "GET" },
    ),
    { params: Promise.resolve({ institutionSlug: host.institutionSlug, competitionId }) },
  );
  const text = await response.text();
  let errorCode: string | null = null;
  try {
    errorCode = (JSON.parse(text) as { error?: { code?: string } }).error?.code ?? null;
  } catch {
    errorCode = null;
  }
  return {
    status: response.status,
    text,
    errorCode,
    contentDisposition: response.headers.get("content-disposition"),
  };
};

const exportOf = async (
  tx: Database,
  organizer: Organizer,
  kind: ExportKind,
  categoryId: string,
): Promise<ExportAnswer> => {
  const answer = await callExport(
    tx,
    organizer.host.ownerId,
    kind,
    organizer.host,
    organizer.competitionId,
    categoryId,
  );
  expect(answer.status).toBe(200);
  return answer;
};

const linesOf = (answer: ExportAnswer): string[] => {
  // The response body decoder drops the byte order mark, so it is stripped only when it survived.
  const body = answer.text.startsWith(CSV_BOM) ? answer.text.slice(CSV_BOM.length) : answer.text;
  return body.split("\n");
};

const cellsOf = (line: string): string[] => line.split(",");

const expectRefusal = (answer: ExportAnswer, status: number, body: unknown): void => {
  expect(answer.status).toBe(status);
  expect(answer.errorCode).toBe((body as { error: { code: string } }).error.code);
  expect(JSON.parse(answer.text)).toEqual(body);
};

// ── Readers of the document tests ────────────────────────────────────────────────────────────

const askDocumentOf = async (
  tx: Database,
  organizer: Organizer,
  registrationId: string,
): Promise<string> => {
  const asked = await createDocumentRequestsForRegistrations(
    organizer.host.institutionId,
    organizer.competitionId,
    organizer.host.ownerId,
    [registrationId],
    { title: "Surat izin", instructions: null, dueAt: wibInstantOf(19, "10:00") },
    tx,
  );
  expect(asked.created).toHaveLength(1);
  return asked.created[0]!.requestId;
};

const missingIdsIn = async (
  tx: Database,
  organizer: Organizer,
  categoryId?: string,
): Promise<string[]> => {
  const listed = await listCompetitionParticipants(
    organizer.host.institutionId,
    organizer.host.ownerId,
    organizer.competitionId,
    { categoryId, documents: "missing" },
    tx,
  );
  return listed.participants.map((participant) => participant.registrationId);
};

const missingCountsOfCards = async (tx: Database, organizer: Organizer): Promise<number[]> => {
  const cards = await listCabangDashboardCards(organizer.competitionId, tx);
  return cards.map((card) => card.missingDocumentCount);
};

// The has_submission and document_status cells of the line of each registration named.
const registrantCellsOf = async (
  tx: Database,
  organizer: Organizer,
  categoryId: string,
  registrationIds: string[],
): Promise<string[][]> => {
  const answer = await exportOf(tx, organizer, "registrants", categoryId);
  const [header, ...dataLines] = linesOf(answer);
  const columns = cellsOf(header!);
  const submissionColumn = columns.indexOf("has_submission");
  const documentColumn = columns.indexOf("document_status");
  const rows = dataLines.map(cellsOf);
  return registrationIds.map((registrationId) => {
    const cells = rows.find((row) => row[0] === registrationId);
    expect(cells, registrationId).toBeDefined();
    return [cells![submissionColumn]!, cells![documentColumn]!];
  });
};

// The cells of each line of the submissions export of one cabang, without the header.
const submissionLinesOf = async (
  tx: Database,
  organizer: Organizer,
  categoryId: string,
): Promise<string[][]> => {
  const answer = await exportOf(tx, organizer, "submissions", categoryId);
  const [, ...dataLines] = linesOf(answer);
  return dataLines.map(cellsOf);
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("the organizer reads one cabang at a time", () => {
  it("D1 counts each cabang's entries as the minimum counts them", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);

      const cards = await listCabangDashboardCards(organizer.competitionId, tx);

      expect(cards.map((card) => card.title)).toEqual(["Biologi", "Matematika", "Kimia", "Fisika"]);
      expect(cards.map((card) => card.participationState)).toEqual([
        "not_configured",
        "not_configured",
        "not_configured",
        "not_configured",
      ]);
      const countsOf = (card: (typeof cards)[number]) => ({
        isPaid: card.isPaid,
        feeWaves: card.feeWaves,
        entrantCount: card.entrantCount,
        unpaidCount: card.unpaidCount,
        missingDocumentCount: card.missingDocumentCount,
        resultPublishedCount: card.resultPublishedCount,
      });
      expect(countsOf(cards[0]!)).toEqual({
        isPaid: false,
        feeWaves: [],
        entrantCount: 1,
        unpaidCount: null,
        missingDocumentCount: 0,
        resultPublishedCount: 1,
      });
      expect(countsOf(cards[1]!)).toEqual({
        isPaid: true,
        feeWaves: [
          { position: 0, amount: 50_000, endDate: dateAfter(8) },
          { position: 1, amount: 75_000, endDate: null },
        ],
        entrantCount: 1,
        unpaidCount: 1,
        missingDocumentCount: 0,
        resultPublishedCount: 0,
      });
      expect(countsOf(cards[2]!)).toEqual({
        isPaid: false,
        feeWaves: [],
        entrantCount: 0,
        unpaidCount: null,
        missingDocumentCount: 0,
        resultPublishedCount: 0,
      });
      expect(countsOf(cards[3]!)).toEqual({
        isPaid: true,
        feeWaves: [{ position: 0, amount: 60_000, endDate: null }],
        entrantCount: 2,
        unpaidCount: 1,
        missingDocumentCount: 1,
        resultPublishedCount: 0,
      });
    });
  });

  it("L1 lists only the cabang it names", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang } = organizer;

      const fisika = await listCompetitionParticipants(
        host.institutionId,
        host.ownerId,
        competitionId,
        { categoryId: cabang.fisika },
        tx,
      );
      expect(fisika.participants.map((participant) => participant.registrationId).sort()).toEqual(
        [organizer.teamT.captainRowId, organizer.teamU.captainRowId].sort(),
      );
      expect(fisika.counts.total).toBe(2);
      expect(fisika.counts.confirmed).toBe(2);

      const biologi = await listCompetitionParticipants(
        host.institutionId,
        host.ownerId,
        competitionId,
        { categoryId: cabang.biologi },
        tx,
      );
      expect(biologi.participants.map((participant) => participant.registrationId).sort()).toEqual(
        [organizer.a.registrationId, organizer.b.registrationId].sort(),
      );
      expect(biologi.counts.total).toBe(2);
      expect(biologi.counts.confirmed).toBe(1);
      expect(biologi.counts.cancelled).toBe(1);
    });
  });

  it("L1b counts a team once and an individual once in Total and in Dikonfirmasi", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const cabang = await publishedPaidFourCabang(tx, host);
      const { competitionId } = cabang;
      await registerIndividual(tx, competitionId, cabang.biologi, "tunggal");
      const captain = await seedCandidate(tx, "duoc");
      const teamId = await createTeamOk(tx, captain, competitionId, cabang.kimia, "Tim Berdua");
      await joinOk(tx, captain, teamId, await seedCandidate(tx, "duom"));
      const submitted = await submitViaRoute(tx, captain.id, competitionId, teamId);
      expect(submitted.status).toBe(201);
      expect(await registrationRowsOfTeam(tx, teamId)).toHaveLength(2);

      const everyEntry = await listCompetitionParticipants(
        host.institutionId,
        host.ownerId,
        competitionId,
        {},
        tx,
      );

      expect({ total: everyEntry.counts.total, confirmed: everyEntry.counts.confirmed }).toEqual({
        total: 2,
        confirmed: 2,
      });
    });
  });

  it("counts each cabang's entries once, a cancelled team of three as one", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang, teamT, teamU } = organizer;
      const sender = teamU.members[1]!;
      await submitEntryFile(tx, competitionId, {
        candidate: sender,
        registrationId: teamU.rowIdOf(sender),
      });
      const cancelled = await cancelTeamViaRoute(tx, teamT.captain.id, competitionId, teamT.teamId);
      expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);

      const countsIn = async (categoryId: string) => {
        const listed = await listCompetitionParticipants(
          host.institutionId,
          host.ownerId,
          competitionId,
          { categoryId },
          tx,
        );
        return listed.counts;
      };

      expect(await countsIn(cabang.biologi)).toEqual({
        total: 2,
        confirmed: 1,
        cancelled: 1,
        removed: 0,
        withSubmissions: 1,
      });
      expect(await countsIn(cabang.matematika)).toEqual({
        total: 1,
        confirmed: 1,
        cancelled: 0,
        removed: 0,
        withSubmissions: 0,
      });
      expect(await countsIn(cabang.kimia)).toEqual({
        total: 0,
        confirmed: 0,
        cancelled: 0,
        removed: 0,
        withSubmissions: 0,
      });
      expect(await countsIn(cabang.fisika)).toEqual({
        total: 2,
        confirmed: 1,
        cancelled: 1,
        removed: 0,
        withSubmissions: 1,
      });
    });
  });

  it("L2 filters a paid cabang by payment", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang } = organizer;
      const listFisika = (payment: "paid" | "unpaid") =>
        listCompetitionParticipants(
          host.institutionId,
          host.ownerId,
          competitionId,
          { categoryId: cabang.fisika, payment, cabangIsPaid: true },
          tx,
        );

      const unpaid = await listFisika("unpaid");
      expect(unpaid.participants.map((participant) => participant.registrationId)).toEqual([
        organizer.teamT.captainRowId,
      ]);
      expect(unpaid.participants[0]!.paymentState).toBe("unpaid");

      const paid = await listFisika("paid");
      expect(paid.participants.map((participant) => participant.registrationId)).toEqual([
        organizer.teamU.captainRowId,
      ]);
      expect(paid.participants[0]!.paymentState).toBe("paid");

      const matematika = await listCompetitionParticipants(
        host.institutionId,
        host.ownerId,
        competitionId,
        { categoryId: cabang.matematika, payment: "unpaid", cabangIsPaid: true },
        tx,
      );
      expect(matematika.participants.map((participant) => participant.registrationId)).toEqual([
        organizer.v.registrationId,
      ]);
    });
  });

  it("L3 filters entries missing a document", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);

      const missing = await listCompetitionParticipants(
        organizer.host.institutionId,
        organizer.host.ownerId,
        organizer.competitionId,
        { categoryId: organizer.cabang.fisika, documents: "missing" },
        tx,
      );

      expect(missing.participants.map((participant) => participant.registrationId)).toEqual([
        organizer.teamT.captainRowId,
      ]);
    });
  });

  it("a team that registered again is not missing a file for a request on its older row", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { competitionId, cabang, teamT } = organizer;
      expect(await missingIdsIn(tx, organizer, cabang.fisika)).toEqual([teamT.captainRowId]);
      const cancelled = await cancelTeamViaRoute(tx, teamT.captain.id, competitionId, teamT.teamId);
      expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
      const again = await submitViaRoute(tx, teamT.captain.id, competitionId, teamT.teamId);
      expect(again.status, JSON.stringify(again.body)).toBe(201);
      const rows = await registrationRowsOfTeam(tx, teamT.teamId);
      const liveIds = rows.filter((row) => row.status !== "cancelled").map((row) => row.id);
      expect(liveIds).toHaveLength(3);

      expect(await missingIdsIn(tx, organizer, cabang.fisika)).toEqual([]);
      expect(await missingCountsOfCards(tx, organizer)).toEqual([0, 0, 0, 0]);
      expect(await registrantCellsOf(tx, organizer, cabang.fisika, liveIds)).toEqual([
        ["false", "none"],
        ["false", "none"],
        ["false", "none"],
      ]);
    });
  });

  it("a cancelled entry is neither missing a file nor complete", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang, teamT } = organizer;
      const answered = await registerIndividual(tx, competitionId, cabang.biologi, "cici");
      const requestId = await askDocumentOf(tx, organizer, answered.registrationId);
      await cancelDocumentRequest(host.institutionId, host.ownerId, requestId, tx);
      expect(
        await registrantCellsOf(tx, organizer, cabang.biologi, [answered.registrationId]),
      ).toEqual([["false", "complete"]]);

      const personCancelled = await cancelRegistrationViaRoute(
        tx,
        answered.candidate.id,
        competitionId,
        answered.registrationId,
      );
      expect(personCancelled.status, JSON.stringify(personCancelled.body)).toBe(200);
      const teamCancelled = await cancelTeamViaRoute(
        tx,
        teamT.captain.id,
        competitionId,
        teamT.teamId,
      );
      expect(teamCancelled.status, JSON.stringify(teamCancelled.body)).toBe(200);

      expect(await missingIdsIn(tx, organizer)).toEqual([]);
      expect(await missingCountsOfCards(tx, organizer)).toEqual([0, 0, 0, 0]);
      expect(
        await registrantCellsOf(tx, organizer, cabang.biologi, [answered.registrationId]),
      ).toEqual([["false", "none"]]);
      expect(await registrantCellsOf(tx, organizer, cabang.fisika, teamT.rowIds)).toEqual([
        ["false", "none"],
        ["false", "none"],
        ["false", "none"],
      ]);
    });
  });

  it("a removed member's line says nothing on files", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang } = organizer;
      const team = await submitTeamOfThree(tx, competitionId, cabang.kimia, "Tim Elang", "elang");
      await askDocumentOf(tx, organizer, team.captainRowId);
      const removedRowId = team.rowIdOf(team.members[0]!);
      await removeParticipant(
        {
          actorUserId: host.ownerId,
          institutionId: host.institutionId,
          competitionId,
          registrationId: removedRowId,
          reason: "Data tidak sesuai ketentuan lomba.",
          confirmWholeTeam: false,
          newCaptainUserId: null,
          now: new Date(),
        },
        tx,
      );

      expect(await missingIdsIn(tx, organizer, cabang.kimia)).toEqual([team.captainRowId]);
      expect(
        await registrantCellsOf(tx, organizer, cabang.kimia, [removedRowId, team.captainRowId]),
      ).toEqual([
        ["false", "none"],
        ["false", "missing"],
      ]);
    });
  });

  it("an answered request on a live row stays complete", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang, teamT } = organizer;
      const member = teamT.members[0]!;
      const requests = await listDocumentRequestsForCompetition(
        host.institutionId,
        host.ownerId,
        competitionId,
        { registrationIds: [teamT.rowIdOf(member)] },
        tx,
      );
      const requestId = requests[0]!.id;
      const grant = await prepareRequestDocumentUpload(
        member.id,
        requestId,
        { originalFileName: "kartu.jpg", contentType: "image/jpeg", fileSizeBytes: 1024 },
        tx,
      );
      await finalizeRequestDocumentUpload(
        member.id,
        requestId,
        { r2Key: grant.r2Key, originalFileName: "kartu.jpg" },
        tx,
      );

      expect(await missingIdsIn(tx, organizer, cabang.fisika)).toEqual([]);
      expect(await missingCountsOfCards(tx, organizer)).toEqual([0, 0, 0, 0]);
      expect(await registrantCellsOf(tx, organizer, cabang.fisika, teamT.rowIds)).toEqual([
        ["false", "complete"],
        ["false", "complete"],
        ["false", "complete"],
      ]);
    });
  });

  it("L3b filters entries by the status the organizer set on them", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang } = organizer;
      const [membership] = await tx
        .select({ id: institutionMemberships.id })
        .from(institutionMemberships)
        .where(eq(institutionMemberships.userId, host.ownerId));
      await updateRegistrationReview(
        host.institutionId,
        competitionId,
        organizer.teamU.captainRowId,
        { internalReviewStatus: "shortlisted" },
        host.ownerId,
        membership!.id,
        tx,
      );

      const idsWith = async (
        reviewStatus: "all" | "shortlisted" | "pending_review" | "rejected",
      ) => {
        const listed = await listCompetitionParticipants(
          host.institutionId,
          host.ownerId,
          competitionId,
          { categoryId: cabang.fisika, reviewStatus },
          tx,
        );
        return listed.participants.map((participant) => participant.registrationId).sort();
      };

      expect(await idsWith("shortlisted")).toEqual([organizer.teamU.captainRowId]);
      expect(await idsWith("pending_review")).toEqual([organizer.teamT.captainRowId]);
      expect(await idsWith("rejected")).toEqual([]);
      expect(await idsWith("all")).toEqual(
        [organizer.teamT.captainRowId, organizer.teamU.captainRowId].sort(),
      );
    });
  });

  it("L4 searches by display name, username and team name", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang } = organizer;
      const search = async (categoryId: string, q: string): Promise<string[]> => {
        const result = await listCompetitionParticipants(
          host.institutionId,
          host.ownerId,
          competitionId,
          { categoryId, q },
          tx,
        );
        return result.participants.map((participant) => participant.registrationId);
      };

      expect(await search(cabang.fisika, "garuda")).toEqual([organizer.teamT.captainRowId]);
      expect(await search(cabang.biologi, "ANDI WIJAYA")).toEqual([organizer.a.registrationId]);
      expect(await search(cabang.biologi, organizer.b.candidate.username.toUpperCase())).toEqual([
        organizer.b.registrationId,
      ]);
      expect(await search(cabang.fisika, "Andi Wijaya")).toEqual([]);
    });
  });

  it("L5 lists nothing for a cabang of another competition", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const second = await publishedSecondHostCompetition(tx);

      const result = await listCompetitionParticipants(
        organizer.host.institutionId,
        organizer.host.ownerId,
        organizer.competitionId,
        { categoryId: second.biologi },
        tx,
      );

      expect(result.participants).toEqual([]);
      expect(result.counts.total).toBe(0);
    });
  });

  it("P1 queues the transfers of one cabang", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang } = organizer;

      const fisika = await loadOrganiserPaymentQueue(
        host.institutionId,
        competitionId,
        tx,
        cabang.fisika,
      );
      expect(fisika).toHaveLength(1);
      expect(fisika[0]!.payer.userId).toBe(organizer.teamU.captain.id);

      const matematika = await loadOrganiserPaymentQueue(
        host.institutionId,
        competitionId,
        tx,
        cabang.matematika,
      );
      expect(matematika).toHaveLength(1);
      expect(matematika[0]!.payer.userId).toBe(organizer.v.candidate.id);
    });
  });

  it("DC1 asks and lists documents of one cabang only", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang } = organizer;

      const targetsInFisika = await listDocumentRequestTargets(
        host.institutionId,
        host.ownerId,
        competitionId,
        tx,
        cabang.fisika,
      );
      const eligible = targetsInFisika.flatMap((target) => target.registrationIds);
      expect([...eligible].sort()).toEqual(
        [...organizer.teamT.rowIds, ...organizer.teamU.rowIds].sort(),
      );

      const inBiologi = await listDocumentRequestsForCompetition(
        host.institutionId,
        host.ownerId,
        competitionId,
        { categoryId: cabang.biologi },
        tx,
      );
      expect(inBiologi).toEqual([]);

      const inFisika = await listDocumentRequestsForCompetition(
        host.institutionId,
        host.ownerId,
        competitionId,
        { categoryId: cabang.fisika },
        tx,
      );
      const fisikaRowIds = new Set([...organizer.teamT.rowIds, ...organizer.teamU.rowIds]);
      expect(inFisika.length).toBeGreaterThan(0);
      for (const request of inFisika) expect(fisikaRowIds.has(request.registrationId)).toBe(true);

      const unmetInBiologi = await listUnmetDocumentRegistrations(
        host.institutionId,
        host.ownerId,
        competitionId,
        tx,
        cabang.biologi,
      );
      expect(unmetInBiologi).toEqual([]);

      const unmetInFisika = await listUnmetDocumentRegistrations(
        host.institutionId,
        host.ownerId,
        competitionId,
        tx,
        cabang.fisika,
      );
      expect(unmetInFisika).toHaveLength(1);
      expect(unmetInFisika[0]!.teamName).toBe("Tim Garuda");
    });
  });

  it("DC2 lists the Minta dokumen targets of one cabang, a team once as its captain's row", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang, a, v, teamT, teamU } = organizer;
      const sortedIds = (ids: string[]): string[] => [...ids].sort();
      const sortedByLabel = (targets: DocumentRequestTarget[]): DocumentRequestTarget[] =>
        [...targets]
          .sort((left, right) => left.label.localeCompare(right.label))
          .map((target) => ({ ...target, registrationIds: sortedIds(target.registrationIds) }));

      const inFisika = await listDocumentRequestTargets(
        host.institutionId,
        host.ownerId,
        competitionId,
        tx,
        cabang.fisika,
      );
      expect(sortedByLabel(inFisika)).toEqual([
        {
          registrationId: teamT.captainRowId,
          registrationIds: sortedIds(teamT.rowIds),
          label: "Tim Garuda",
          isTeam: true,
          unmet: true,
        },
        {
          registrationId: teamU.captainRowId,
          registrationIds: sortedIds(teamU.rowIds),
          label: "Tim Rajawali",
          isTeam: true,
          unmet: false,
        },
      ]);

      const inBiologi = await listDocumentRequestTargets(
        host.institutionId,
        host.ownerId,
        competitionId,
        tx,
        cabang.biologi,
      );
      expect(inBiologi).toEqual([
        {
          registrationId: a.registrationId,
          registrationIds: [a.registrationId],
          label: "Andi Wijaya",
          isTeam: false,
          unmet: false,
        },
      ]);

      const inMatematika = await listDocumentRequestTargets(
        host.institutionId,
        host.ownerId,
        competitionId,
        tx,
        cabang.matematika,
      );
      expect(inMatematika).toEqual([
        {
          registrationId: v.registrationId,
          registrationIds: [v.registrationId],
          label: v.candidate.username,
          isTeam: false,
          unmet: false,
        },
      ]);

      const everywhere = await listDocumentRequestTargets(
        host.institutionId,
        host.ownerId,
        competitionId,
        tx,
      );
      expect(everywhere).toHaveLength(4);
      expect(sortedIds(everywhere.flatMap((target) => target.registrationIds))).toEqual(
        sortedIds([...teamT.rowIds, ...teamU.rowIds, a.registrationId, v.registrationId]),
      );
    });
  });

  it("DC3 reads no target of another institution's competition", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang } = organizer;
      const second = await publishedSecondHostCompetition(tx);

      const otherInstitutionInCabang = await listDocumentRequestTargets(
        second.host.institutionId,
        second.host.ownerId,
        competitionId,
        tx,
        cabang.fisika,
      );
      expect(otherInstitutionInCabang).toEqual([]);

      const otherInstitutionWholeCompetition = await listDocumentRequestTargets(
        second.host.institutionId,
        second.host.ownerId,
        competitionId,
        tx,
      );
      expect(otherInstitutionWholeCompetition).toEqual([]);

      const ownInstitutionOtherCompetition = await listDocumentRequestTargets(
        host.institutionId,
        host.ownerId,
        second.competitionId,
        tx,
        second.biologi,
      );
      expect(ownInstitutionOtherCompetition).toEqual([]);
    });
  });

  it("DC4 reads no target of another competition of the same host", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang } = organizer;
      const otherCompetitionId = await createDraft(tx, host);
      const firstId = await firstCabangIdOf(tx, otherCompetitionId);
      const saved = await saveCabang(tx, host, otherCompetitionId, [BIOLOGI_REQUEST(firstId)]);
      const published = await publishAs(tx, host, otherCompetitionId);
      expect(published.status).toBe(200);
      const x = await registerIndividual(tx, otherCompetitionId, saved[0]!.id, "other");

      const reads = [
        await listDocumentRequestTargets(host.institutionId, host.ownerId, competitionId, tx),
        await listDocumentRequestTargets(
          host.institutionId,
          host.ownerId,
          competitionId,
          tx,
          cabang.biologi,
        ),
        await listDocumentRequestTargets(
          host.institutionId,
          host.ownerId,
          competitionId,
          tx,
          cabang.matematika,
        ),
        await listDocumentRequestTargets(
          host.institutionId,
          host.ownerId,
          competitionId,
          tx,
          cabang.kimia,
        ),
        await listDocumentRequestTargets(
          host.institutionId,
          host.ownerId,
          competitionId,
          tx,
          cabang.fisika,
        ),
      ];

      for (const targets of reads) {
        for (const target of targets) {
          expect(target.registrationId).not.toBe(x.registrationId);
          expect(target.registrationIds).not.toContain(x.registrationId);
        }
      }
    });
  });

  it("DC5 marks a target by its newest request", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang, v } = organizer;
      const dueAt = wibInstantOf(19, "10:00");
      const unmetOfV = async (): Promise<boolean | undefined> => {
        const targets = await listDocumentRequestTargets(
          host.institutionId,
          host.ownerId,
          competitionId,
          tx,
          cabang.matematika,
        );
        return targets.find((target) => target.registrationId === v.registrationId)?.unmet;
      };

      await createDocumentRequestsForRegistrations(
        host.institutionId,
        competitionId,
        host.ownerId,
        [v.registrationId],
        { title: "KTP", instructions: null, dueAt },
        tx,
      );
      expect(await unmetOfV()).toBe(true);

      // Planted: one transaction gives every row the same created_at.
      await tx
        .update(schema.competitionDocumentRequests)
        .set({ createdAt: sql`now() - interval '1 day'` })
        .where(eq(schema.competitionDocumentRequests.registrationId, v.registrationId));
      const second = await createDocumentRequestsForRegistrations(
        host.institutionId,
        competitionId,
        host.ownerId,
        [v.registrationId],
        { title: "Surat izin", instructions: null, dueAt },
        tx,
      );
      expect(second.created).toHaveLength(1);
      await cancelDocumentRequest(
        host.institutionId,
        host.ownerId,
        second.created[0]!.requestId,
        tx,
      );

      expect(await unmetOfV()).toBe(false);
    });
  });

  it("DC6 names a team by its first eligible row when its captain's row is cancelled", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { host, competitionId, cabang, teamT } = organizer;
      // Planted directly: a host's removal of a captain hands the captaincy over first, so it
      // never leaves the team's captain on a cancelled row.
      await tx
        .update(competitionRegistrations)
        .set({ status: "cancelled" })
        .where(eq(competitionRegistrations.id, teamT.captainRowId));

      const targets = await listDocumentRequestTargets(
        host.institutionId,
        host.ownerId,
        competitionId,
        tx,
        cabang.fisika,
      );

      expect(targets).toHaveLength(2);
      const garuda = targets.find((target) => target.label === "Tim Garuda");
      expect(garuda).toMatchObject({ isTeam: true, unmet: true });
      const eligibleRowIds = teamT.rowIds.filter((rowId) => rowId !== teamT.captainRowId);
      expect([...garuda!.registrationIds].sort()).toEqual([...eligibleRowIds].sort());
      expect(garuda!.registrationId).toBe(garuda!.registrationIds[0]);
      for (const target of targets) {
        expect(target.registrationId).not.toBe(teamT.captainRowId);
        expect(target.registrationIds).not.toContain(teamT.captainRowId);
      }
    });
  });

  it("X1 exports a cabang with its cabang, payment and document columns", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);

      const answer = await exportOf(tx, organizer, "registrants", organizer.cabang.fisika);

      const [header, ...dataLines] = linesOf(answer);
      expect(header!.endsWith("registered_at,category_title,payment_status,document_status")).toBe(
        true,
      );
      expect(dataLines).toHaveLength(6);
      const rows = dataLines.map(cellsOf);
      for (const cells of rows) expect(cells[10]).toBe("Fisika");
      const statusesOf = (rowIds: string[]): string[][] =>
        rows.filter((cells) => rowIds.includes(cells[0]!)).map((cells) => [cells[11]!, cells[12]!]);
      expect(statusesOf(organizer.teamT.rowIds)).toEqual([
        ["unpaid", "missing"],
        ["unpaid", "missing"],
        ["unpaid", "missing"],
      ]);
      expect(statusesOf(organizer.teamU.rowIds)).toEqual([
        ["paid", "complete"],
        ["paid", "complete"],
        ["paid", "complete"],
      ]);
      expect(
        answer.contentDisposition?.includes(
          `filename="registrants-${organizer.competitionId}-cabang-4-`,
        ),
      ).toBe(true);
    });
  });

  it("X2 exports a person who registered again once, with the current registration", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const registeredAgain = await registerViaRoute(
        tx,
        organizer.b.candidate.id,
        organizer.competitionId,
        { categoryId: organizer.cabang.biologi },
      );
      expect(registeredAgain.status).toBe(201);
      const newRegistrationId = (registeredAgain.body.registration as { id: string }).id;

      const answer = await exportOf(tx, organizer, "registrants", organizer.cabang.biologi);

      const [, ...dataLines] = linesOf(answer);
      expect(dataLines).toHaveLength(2);
      const rows = dataLines.map(cellsOf);
      const rowOfB = rows.find((cells) => cells[0] === newRegistrationId);
      expect(rowOfB?.[6]).toBe("confirmed");
      expect(rows.some((cells) => cells[0] === organizer.b.registrationId)).toBe(false);
      expect(rows.some((cells) => cells[0] === organizer.a.registrationId)).toBe(true);
    });
  });

  it("X3 refuses an export that names no cabang of several, or a cabang of another competition", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const second = await publishedSecondHostCompetition(tx);
      const kinds: ExportKind[] = ["registrants", "submissions", "results"];

      for (const kind of kinds) {
        const withoutCabang = await callExport(
          tx,
          organizer.host.ownerId,
          kind,
          organizer.host,
          organizer.competitionId,
        );
        expectRefusal(withoutCabang, 422, {
          error: { code: "export_category_required", message: CATEGORY_REQUIRED_MESSAGE },
        });

        const foreignCabang = await callExport(
          tx,
          organizer.host.ownerId,
          kind,
          organizer.host,
          organizer.competitionId,
          second.biologi,
        );
        expectRefusal(foreignCabang, 404, { error: { code: "not_found" } });
      }
    });
  });

  it("X7 refuses an export of another workspace's competition before it reads the cabang", async () => {
    await inRollback(async (tx) => {
      const first = await seedHost(tx);
      const secondHost = await seedHost(tx);
      const other = await publishedPaidFourCabang(tx, secondHost);
      const kinds: ExportKind[] = ["registrants", "submissions", "results"];

      for (const kind of kinds) {
        const withoutCabang = await callExport(tx, first.ownerId, kind, first, other.competitionId);
        expectRefusal(withoutCabang, 404, { error: { code: "not_found" } });

        const withCabang = await callExport(
          tx,
          first.ownerId,
          kind,
          first,
          other.competitionId,
          other.biologi,
        );
        expectRefusal(withCabang, 404, { error: { code: "not_found" } });
      }
    });
  });

  it("X4 exports the results of one cabang", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);

      const inBiologi = await exportOf(tx, organizer, "results", organizer.cabang.biologi);
      const [, ...biologiLines] = linesOf(inBiologi);
      expect(biologiLines).toHaveLength(1);
      expect(cellsOf(biologiLines[0]!)[0]).toBe(organizer.a.registrationId);
      expect(cellsOf(biologiLines[0]!)[1]).toBe("Biologi");

      const inFisika = await exportOf(tx, organizer, "results", organizer.cabang.fisika);
      expect(linesOf(inFisika)).toHaveLength(1);
    });
  });

  it("X5 the export of a one-cabang competition has no cabang column", async () => {
    await inRollback(async (tx) => {
      await buildOrganizer(tx);
      const second = await publishedSecondHostCompetition(tx);
      const w = await registerIndividual(tx, second.competitionId, second.biologi, "wati");

      const answer = await callExport(
        tx,
        second.host.ownerId,
        "registrants",
        second.host,
        second.competitionId,
      );

      expect(answer.status).toBe(200);
      expect(answer.contentDisposition?.includes("-cabang-1")).toBe(false);
      expect(
        answer.contentDisposition?.includes(`filename="registrants-${second.competitionId}-`),
      ).toBe(true);
      const [header, ...dataLines] = linesOf(answer);
      expect(header!.includes("category_title")).toBe(false);
      expect(header!.endsWith("registered_at,payment_status,document_status")).toBe(true);
      expect(dataLines).toHaveLength(1);
      const cells = cellsOf(dataLines[0]!);
      expect(cells).toHaveLength(cellsOf(header!).length);
      expect(cells[0]).toBe(w.registrationId);
      expect(cells.includes("Biologi")).toBe(false);
    });
  });

  it("a member's file stands once in the submissions export, on the captain's line", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { competitionId, cabang } = organizer;
      const team = await submitTeamOfThree(tx, competitionId, cabang.kimia, "Tim Elang", "elang");
      const sender = team.members[0]!;
      await submitEntryFile(tx, competitionId, {
        candidate: sender,
        registrationId: team.rowIdOf(sender),
      });

      const afterMember = await submissionLinesOf(tx, organizer, cabang.kimia);
      await submitEntryFile(tx, competitionId, {
        candidate: team.captain,
        registrationId: team.captainRowId,
      });
      const afterBoth = await submissionLinesOf(tx, organizer, cabang.kimia);

      for (const lines of [afterMember, afterBoth]) {
        expect(lines.map((cells) => [cells[0], cells[2], cells[3]])).toEqual([
          [team.captainRowId, team.captain.username, "karya.pdf"],
        ]);
      }
    });
  });

  it("each member's line says that the team has a submission", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { competitionId, cabang } = organizer;
      const team = await submitTeamOfThree(tx, competitionId, cabang.kimia, "Tim Elang", "elang");
      const sender = team.members[0]!;
      await submitEntryFile(tx, competitionId, {
        candidate: sender,
        registrationId: team.rowIdOf(sender),
      });

      expect(await registrantCellsOf(tx, organizer, cabang.kimia, team.rowIds)).toEqual([
        ["true", "none"],
        ["true", "none"],
        ["true", "none"],
      ]);
    });
  });

  it("an older registration of the same person has no line in the submissions export", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);
      const { competitionId, cabang } = organizer;
      const person = await registerIndividual(tx, competitionId, cabang.matematika, "cici");
      await submitEntryFile(tx, competitionId, person);
      const cancelled = await cancelRegistrationViaRoute(
        tx,
        person.candidate.id,
        competitionId,
        person.registrationId,
      );
      expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
      const again = await registerViaRoute(tx, person.candidate.id, competitionId, {
        categoryId: cabang.matematika,
      });
      expect(again.status, JSON.stringify(again.body)).toBe(201);
      const againId = (again.body.registration as { id: string }).id;

      expect(await submissionLinesOf(tx, organizer, cabang.matematika)).toEqual([]);
      await submitEntryFile(tx, competitionId, {
        candidate: person.candidate,
        registrationId: againId,
      });
      const lines = await submissionLinesOf(tx, organizer, cabang.matematika);
      expect(lines.map((cells) => cells[0])).toEqual([againId]);
    });
  });

  it("X6 exports the submissions of one cabang", async () => {
    await inRollback(async (tx) => {
      const organizer = await buildOrganizer(tx);

      const inBiologi = await exportOf(tx, organizer, "submissions", organizer.cabang.biologi);
      const [, ...biologiLines] = linesOf(inBiologi);
      expect(biologiLines).toHaveLength(1);
      expect(cellsOf(biologiLines[0]!)[0]).toBe(organizer.a.registrationId);
      expect(cellsOf(biologiLines[0]!)[1]).toBe("Biologi");

      const inFisika = await exportOf(tx, organizer, "submissions", organizer.cabang.fisika);
      expect(linesOf(inFisika)).toHaveLength(1);
    });
  });
});
