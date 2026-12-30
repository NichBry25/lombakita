// @vitest-environment node
//
// THE DATES OF A CABANG DECIDE WHEN AN ENTRY IS UPLOADED, WHICH EDIT OF A PUBLISHED COMPETITION IS
// REFUSED AND WHEN A DOCUMENT CAN BE ADDED, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. Individuals register
// through createIndividualRegistration, teams are formed through the teams, invitations and accept
// routes and registered by the service the team registrations route calls, and a published edit goes
// through the competition PATCH route. Every test runs inside a transaction that is always rolled
// back, so nothing it seeds survives it.
//
// A call "at" an instant calls the service the route calls, with the test transaction as its
// database and that instant as its clock.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionDocumentRequests,
  competitionRegistrations,
  competitionRequiredDocuments,
  competitionSubmissions,
  competitions,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  pendingOrganizerActivity,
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

// Object storage has no bucket here. The presign is a spy, the head answers a size, and the header
// bytes answer a PDF for an entry.
const storage = vi.hoisted(() => ({
  presign: vi.fn(async (key: string) => `https://r2.test/${key}`),
  pdfHead: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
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
  enqueueTeamCaptainOfferReceived: vi.fn(),
  enqueueTeamCaptainOfferAnswered: vi.fn(),
  enqueueTeamCaptainChanged: vi.fn(),
  enqueueParticipantRemoved: vi.fn(),
  enqueueParticipantRemovalUndone: vi.fn(),
  enqueueRegistrationDocumentRequested: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
  enqueueCompetitionCategoryCancelled: vi.fn(),
  enqueueResultPublished: vi.fn(),
  enqueueCompetitionFreezeNotice: vi.fn(),
  enqueueCompetitionEventStartMoved: vi.fn(),
  enqueueSubmissionReceived: vi.fn(),
  enqueueRegistrationDocumentsRequested: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

vi.mock("@/server/storage/r2.client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/storage/r2.client")>();
  return {
    ...actual,
    isR2Available: () => true,
    generatePresignedPutUrl: storage.presign,
    headObject: async () => ({ sizeBytes: 1024, lastModified: new Date() }),
    readObjectHead: async () => storage.pdfHead,
    listObjects: async () => [],
    deleteObject: async () => undefined,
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

import { PATCH as patchSubmissionRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/[registrationId]/submission/route";
import { PUT as putCategoriesRoute } from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { PATCH as patchCompetitionRoute } from "@/app/api/v1/competitions/[competitionId]/route";
import { POST as createTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/route";
import { POST as acceptRoute } from "@/app/api/v1/me/invitations/team/[invitationId]/accept/route";
import { POST as inviteRoute } from "@/app/api/v1/teams/[teamId]/invitations/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { listCandidateRegistrationsPage } from "@/server/candidate-registrations/candidate-registration-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  getCompetitionRequiredDocumentsForEditor,
  setCompetitionRequiredDocumentsForEditor,
} from "@/server/competitions/competition-required-documents-service";
import { CompetitionRequiredDocumentsError } from "@/server/competitions/competition-required-documents-core";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";
import { SubmissionError } from "@/server/submissions/submission-core";
import { buildSubmissionRegistrationPrefix } from "@/server/submissions/submission-constants";
import {
  createOrReplaceSubmission,
  generateSubmissionUploadUrl,
  getSubmissionViewForRegistration,
  updateSubmissionDescription,
} from "@/server/submissions/submission-service";
import { getSubmissionForInstitution } from "@/server/participants/submission-file-service";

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
  storage.presign.mockClear();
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
const T11 = wibInstantOf(11, "10:00");

const WINDOW_CLOSED_MESSAGE = "The submission window for this competition is not open";
const DEADLINE_OUTSIDE_EVENT_MESSAGE =
  "Batas pengumpulan karya harus setelah lomba dimulai dan paling lambat saat lomba berakhir.";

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
      email: `cabangdates_${label}_${id}@example.test`,
      username: `cabangdates_${label}_${id}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  return user!.id;
};

const seedHost = async (tx: Database): Promise<Host> => {
  const id = uniqueSuffix();
  const ownerId = await seedHostUser(tx, "owner");
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `cabangdates-inst-${id}`,
      institutionType: "company",
      displayName: `Tanggal Cabang ${id}`,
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

const seedCandidate = async (tx: Database, label: string): Promise<Candidate> => {
  const id = uniqueSuffix();
  const email = `cabangdates_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `cabangdates_${label}_${id}`.toLowerCase(),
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

const publishAs = async (tx: Database, host: Host, competitionId: string): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const response = await publishRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
        body: JSON.stringify({ feeDisclosureAcknowledged: true }),
      },
    ),
    { params: Promise.resolve({ institutionSlug: host.institutionSlug, competitionId }) },
  );
  return answerOf(response);
};

const patchCompetitionAsOwner = async (
  tx: Database,
  host: Host,
  competitionId: string,
  body: Record<string, unknown>,
): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const response = await patchCompetitionRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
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

// ── Competitions ─────────────────────────────────────────────────────────────────────────────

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

// The four-cabang competition, published: every cabang free, with no minimum, and Biologi's
// submission deadline on day 22.
const publishedFourCabang = async (tx: Database, host: Host): Promise<FourCabang> => {
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const saved = await saveCabang(tx, host, competitionId, [
    {
      id: firstId,
      ...newCabang("Biologi", {
        registrationEnd: { date: dateAfter(10), time: null },
        submissionDeadline: { date: dateAfter(22), time: null },
      }),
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

// ── Entries ──────────────────────────────────────────────────────────────────────────────────

type Registered = { candidate: Candidate; registrationId: string };

const registerIndividualAtT5 = async (
  tx: Database,
  competitionId: string,
  cabangId: string,
  label: string,
): Promise<Registered> => {
  const candidate = await seedCandidate(tx, label);
  const registration = await createIndividualRegistration(
    candidate.id,
    competitionId,
    tx,
    T5,
    cabangId,
  );
  return { candidate, registrationId: registration.id };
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

type FormedTeam = { captain: Candidate; members: Candidate[]; teamId: string };

const teamStatusOf = async (tx: Database, teamId: string): Promise<string> => {
  const [row] = await tx.select({ status: teams.status }).from(teams).where(eq(teams.id, teamId));
  return row!.status;
};

const registeredTeamIn = async (
  tx: Database,
  competitionId: string,
  cabangId: string,
  label: string,
  joinedMemberCount: number,
): Promise<FormedTeam> => {
  const captain = await seedCandidate(tx, `${label}captain`);
  const teamId = await createTeamOk(
    tx,
    captain,
    competitionId,
    cabangId,
    `Tim ${label} ${uniqueSuffix()}`,
  );
  const members: Candidate[] = [];
  for (let index = 0; index < joinedMemberCount; index++) {
    const member = await seedCandidate(tx, `${label}member`);
    await joinOk(tx, captain, teamId, member);
    members.push(member);
  }
  await submitTeamRegistration(captain.id, competitionId, teamId, tx, T5);
  expect(await teamStatusOf(tx, teamId)).toBe("submitted");
  return { captain, members, teamId };
};

// ── Row readers ──────────────────────────────────────────────────────────────────────────────

const storedEventDatesOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select({ eventStartAt: competitions.eventStartAt, eventEndAt: competitions.eventEndAt })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!;
};

const submissionRowsOf = (tx: Database, registrationId: string) =>
  tx
    .select({ id: competitionSubmissions.id })
    .from(competitionSubmissions)
    .where(eq(competitionSubmissions.registrationId, registrationId));

const requiredDocumentRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select({ id: competitionRequiredDocuments.id })
    .from(competitionRequiredDocuments)
    .where(eq(competitionRequiredDocuments.competitionId, competitionId));

const documentRequestRowsOf = (tx: Database, registrationId: string) =>
  tx
    .select({
      title: competitionDocumentRequests.title,
      status: competitionDocumentRequests.status,
      dueAt: competitionDocumentRequests.dueAt,
    })
    .from(competitionDocumentRequests)
    .where(eq(competitionDocumentRequests.registrationId, registrationId));

// ── Calls ────────────────────────────────────────────────────────────────────────────────────

const uploadGrantAt = (tx: Database, competitionId: string, entrant: Registered, at: Date) =>
  generateSubmissionUploadUrl(
    competitionId,
    entrant.registrationId,
    entrant.candidate.id,
    { fileName: "karya.pdf", sizeBytes: 1024 },
    tx,
    at,
  );

// A named text is a change, sent with the text that the row of the registration holds.
const recordUploadAt = async (
  tx: Database,
  competitionId: string,
  entrant: Registered,
  fileKey: string,
  at: Date,
  description?: string | null,
) => {
  const stored = await storedSubmissionOf(tx, entrant.registrationId);
  const textChange =
    description === undefined
      ? undefined
      : { description, shownDescription: stored?.description ?? null };
  return createOrReplaceSubmission(
    competitionId,
    entrant.registrationId,
    entrant.candidate.id,
    { fileKey, fileName: "karya.pdf", fileSizeBytes: null, textChange },
    tx,
    at,
  );
};

const uploadAt = async (
  tx: Database,
  competitionId: string,
  entrant: Registered,
  at: Date,
  description?: string | null,
) => {
  const grant = await uploadGrantAt(tx, competitionId, entrant, at);
  return recordUploadAt(tx, competitionId, entrant, grant.fileKey, at, description);
};

const storedSubmissionOf = async (tx: Database, registrationId: string) => {
  const [row] = await tx
    .select({
      description: competitionSubmissions.description,
      version: competitionSubmissions.version,
      submittedById: competitionSubmissions.submittedById,
    })
    .from(competitionSubmissions)
    .where(eq(competitionSubmissions.registrationId, registrationId));
  return row;
};

const descriptionWriterOf = async (tx: Database, registrationId: string) => {
  const [row] = await tx
    .select({
      description: competitionSubmissions.description,
      descriptionById: competitionSubmissions.descriptionById,
      submittedById: competitionSubmissions.submittedById,
    })
    .from(competitionSubmissions)
    .where(eq(competitionSubmissions.registrationId, registrationId));
  return row;
};

// The edit a page sends for the row of a registration: the new text with the stored version, date
// and text.
// A registration without a row has nothing to show, and sends a first version of now.
const editOfStoredRow = async (
  tx: Database,
  registrationId: string,
  description: string | null,
) => {
  const [row] = await tx
    .select({
      version: competitionSubmissions.version,
      submittedAt: competitionSubmissions.submittedAt,
      description: competitionSubmissions.description,
    })
    .from(competitionSubmissions)
    .where(eq(competitionSubmissions.registrationId, registrationId));
  return {
    description,
    seenVersion: row?.version ?? 1,
    seenSubmittedAt: row?.submittedAt ?? new Date(),
    seenDescription: row?.description ?? null,
  };
};

// The route reads the real clock, so each PATCH runs with Date faked to day 21 at 11:00.
const patchDescriptionThroughRoute = async (
  tx: Database,
  competitionId: string,
  registrationId: string,
  actorId: string,
  description: string | null,
): Promise<number> => {
  const edit = await editOfStoredRow(tx, registrationId, description);
  stageActor(tx, actorId);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(wibInstantOf(21, "11:00"));
  try {
    const response = await patchSubmissionRoute(
      new Request(
        `https://lombakita.test/api/v1/competitions/${competitionId}/registrations/${registrationId}/submission`,
        {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            "X-Expected-User-Id": actorId,
          },
          body: JSON.stringify({
            description,
            version: edit.seenVersion,
            submittedAt: edit.seenSubmittedAt.toISOString(),
            shownDescription: edit.seenDescription,
          }),
        },
      ),
      {
        params: Promise.resolve({
          competitionId,
          registrationId,
        }),
      },
    );
    return response.status;
  } finally {
    vi.useRealTimers();
  }
};

const submissionActivityCountOf = async (tx: Database, cabangId: string): Promise<number> => {
  const [row] = await tx
    .select({ count: pendingOrganizerActivity.count })
    .from(pendingOrganizerActivity)
    .where(
      and(
        eq(pendingOrganizerActivity.categoryId, cabangId),
        eq(pendingOrganizerActivity.activityKind, "submission"),
      ),
    );
  return row?.count ?? 0;
};

const teamRegistrationOf = async (
  tx: Database,
  team: FormedTeam,
  competitionId: string,
): Promise<Registered> => {
  const [row] = await tx
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.teamId, team.teamId),
        eq(competitionRegistrations.studentId, team.captain.id),
      ),
    );
  return { candidate: team.captain, registrationId: row!.id };
};

type SubmissionRefusal = { status: number; code: string; message: string };

const submissionRefusalOf = async (run: () => Promise<unknown>): Promise<SubmissionRefusal> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof SubmissionError) {
      return { status: error.status, code: error.code, message: error.message };
    }
    throw error;
  }
  throw new Error("expected a refusal");
};

const WINDOW_CLOSED_REFUSAL: SubmissionRefusal = {
  status: 422,
  code: "submission_window_closed",
  message: WINDOW_CLOSED_MESSAGE,
};

const errorOf = (
  answer: Answer,
  status: number,
  code: string,
): { code: string; message: string; details: unknown } => {
  expect({
    status: answer.status,
    code: (answer.body.error as { code?: unknown } | undefined)?.code,
  }).toEqual({ status, code });
  return answer.body.error as { code: string; message: string; details: unknown };
};

const addRequiredDocumentAt = (tx: Database, host: Host, competitionId: string, at: Date) =>
  setCompetitionRequiredDocumentsForEditor(
    host.ownerId,
    competitionId,
    { documents: [{ title: "Surat izin", note: null, scope: "each_member" }] },
    tx,
    at,
  );

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)(
  "an upload follows the submission window of its cabang",
  () => {
    it("S1 an upload closes at the submission deadline of the registration's cabang", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { competitionId } = fixture;
        const entrantA = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        const entrantC = await registerIndividualAtT5(tx, competitionId, fixture.matematika, "c");
        await registeredTeamIn(tx, competitionId, fixture.kimia, "kimia", 1);
        const at = wibInstantOf(23, "10:00");
        storage.presign.mockClear();

        const grantRefusal = await submissionRefusalOf(() =>
          uploadGrantAt(tx, competitionId, entrantA, at),
        );
        const presignCallsAfterRefusal = storage.presign.mock.calls.length;
        const keyOfA = `${buildSubmissionRegistrationPrefix(competitionId, entrantA.registrationId)}${randomUUID()}`;
        const recordRefusal = await submissionRefusalOf(() =>
          recordUploadAt(tx, competitionId, entrantA, keyOfA, at),
        );
        const viewOfA = await getSubmissionViewForRegistration(
          entrantA.registrationId,
          entrantA.candidate.id,
          tx,
          at,
        );

        expect({
          grantRefusal,
          presignCallsAfterRefusal,
          recordRefusal,
          rowsOfA: await submissionRowsOf(tx, entrantA.registrationId),
          windowOpenForA: viewOfA?.windowOpen,
        }).toEqual({
          grantRefusal: WINDOW_CLOSED_REFUSAL,
          presignCallsAfterRefusal: 0,
          recordRefusal: WINDOW_CLOSED_REFUSAL,
          rowsOfA: [],
          windowOpenForA: false,
        });

        const grantOfC = await uploadGrantAt(tx, competitionId, entrantC, at);
        const savedOfC = await recordUploadAt(tx, competitionId, entrantC, grantOfC.fileKey, at);
        const viewOfC = await getSubmissionViewForRegistration(
          entrantC.registrationId,
          entrantC.candidate.id,
          tx,
          at,
        );
        expect({ version: savedOfC.version, windowOpenForC: viewOfC?.windowOpen }).toEqual({
          version: 1,
          windowOpenForC: true,
        });
      });
    });

    it("S2 an upload opens at the event start", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { competitionId } = fixture;
        const entrantA = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");

        const refusalBeforeStart = await submissionRefusalOf(() =>
          uploadGrantAt(tx, competitionId, entrantA, wibInstantOf(20, "09:59")),
        );
        const grantAtStart = await uploadGrantAt(
          tx,
          competitionId,
          entrantA,
          wibInstantOf(20, "10:00"),
        );

        expect(refusalBeforeStart).toEqual(WINDOW_CLOSED_REFUSAL);
        expect(grantAtStart.fileKey).toContain(entrantA.registrationId);
      });
    });

    it("S3 the dashboard lists carry the window of the registration's cabang", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { competitionId } = fixture;
        const entrantA = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        const team = await registeredTeamIn(tx, competitionId, fixture.kimia, "kimia", 1);
        const memberL = team.members[0]!;

        const individualRows = (await listCandidateRegistrationsPage(entrantA.candidate.id, 1, tx))
          .registrations;
        const teamRows = (await listCandidateRegistrationsPage(memberL.id, 1, tx)).registrations;

        const rowOfA = individualRows.find((row) => row.id === entrantA.registrationId);
        const rowOfL = teamRows.find((row) => row.teamId === team.teamId);
        expect({
          closesForA: rowOfA?.submissionClosesAt?.getTime(),
          closesForL: rowOfL?.submissionClosesAt?.getTime(),
        }).toEqual({
          closesForA: wibInstantOf(22, "23:59").getTime(),
          closesForL: wibInstantOf(24, "23:59").getTime(),
        });
      });
    });
  },
);

describe.skipIf(skipWithoutDatabase)(
  "a published competition keeps every cabang inside its event",
  () => {
    it("D1 refuses an event end before a cabang's submission deadline", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;

        const refused = await patchCompetitionAsOwner(tx, host, competitionId, {
          eventEndAt: wibInstantOf(23, "10:00").toISOString(),
        });

        const refusal = errorOf(refused, 400, "competition_invalid_value");
        expect({
          status: refused.status,
          code: refusal.code,
          message: refusal.message,
          fields: (refusal.details as { fields: string[] }).fields,
          eventEndAt: (await storedEventDatesOf(tx, competitionId)).eventEndAt?.getTime(),
        }).toEqual({
          status: 400,
          code: "competition_invalid_value",
          message: DEADLINE_OUTSIDE_EVENT_MESSAGE,
          fields: [
            "categories.1.submissionDeadline",
            "categories.2.submissionDeadline",
            "categories.3.submissionDeadline",
          ],
          eventEndAt: wibInstantOf(25, "10:00").getTime(),
        });

        const accepted = await patchCompetitionAsOwner(tx, host, competitionId, {
          eventEndAt: wibInstantOf(26, "10:00").toISOString(),
        });
        expect({
          status: accepted.status,
          eventEndAt: (await storedEventDatesOf(tx, competitionId)).eventEndAt?.getTime(),
        }).toEqual({ status: 200, eventEndAt: wibInstantOf(26, "10:00").getTime() });
      });
    });

    it("D2 refuses an event start after a cabang's submission deadline", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;

        const refused = await patchCompetitionAsOwner(tx, host, competitionId, {
          eventStartAt: wibInstantOf(23, "09:00").toISOString(),
        });

        const refusal = errorOf(refused, 400, "competition_invalid_value");
        expect({
          status: refused.status,
          code: refusal.code,
          message: refusal.message,
          fields: (refusal.details as { fields: string[] }).fields,
          eventStartAt: (await storedEventDatesOf(tx, competitionId)).eventStartAt?.getTime(),
        }).toEqual({
          status: 400,
          code: "competition_invalid_value",
          message: DEADLINE_OUTSIDE_EVENT_MESSAGE,
          fields: ["categories.0.submissionDeadline"],
          eventStartAt: wibInstantOf(20, "10:00").getTime(),
        });
      });
    });
  },
);

describe.skipIf(skipWithoutDatabase)(
  "adding a required document reads the close of each registration's cabang",
  () => {
    it("Q1 waits while a registration's cabang is between its close and the event start", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrantA = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        const entrantC = await registerIndividualAtT5(tx, competitionId, fixture.matematika, "c");

        let refusal: unknown = null;
        try {
          await addRequiredDocumentAt(tx, host, competitionId, T11);
        } catch (error) {
          refusal = error;
        }

        expect(refusal).toBeInstanceOf(CompetitionRequiredDocumentsError);
        const refused = refusal as CompetitionRequiredDocumentsError;
        const view = await getCompetitionRequiredDocumentsForEditor(
          host.ownerId,
          competitionId,
          tx,
          T11,
        );
        expect({
          httpStatus: refused.httpStatus,
          code: refused.code,
          message: refused.message,
          requiredDocuments: await requiredDocumentRowsOf(tx, competitionId),
          requestsOfA: await documentRequestRowsOf(tx, entrantA.registrationId),
          requestsOfC: await documentRequestRowsOf(tx, entrantC.registrationId),
          addingPausedUntilStart: view.addingPausedUntilStart,
        }).toEqual({
          httpStatus: 409,
          code: "competition_document_add_closed_until_start",
          message:
            "Dokumen baru tidak dapat ditambahkan sejak pendaftaran ditutup sampai acara dimulai.",
          requiredDocuments: [],
          requestsOfA: [],
          requestsOfC: [],
          addingPausedUntilStart: true,
        });
      });
    });

    it("Q2 asks every registration while no registration's cabang has closed", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrantC = await registerIndividualAtT5(tx, competitionId, fixture.matematika, "c");

        const viewBefore = await getCompetitionRequiredDocumentsForEditor(
          host.ownerId,
          competitionId,
          tx,
          T11,
        );
        const saved = await addRequiredDocumentAt(tx, host, competitionId, T11);

        const requestsOfC = await documentRequestRowsOf(tx, entrantC.registrationId);
        expect({
          addingPausedBefore: viewBefore.addingPausedUntilStart,
          skippedRegistrations: saved.skippedRegistrations,
          titles: saved.documents.map((document) => document.title),
          requestsOfC: requestsOfC.map((request) => ({
            title: request.title,
            status: request.status,
            dueAt: request.dueAt.getTime(),
          })),
        }).toEqual({
          addingPausedBefore: false,
          skippedRegistrations: 0,
          titles: ["Surat izin"],
          requestsOfC: [
            {
              title: "Surat izin",
              status: "requested",
              dueAt: wibInstantOf(20, "10:00").getTime(),
            },
          ],
        });
      });
    });
  },
);

describe.skipIf(skipWithoutDatabase)("a submission carries a description", () => {
  it("an upload writes the description it carries and an upload without one keeps it", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { competitionId } = fixture;
      const entrant = await registerIndividualAtT5(tx, competitionId, fixture.matematika, "d");
      const at = wibInstantOf(21, "10:00");

      await uploadAt(tx, competitionId, entrant, at, "Tautan video: https://example.test/v");
      const first = await storedSubmissionOf(tx, entrant.registrationId);

      await uploadAt(tx, competitionId, entrant, at, "Karya final");
      const second = await storedSubmissionOf(tx, entrant.registrationId);

      await uploadAt(tx, competitionId, entrant, at);
      const third = await storedSubmissionOf(tx, entrant.registrationId);

      expect({
        first: { description: first?.description, version: first?.version },
        second: { description: second?.description, version: second?.version },
        third: { description: third?.description, version: third?.version },
      }).toEqual({
        first: { description: "Tautan video: https://example.test/v", version: 1 },
        second: { description: "Karya final", version: 2 },
        third: { description: "Karya final", version: 3 },
      });
    });
  });

  it("the participant edits the description until the window closes", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { competitionId } = fixture;
      const entrant = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "e");
      await uploadAt(tx, competitionId, entrant, wibInstantOf(21, "10:00"), "Versi awal");
      await vi.waitFor(() => expect(enqueueSpies.enqueueSubmissionReceived).toHaveBeenCalled());
      const noticesBefore = enqueueSpies.enqueueSubmissionReceived.mock.calls.length;
      const activityBefore = await submissionActivityCountOf(tx, fixture.biologi);

      const edited = await updateSubmissionDescription(
        competitionId,
        entrant.registrationId,
        entrant.candidate.id,
        await editOfStoredRow(tx, entrant.registrationId, "Versi baru"),
        tx,
        wibInstantOf(21, "11:00"),
      );
      const stored = await storedSubmissionOf(tx, entrant.registrationId);

      expect({
        returned: {
          description: edited.description,
          version: edited.version,
          submittedById: edited.submittedById,
        },
        stored,
        notices: enqueueSpies.enqueueSubmissionReceived.mock.calls.length - noticesBefore,
        activity: (await submissionActivityCountOf(tx, fixture.biologi)) - activityBefore,
      }).toEqual({
        returned: { description: "Versi baru", version: 1, submittedById: entrant.candidate.id },
        stored: { description: "Versi baru", version: 1, submittedById: entrant.candidate.id },
        notices: 0,
        activity: 0,
      });

      const refusal = await submissionRefusalOf(async () =>
        updateSubmissionDescription(
          competitionId,
          entrant.registrationId,
          entrant.candidate.id,
          await editOfStoredRow(tx, entrant.registrationId, "Terlambat"),
          tx,
          wibInstantOf(23, "10:00"),
        ),
      );
      expect(refusal).toEqual(WINDOW_CLOSED_REFUSAL);
      expect((await storedSubmissionOf(tx, entrant.registrationId))?.description).toBe(
        "Versi baru",
      );
    });
  });

  it("an edit with no submission answers not found", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { competitionId } = fixture;
      const entrant = await registerIndividualAtT5(tx, competitionId, fixture.matematika, "f");

      const refusal = await submissionRefusalOf(async () =>
        updateSubmissionDescription(
          competitionId,
          entrant.registrationId,
          entrant.candidate.id,
          await editOfStoredRow(tx, entrant.registrationId, "Tanpa karya"),
          tx,
          wibInstantOf(21, "10:00"),
        ),
      );

      expect({ refusal: { status: refusal.status, code: refusal.code } }).toEqual({
        refusal: { status: 404, code: "submission_not_found" },
      });
      expect(await submissionRowsOf(tx, entrant.registrationId)).toEqual([]);
    });
  });

  it("an edit on a cancelled registration or a frozen competition is refused and writes nothing", async () => {
    await inRollback(async (tx) => {
      const at = wibInstantOf(21, "10:00");

      const cancelledFixture = await publishedFourCabang(tx, await seedHost(tx));
      const cancelledEntrant = await registerIndividualAtT5(
        tx,
        cancelledFixture.competitionId,
        cancelledFixture.matematika,
        "g",
      );
      await uploadAt(tx, cancelledFixture.competitionId, cancelledEntrant, at, "Awal");
      await tx
        .update(competitionRegistrations)
        .set({ status: "cancelled" })
        .where(eq(competitionRegistrations.id, cancelledEntrant.registrationId));
      const cancelledRefusal = await submissionRefusalOf(async () =>
        updateSubmissionDescription(
          cancelledFixture.competitionId,
          cancelledEntrant.registrationId,
          cancelledEntrant.candidate.id,
          await editOfStoredRow(tx, cancelledEntrant.registrationId, "Ubah"),
          tx,
          at,
        ),
      );

      const frozenFixture = await publishedFourCabang(tx, await seedHost(tx));
      const frozenEntrant = await registerIndividualAtT5(
        tx,
        frozenFixture.competitionId,
        frozenFixture.matematika,
        "h",
      );
      await uploadAt(tx, frozenFixture.competitionId, frozenEntrant, at, "Awal");
      await tx
        .update(competitions)
        .set({ frozenAt: new Date(), frozenReason: "Laporan uji" })
        .where(eq(competitions.id, frozenFixture.competitionId));
      const frozenRefusal = await submissionRefusalOf(async () =>
        updateSubmissionDescription(
          frozenFixture.competitionId,
          frozenEntrant.registrationId,
          frozenEntrant.candidate.id,
          await editOfStoredRow(tx, frozenEntrant.registrationId, "Ubah"),
          tx,
          at,
        ),
      );

      expect({
        cancelled: { status: cancelledRefusal.status, code: cancelledRefusal.code },
        frozen: { status: frozenRefusal.status, code: frozenRefusal.code },
        cancelledStored: (await storedSubmissionOf(tx, cancelledEntrant.registrationId))
          ?.description,
        frozenStored: (await storedSubmissionOf(tx, frozenEntrant.registrationId))?.description,
      }).toEqual({
        cancelled: { status: 409, code: "submission_registration_cancelled" },
        frozen: { status: 409, code: "competition_frozen" },
        cancelledStored: "Awal",
        frozenStored: "Awal",
      });
    });
  });

  it("an edit by someone who is not on the registration answers not found", async () => {
    await inRollback(async (tx) => {
      const at = wibInstantOf(21, "10:00");
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { competitionId } = fixture;
      const entrant = await registerIndividualAtT5(tx, competitionId, fixture.matematika, "i");
      await uploadAt(tx, competitionId, entrant, at, "Milik peserta");
      const stranger = await seedCandidate(tx, "stranger");
      const otherFixture = await publishedFourCabang(tx, await seedHost(tx));

      const byStranger = await submissionRefusalOf(async () =>
        updateSubmissionDescription(
          competitionId,
          entrant.registrationId,
          stranger.id,
          await editOfStoredRow(tx, entrant.registrationId, "Diubah orang lain"),
          tx,
          at,
        ),
      );
      const withOtherCompetition = await submissionRefusalOf(async () =>
        updateSubmissionDescription(
          otherFixture.competitionId,
          entrant.registrationId,
          entrant.candidate.id,
          await editOfStoredRow(tx, entrant.registrationId, "Lintas lomba"),
          tx,
          at,
        ),
      );

      expect({
        byStranger: { status: byStranger.status, code: byStranger.code },
        withOtherCompetition: {
          status: withOtherCompetition.status,
          code: withOtherCompetition.code,
        },
        stored: (await storedSubmissionOf(tx, entrant.registrationId))?.description,
      }).toEqual({
        byStranger: { status: 404, code: "submission_registration_not_found" },
        withOtherCompetition: { status: 404, code: "submission_registration_not_found" },
        stored: "Milik peserta",
      });
    });
  });

  it("a teammate's edit keeps the uploader and the version", async () => {
    await inRollback(async (tx) => {
      const at = wibInstantOf(21, "10:00");
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { competitionId } = fixture;
      const team = await registeredTeamIn(tx, competitionId, fixture.kimia, "kimia", 1);
      const member = team.members[0]!;
      const captainRegistration = await teamRegistrationOf(tx, team, competitionId);
      const memberUnderCaptainRegistration: Registered = {
        candidate: member,
        registrationId: captainRegistration.registrationId,
      };

      await uploadAt(tx, competitionId, memberUnderCaptainRegistration, at, "Dari anggota");
      await updateSubmissionDescription(
        competitionId,
        captainRegistration.registrationId,
        team.captain.id,
        await editOfStoredRow(tx, captainRegistration.registrationId, "Dari kapten"),
        tx,
        at,
      );

      expect(await storedSubmissionOf(tx, captainRegistration.registrationId)).toEqual({
        description: "Dari kapten",
        version: 1,
        submittedById: member.id,
      });
    });
  });

  it("an upload records its uploader as the description's writer, and an upload without one keeps both", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { competitionId } = fixture;
      const entrant = await registerIndividualAtT5(tx, competitionId, fixture.matematika, "w");
      const at = wibInstantOf(21, "10:00");

      await uploadAt(tx, competitionId, entrant, at, "Karya final");
      const withDescription = await descriptionWriterOf(tx, entrant.registrationId);

      await uploadAt(tx, competitionId, entrant, at);
      const withoutDescription = await descriptionWriterOf(tx, entrant.registrationId);

      expect({ withDescription, withoutDescription }).toEqual({
        withDescription: {
          description: "Karya final",
          descriptionById: entrant.candidate.id,
          submittedById: entrant.candidate.id,
        },
        withoutDescription: {
          description: "Karya final",
          descriptionById: entrant.candidate.id,
          submittedById: entrant.candidate.id,
        },
      });
    });
  });

  it("a teammate's edit through the route records the teammate as the description's writer", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { competitionId } = fixture;
      const team = await registeredTeamIn(tx, competitionId, fixture.kimia, "kimia", 1);
      const member = team.members[0]!;
      const captainRegistration = await teamRegistrationOf(tx, team, competitionId);

      await uploadAt(
        tx,
        competitionId,
        captainRegistration,
        wibInstantOf(21, "10:00"),
        "Dari kapten",
      );
      const uploaded = await descriptionWriterOf(tx, captainRegistration.registrationId);

      const editStatus = await patchDescriptionThroughRoute(
        tx,
        competitionId,
        captainRegistration.registrationId,
        member.id,
        "Dari anggota",
      );
      const edited = await descriptionWriterOf(tx, captainRegistration.registrationId);

      const clearStatus = await patchDescriptionThroughRoute(
        tx,
        competitionId,
        captainRegistration.registrationId,
        member.id,
        null,
      );
      const cleared = await descriptionWriterOf(tx, captainRegistration.registrationId);

      expect({ uploaded, editStatus, edited, clearStatus, cleared }).toEqual({
        uploaded: {
          description: "Dari kapten",
          descriptionById: team.captain.id,
          submittedById: team.captain.id,
        },
        editStatus: 200,
        edited: {
          description: "Dari anggota",
          descriptionById: member.id,
          submittedById: team.captain.id,
        },
        clearStatus: 200,
        cleared: {
          description: null,
          descriptionById: null,
          submittedById: team.captain.id,
        },
      });
    });
  });

  it("a teammate's save of the unchanged text through the route keeps the writer, and a changed text records the teammate", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { competitionId } = fixture;
      const team = await registeredTeamIn(tx, competitionId, fixture.kimia, "kimia", 1);
      const member = team.members[0]!;
      const captainRegistration = await teamRegistrationOf(tx, team, competitionId);

      await uploadAt(
        tx,
        competitionId,
        captainRegistration,
        wibInstantOf(21, "10:00"),
        "Catatan A",
      );
      const uploaded = await descriptionWriterOf(tx, captainRegistration.registrationId);

      const sameTextStatus = await patchDescriptionThroughRoute(
        tx,
        competitionId,
        captainRegistration.registrationId,
        member.id,
        "Catatan A",
      );
      const afterSameText = await descriptionWriterOf(tx, captainRegistration.registrationId);

      const changedTextStatus = await patchDescriptionThroughRoute(
        tx,
        competitionId,
        captainRegistration.registrationId,
        member.id,
        "Catatan B",
      );
      const afterChangedText = await descriptionWriterOf(tx, captainRegistration.registrationId);

      expect({
        uploaded,
        sameTextStatus,
        afterSameText,
        changedTextStatus,
        afterChangedText,
      }).toEqual({
        uploaded: {
          description: "Catatan A",
          descriptionById: team.captain.id,
          submittedById: team.captain.id,
        },
        sameTextStatus: 200,
        afterSameText: {
          description: "Catatan A",
          descriptionById: team.captain.id,
          submittedById: team.captain.id,
        },
        changedTextStatus: 200,
        afterChangedText: {
          description: "Catatan B",
          descriptionById: member.id,
          submittedById: team.captain.id,
        },
      });
    });
  });

  it("the organizer's read returns the description", async () => {
    await inRollback(async (tx) => {
      const at = wibInstantOf(21, "10:00");
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { competitionId, host } = fixture;
      const entrant = await registerIndividualAtT5(tx, competitionId, fixture.matematika, "j");
      await uploadAt(tx, competitionId, entrant, at, "Untuk juri");
      await updateSubmissionDescription(
        competitionId,
        entrant.registrationId,
        entrant.candidate.id,
        await editOfStoredRow(tx, entrant.registrationId, "Untuk juri, versi 2"),
        tx,
        at,
      );

      const view = await getSubmissionForInstitution(
        host.institutionId,
        host.ownerId,
        competitionId,
        entrant.registrationId,
        tx,
      );

      expect(view?.description).toBe("Untuk juri, versi 2");
    });
  });

  it("a mismatched session header answers 409 and the description stays", async () => {
    await inRollback(async (tx) => {
      const at = wibInstantOf(21, "10:00");
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { competitionId } = fixture;
      const entrant = await registerIndividualAtT5(tx, competitionId, fixture.matematika, "k");
      await uploadAt(tx, competitionId, entrant, at, "Awal");

      const seenByPage = await editOfStoredRow(tx, entrant.registrationId, "Lain");
      stageActor(tx, entrant.candidate.id);
      const response = await patchSubmissionRoute(
        new Request(
          `https://lombakita.test/api/v1/competitions/${competitionId}/registrations/${entrant.registrationId}/submission`,
          {
            method: "PATCH",
            headers: {
              "content-type": "application/json",
              "X-Expected-User-Id": randomUUID(),
            },
            body: JSON.stringify({
              description: "Lain",
              version: seenByPage.seenVersion,
              submittedAt: seenByPage.seenSubmittedAt.toISOString(),
              shownDescription: seenByPage.seenDescription,
            }),
          },
        ),
        {
          params: Promise.resolve({ competitionId, registrationId: entrant.registrationId }),
        },
      );
      const answer = await answerOf(response);

      expect(errorOf(answer, 409, "session_user_mismatch").code).toBe("session_user_mismatch");
      expect((await storedSubmissionOf(tx, entrant.registrationId))?.description).toBe("Awal");
    });
  });
});
