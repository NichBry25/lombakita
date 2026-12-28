// @vitest-environment node
//
// THE MINIMUM AND THE PARTICIPATION DECISION LIVE ON EACH CABANG, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. Individuals register
// through createIndividualRegistration, teams are formed through the teams, invitations and accept
// routes and registered by the service the team registrations route calls, and the decision route
// is called as a route. Every test runs inside a transaction that is always rolled back, so
// nothing it seeds survives it.
//
// A call "at" an instant calls the service the route calls, with the test transaction as its
// database and that instant as its clock.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  financeFeeAccruals,
  financeFeeRules,
  financeManualPaymentProofs,
  financePaymentEvents,
  financePayments,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  notifications,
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
  enqueueTeamCaptainOfferReceived: vi.fn(),
  enqueueTeamCaptainOfferAnswered: vi.fn(),
  enqueueTeamCaptainChanged: vi.fn(),
  enqueueParticipantRemoved: vi.fn(),
  enqueueParticipantRemovalUndone: vi.fn(),
  enqueueRegistrationDocumentRequested: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
  enqueueCompetitionCategoryCancelled: vi.fn(),
  enqueueHostTrustRemoved: vi.fn(),
}));

const storageSpies = vi.hoisted(() => ({
  headObject: vi.fn(),
  deleteObject: vi.fn(),
}));

const emailSpies = vi.hoisted(() => ({
  sendCompetitionCategoryCancelledEmail: vi.fn(),
  sendCompetitionCancelledEmail: vi.fn(),
}));

const hostKeys = vi.hoisted(() => ({ one: Buffer.alloc(32, 11).toString("base64") }));

// A trust removal records the account's identity under this key.
vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    serverEnv: { ...actual.serverEnv, hostIdentityHashKey: hostKeys.one },
  };
});

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

vi.mock("@/server/storage/r2.client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/storage/r2.client")>();
  return {
    ...actual,
    readObjectHead: async () => new Uint8Array([0xff, 0xd8, 0xff]),
    ...storageSpies,
  };
});

vi.mock("@/server/notifications/notification-email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/notifications/notification-email")>();
  return { ...actual, ...emailSpies };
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
import { POST as submitTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/[teamId]/registrations/route";
import { POST as createTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/route";
import { POST as acceptRoute } from "@/app/api/v1/me/invitations/team/[invitationId]/accept/route";
import { POST as inviteRoute } from "@/app/api/v1/teams/[teamId]/invitations/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { POST as participationDecisionRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/participation-decision/route";
import { INSUFFICIENT_PARTICIPANTS_REASON } from "@/lib/competitions/competition-participation";
import { processCompetitionCancelledJob } from "@/server/async/jobs/competition-cancelled";
import { processCompetitionCategoryCancelledJob } from "@/server/async/jobs/competition-category-cancelled";
import { AccessError } from "@/server/auth/access-core";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { CompetitionError } from "@/server/competitions/competition-core";
import {
  cancelCabangForInsufficientParticipation,
  cancelCompetitionForInsufficientParticipation,
  confirmCabangWillProceed,
  confirmCompetitionWillProceed,
  getCabangParticipationSummary,
} from "@/server/competitions/competition-participation-service";
import {
  createCompetitionDraft,
  unpublishCompetition,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import {
  ManualProofError,
  submitManualPaymentProof,
  verifyManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { loadCompetitionPaymentGroupUserIds } from "@/server/finance/paid-registration";
import { removeHostTrust } from "@/server/host-trust/host-trust-removal-service";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { removeParticipant } from "@/server/participants/participant-removal-service";
import { RegistrationError } from "@/server/registrations/registration-core";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import { runTeamCloseCheck } from "@/server/teams/team-close-check-service";
import { TeamError } from "@/server/teams/team-core";
import { acceptTeamInvitationForUser } from "@/server/teams/team-service";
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
  storageSpies.headObject.mockReset();
  storageSpies.headObject.mockResolvedValue({
    sizeBytes: 2048,
    contentType: "image/jpeg",
    lastModified: new Date(),
  });
  storageSpies.deleteObject.mockReset();
  storageSpies.deleteObject.mockResolvedValue(undefined);
  emailSpies.sendCompetitionCategoryCancelledEmail.mockReset();
  emailSpies.sendCompetitionCategoryCancelledEmail.mockResolvedValue(undefined);
  emailSpies.sendCompetitionCancelledEmail.mockReset();
  emailSpies.sendCompetitionCancelledEmail.mockResolvedValue(undefined);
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
const T13 = wibInstantOf(13, "10:00");
const T16 = wibInstantOf(16, "10:00");

const NOT_YET_MESSAGE = "The participation decision is not available before registrationEndAt";
const ALREADY_CONFIRMED_MESSAGE =
  "The competition is already confirmed and can no longer be cancelled";
const DECISION_UNAVAILABLE = "competition_participation_decision_unavailable";
const CABANG_NOT_FOUND_MESSAGE = "Cabang tidak ditemukan di lomba ini.";
const REMOVAL_REASON = "Melanggar aturan lomba";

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
      email: `cabangparticipation_${label}_${id}@example.test`,
      username: `cabangparticipation_${label}_${id}`,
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
      slug: `cabangparticipation-inst-${id}`,
      institutionType: "company",
      displayName: `Keputusan Cabang ${id}`,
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
  const email = `cabangparticipation_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `cabangparticipation_${label}_${id}`.toLowerCase(),
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return { id: user!.id, email };
};

// An active membership of the host's institution, planted: no production path in this file adds one.
const seedHostMember = async (
  tx: Database,
  host: Host,
  label: string,
  membershipRole: "institution_staff" | "institution_member",
): Promise<Candidate> => {
  const candidate = await seedCandidate(tx, label);
  await tx.insert(institutionMemberships).values({
    institutionId: host.institutionId,
    userId: candidate.id,
    membershipRole,
    status: "active",
  });
  return candidate;
};

// Staff remove the account's host trust through the removal service a staff route calls. The
// operator is planted: no production path in this file creates a platform_ops account.
const removeHostTrustAsStaff = async (tx: Database, accountId: string): Promise<void> => {
  const operator = await seedCandidate(tx, "operator");
  await tx.update(users).set({ role: "platform_ops" }).where(eq(users.id, operator.id));
  await removeHostTrust(operator.id, accountId, "Laporan penipuan pendaftaran", tx);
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

const decideViaRoute = async (
  tx: Database,
  host: Host,
  competitionId: string,
  body: Record<string, unknown>,
  actorUserId: string = host.ownerId,
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await participationDecisionRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/participation-decision`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
        body: JSON.stringify(body),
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

const KIMIA_REQUEST = (): CabangRequest =>
  newCabang("Kimia", {
    mode: "team",
    minTeamSize: 2,
    maxTeamSize: 3,
    registrationEnd: { date: dateAfter(12), time: null },
    minimumParticipantEntries: 2,
  });

type FourCabang = {
  host: Host;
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
    BIOLOGI_REQUEST(firstId),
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
    KIMIA_REQUEST(),
    newCabang("Fisika", {
      mode: "team",
      minTeamSize: 3,
      maxTeamSize: 4,
      feeState: "stated",
      feeWaves: [{ amount: 60_000, endsOn: null }],
      minimumParticipantEntries: 3,
    }),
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

type TwoCabang = { host: Host; competitionId: string; biologi: string; kimia: string };

const publishedTwoCabang = async (tx: Database, host: Host): Promise<TwoCabang> => {
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const saved = await saveCabang(tx, host, competitionId, [
    BIOLOGI_REQUEST(firstId),
    KIMIA_REQUEST(),
  ]);
  const idOf = (title: string): string => saved.find((cabang) => cabang.title === title)!.id;
  const published = await publishAs(tx, host, competitionId);
  expect(published.status).toBe(200);
  return { host, competitionId, biologi: idOf("Biologi"), kimia: idOf("Kimia") };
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

// ── Entries ──────────────────────────────────────────────────────────────────────────────────

type Registered = { candidate: Candidate; registrationId: string };

const registerIndividualAtT5 = async (
  tx: Database,
  competitionId: string,
  cabangId: string,
  label: string,
  existing?: Candidate,
): Promise<Registered> => {
  const candidate = existing ?? (await seedCandidate(tx, label));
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

type FormedTeam = { captain: Candidate; members: Candidate[]; teamId: string };

// A forming team in the cabang named, of a captain and the members that join it.
const formTeamIn = async (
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
  return { captain, members, teamId };
};

// The team registers at T5, as the team registrations route registers it.
const registerTeamAtT5 = async (
  tx: Database,
  competitionId: string,
  team: FormedTeam,
): Promise<void> => {
  await submitTeamRegistration(team.captain.id, competitionId, team.teamId, tx, T5);
  expect(await teamStatusOf(tx, team.teamId)).toBe("submitted");
};

// ── Row readers ──────────────────────────────────────────────────────────────────────────────

const teamStatusOf = async (tx: Database, teamId: string): Promise<string> => {
  const [row] = await tx.select({ status: teams.status }).from(teams).where(eq(teams.id, teamId));
  return row!.status;
};

const cabangRowOf = async (tx: Database, cabangId: string) => {
  const [row] = await tx
    .select({
      cancelledAt: competitionCategories.cancelledAt,
      cancellationReason: competitionCategories.cancellationReason,
      participationConfirmedAt: competitionCategories.participationConfirmedAt,
    })
    .from(competitionCategories)
    .where(eq(competitionCategories.id, cabangId));
  return row!;
};

const cabangCloseOf = async (tx: Database, cabangId: string): Promise<Date | null> => {
  const [row] = await tx
    .select({ registrationEndAt: competitionCategories.registrationEndAt })
    .from(competitionCategories)
    .where(eq(competitionCategories.id, cabangId));
  return row!.registrationEndAt;
};

const competitionRowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select({
      status: competitions.status,
      slug: competitions.slug,
      cancelledAt: competitions.cancelledAt,
      cancellationReason: competitions.cancellationReason,
      participationConfirmedAt: competitions.participationConfirmedAt,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!;
};

const registrationRowOf = async (tx: Database, registrationId: string) => {
  const [row] = await tx
    .select({
      status: competitionRegistrations.status,
      cancelledAt: competitionRegistrations.cancelledAt,
      cancellationReason: competitionRegistrations.cancellationReason,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.id, registrationId));
  return row!;
};

const registrationRowsOfTeam = (tx: Database, teamId: string) =>
  tx
    .select({
      id: competitionRegistrations.id,
      studentId: competitionRegistrations.studentId,
      status: competitionRegistrations.status,
      cancelledAt: competitionRegistrations.cancelledAt,
      cancellationReason: competitionRegistrations.cancellationReason,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.teamId, teamId));

const registrationStatusesOfTeam = async (tx: Database, teamId: string): Promise<string[]> => {
  const rows = await registrationRowsOfTeam(tx, teamId);
  return rows.map((row) => row.status);
};

// The one payment of a registered team: the finance_payments row of the captain's registration.
const paymentIdOfTeamCaptain = async (tx: Database, team: FormedTeam): Promise<string> => {
  const rows = await registrationRowsOfTeam(tx, team.teamId);
  const captainRow = rows.find((row) => row.studentId === team.captain.id);
  const [payment] = await tx
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, captainRow!.id));
  return payment!.id;
};

const paymentEventsOf = (tx: Database, paymentId: string) =>
  tx
    .select()
    .from(financePaymentEvents)
    .where(eq(financePaymentEvents.paymentId, paymentId))
    .orderBy(asc(financePaymentEvents.recordedAt), asc(financePaymentEvents.id));

const feeAccrualsOf = (tx: Database, paymentId: string) =>
  tx
    .select()
    .from(financeFeeAccruals)
    .where(eq(financeFeeAccruals.paymentId, paymentId))
    .orderBy(asc(financeFeeAccruals.createdAt), asc(financeFeeAccruals.id));

const proofRowsOfPayment = (tx: Database, paymentId: string) =>
  tx
    .select({ id: financeManualPaymentProofs.id })
    .from(financeManualPaymentProofs)
    .where(eq(financeManualPaymentProofs.paymentId, paymentId));

const noticesOf = (tx: Database, userId: string) =>
  tx
    .select({ title: notifications.title, body: notifications.body })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.type, NOTIFICATION_TYPES.competitionCategoryCancelled),
      ),
    );

// Both cancel notices of a registrant, so a test sees which of the two was written.
const cancelNoticesOf = (tx: Database, userId: string) =>
  tx
    .select({ title: notifications.title, body: notifications.body })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        inArray(notifications.type, [
          NOTIFICATION_TYPES.competitionCancelled,
          NOTIFICATION_TYPES.competitionCategoryCancelled,
        ]),
      ),
    );

const invitationStatusOf = async (tx: Database, invitationId: string): Promise<string> => {
  const [row] = await tx
    .select({ status: teamInvitations.status })
    .from(teamInvitations)
    .where(eq(teamInvitations.id, invitationId));
  return row!.status;
};

// ── Calls ────────────────────────────────────────────────────────────────────────────────────

type Refusal = { status: number; code: string; message: string; details: unknown };

const refusalOf = async (run: () => Promise<unknown>): Promise<Refusal> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof CompetitionError) {
      return {
        status: error.httpStatus,
        code: error.code,
        message: error.message,
        details: error.details,
      };
    }
    throw error;
  }
  throw new Error("expected a refusal");
};

const cancelCabangAt = (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  cabangId: string,
  at: Date,
) => cancelCabangForInsufficientParticipation(actorUserId, competitionId, cabangId, tx, at);

const confirmCabangAt = (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  cabangId: string,
  at: Date,
) => confirmCabangWillProceed(actorUserId, competitionId, cabangId, tx, at);

const refusal = (status: number, code: string, message: string): Refusal => ({
  status,
  code,
  message,
  details: undefined,
});

const clearEnqueueSpies = (): void => {
  for (const spy of Object.values(enqueueSpies)) spy.mockClear();
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("the participation decision lives on each cabang", () => {
  it("P1 counts the entries of one cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const other = await publishedSecondHostCompetition(tx);
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.matematika, "c");
      const kimiaTeam = await formTeamIn(tx, fixture.competitionId, fixture.kimia, "k", 1);
      await registerTeamAtT5(tx, fixture.competitionId, kimiaTeam);

      const biologi = await getCabangParticipationSummary(
        fixture.competitionId,
        fixture.biologi,
        tx,
        T11,
      );
      expect(biologi).toEqual({
        minimumParticipantEntries: 3,
        registrationEndAt: wibInstantOf(10, "23:59"),
        participationConfirmedAt: null,
        participantEntryCount: 2,
        state: "decision_due",
        canCancel: true,
        canConfirmProceed: true,
      });

      const kimia = await getCabangParticipationSummary(
        fixture.competitionId,
        fixture.kimia,
        tx,
        T13,
      );
      expect(kimia).toMatchObject({
        minimumParticipantEntries: 2,
        participantEntryCount: 1,
        state: "decision_due",
      });

      const matematika = await getCabangParticipationSummary(
        fixture.competitionId,
        fixture.matematika,
        tx,
        T13,
      );
      expect(matematika).toMatchObject({
        participantEntryCount: 1,
        state: "not_configured",
        canCancel: false,
      });

      const foreign = await getCabangParticipationSummary(
        fixture.competitionId,
        other.biologi,
        tx,
        T11,
      );
      expect(foreign).toBeNull();
    });
  });

  it("P2 opens a cabang decision at its close and ends it at the event start", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const a = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      const b = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
      const owner = fixture.host.ownerId;

      const beforeClose = await refusalOf(() =>
        cancelCabangAt(tx, owner, fixture.competitionId, fixture.biologi, T5),
      );
      expect(beforeClose).toEqual(refusal(409, DECISION_UNAVAILABLE, NOT_YET_MESSAGE));

      const atEventStart = await refusalOf(() =>
        cancelCabangAt(
          tx,
          owner,
          fixture.competitionId,
          fixture.biologi,
          wibInstantOf(20, "10:00"),
        ),
      );
      expect(atEventStart).toEqual(refusal(409, DECISION_UNAVAILABLE, ALREADY_CONFIRMED_MESSAGE));

      expect(await cabangRowOf(tx, fixture.biologi)).toEqual({
        cancelledAt: null,
        cancellationReason: null,
        participationConfirmedAt: null,
      });
      expect((await registrationRowOf(tx, a.registrationId)).status).toBe("confirmed");
      expect((await registrationRowOf(tx, b.registrationId)).status).toBe("confirmed");
    });
  });

  it("P3 cancels a cabang below its minimum and only that cabang's registrations", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const a = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      const b = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
      const c = await registerIndividualAtT5(tx, fixture.competitionId, fixture.matematika, "c");
      const kimiaTeam = await formTeamIn(tx, fixture.competitionId, fixture.kimia, "k", 1);
      await registerTeamAtT5(tx, fixture.competitionId, kimiaTeam);
      clearEnqueueSpies();

      const result = await cancelCabangAt(
        tx,
        fixture.host.ownerId,
        fixture.competitionId,
        fixture.biologi,
        T11,
      );

      expect(result).toEqual({
        category: {
          id: fixture.biologi,
          cancelledAt: T11,
          cancellationReason: "insufficient_participants",
          participationConfirmedAt: null,
        },
        cancelledRegistrationCount: 2,
        competitionCancelled: false,
      });
      expect(await cabangRowOf(tx, fixture.biologi)).toEqual({
        cancelledAt: T11,
        cancellationReason: "insufficient_participants",
        participationConfirmedAt: null,
      });
      for (const registered of [a, b]) {
        expect(await registrationRowOf(tx, registered.registrationId)).toEqual({
          status: "cancelled",
          cancelledAt: T11,
          cancellationReason: "insufficient_participants",
        });
      }
      expect((await registrationRowOf(tx, c.registrationId)).status).toBe("confirmed");
      expect(await registrationStatusesOfTeam(tx, kimiaTeam.teamId)).toEqual([
        "confirmed",
        "confirmed",
      ]);
      expect(await competitionRowOf(tx, fixture.competitionId)).toMatchObject({
        status: "published",
        cancelledAt: null,
        cancellationReason: null,
      });
      expect(enqueueSpies.enqueueCompetitionCategoryCancelled).toHaveBeenCalledTimes(1);
      expect(enqueueSpies.enqueueCompetitionCategoryCancelled).toHaveBeenCalledWith({
        competitionId: fixture.competitionId,
        categoryId: fixture.biologi,
        epoch: T11.getTime(),
      });
      expect(enqueueSpies.enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId: fixture.competitionId,
        action: "upsert",
      });
      expect(enqueueSpies.enqueueCompetitionCancelled).not.toHaveBeenCalled();
    });
  });

  it("P4 refuses a cabang that met its minimum at its close", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const registered = [
        await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a"),
        await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b"),
        await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "d"),
      ];

      const refused = await refusalOf(() =>
        cancelCabangAt(tx, fixture.host.ownerId, fixture.competitionId, fixture.biologi, T11),
      );

      expect(refused).toEqual(refusal(409, DECISION_UNAVAILABLE, ALREADY_CONFIRMED_MESSAGE));
      expect((await cabangRowOf(tx, fixture.biologi)).cancelledAt).toBeNull();
      for (const entry of registered) {
        expect((await registrationRowOf(tx, entry.registrationId)).status).toBe("confirmed");
      }
    });
  });

  it("P5 confirms a cabang that goes ahead below its minimum, and the decision is then closed", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const a = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      const b = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
      const owner = fixture.host.ownerId;

      const confirmed = await confirmCabangAt(
        tx,
        owner,
        fixture.competitionId,
        fixture.biologi,
        T11,
      );

      expect(confirmed.category.participationConfirmedAt).toEqual(T11);
      expect(confirmed.category.cancelledAt).toBeNull();
      expect(confirmed.cancelledRegistrationCount).toBe(0);
      expect(confirmed.competitionCancelled).toBe(false);
      expect(await cabangRowOf(tx, fixture.biologi)).toMatchObject({
        participationConfirmedAt: T11,
        cancelledAt: null,
      });

      const later = wibInstantOf(11, "10:01");
      const cancelRefusal = await refusalOf(() =>
        cancelCabangAt(tx, owner, fixture.competitionId, fixture.biologi, later),
      );
      const confirmRefusal = await refusalOf(() =>
        confirmCabangAt(tx, owner, fixture.competitionId, fixture.biologi, later),
      );
      const expected = refusal(409, DECISION_UNAVAILABLE, ALREADY_CONFIRMED_MESSAGE);
      expect(cancelRefusal).toEqual(expected);
      expect(confirmRefusal).toEqual(expected);
      expect(await cabangRowOf(tx, fixture.biologi)).toMatchObject({
        participationConfirmedAt: T11,
        cancelledAt: null,
      });
      expect((await registrationRowOf(tx, a.registrationId)).status).toBe("confirmed");
      expect((await registrationRowOf(tx, b.registrationId)).status).toBe("confirmed");
    });
  });

  it("P6 refuses a cabang with no minimum and a cancelled cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const owner = fixture.host.ownerId;
      const c = await registerIndividualAtT5(tx, fixture.competitionId, fixture.matematika, "c");

      const notConfigured = refusal(
        409,
        "competition_participation_not_configured",
        "This competition has no minimum-participation rule",
      );
      expect(
        await refusalOf(() =>
          cancelCabangAt(tx, owner, fixture.competitionId, fixture.matematika, T13),
        ),
      ).toEqual(notConfigured);
      expect(
        await refusalOf(() =>
          confirmCabangAt(tx, owner, fixture.competitionId, fixture.matematika, T13),
        ),
      ).toEqual(notConfigured);
      expect(await cabangRowOf(tx, fixture.matematika)).toMatchObject({
        cancelledAt: null,
        participationConfirmedAt: null,
      });
      expect((await registrationRowOf(tx, c.registrationId)).status).toBe("confirmed");

      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
      await cancelCabangAt(tx, owner, fixture.competitionId, fixture.biologi, T11);

      const alreadyCancelled = refusal(
        409,
        "competition_already_cancelled",
        "This cabang has already been cancelled",
      );
      expect(
        await refusalOf(() =>
          cancelCabangAt(tx, owner, fixture.competitionId, fixture.biologi, T13),
        ),
      ).toEqual(alreadyCancelled);
      expect(
        await refusalOf(() =>
          confirmCabangAt(tx, owner, fixture.competitionId, fixture.biologi, T13),
        ),
      ).toEqual(alreadyCancelled);
      expect(await cabangRowOf(tx, fixture.biologi)).toMatchObject({
        cancelledAt: T11,
        participationConfirmedAt: null,
      });
    });
  });

  it("P7 refuses a cabang of another competition", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const other = await publishedSecondHostCompetition(tx);
      const entrant = await registerIndividualAtT5(tx, other.competitionId, other.biologi, "a");

      const refused = await refusalOf(() =>
        cancelCabangAt(tx, fixture.host.ownerId, fixture.competitionId, other.biologi, T11),
      );

      expect(refused).toEqual(
        refusal(404, "competition_category_not_found", CABANG_NOT_FOUND_MESSAGE),
      );
      expect((await cabangRowOf(tx, other.biologi)).cancelledAt).toBeNull();
      expect((await registrationRowOf(tx, entrant.registrationId)).status).toBe("confirmed");
    });
  });

  it("P8 cancelling the last cabang that is not cancelled cancels the competition", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedTwoCabang(tx, await seedHost(tx));
      const owner = fixture.host.ownerId;
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      const kimiaTeam = await formTeamIn(tx, fixture.competitionId, fixture.kimia, "k", 1);
      await registerTeamAtT5(tx, fixture.competitionId, kimiaTeam);
      clearEnqueueSpies();

      const first = await cancelCabangAt(tx, owner, fixture.competitionId, fixture.biologi, T13);
      expect(first.competitionCancelled).toBe(false);
      expect(await competitionRowOf(tx, fixture.competitionId)).toMatchObject({
        cancelledAt: null,
        cancellationReason: null,
      });

      const lastAt = wibInstantOf(13, "10:01");
      const last = await cancelCabangAt(tx, owner, fixture.competitionId, fixture.kimia, lastAt);
      expect(last.competitionCancelled).toBe(true);
      expect(await competitionRowOf(tx, fixture.competitionId)).toMatchObject({
        status: "published",
        cancelledAt: lastAt,
        cancellationReason: "all_cabang_cancelled",
      });
      expect(enqueueSpies.enqueueCompetitionCategoryCancelled).toHaveBeenCalledTimes(2);
      const enqueuedCabang = enqueueSpies.enqueueCompetitionCategoryCancelled.mock.calls
        .map((call) => (call[0] as { categoryId: string }).categoryId)
        .sort();
      expect(enqueuedCabang).toEqual([fixture.biologi, fixture.kimia].sort());
      expect(enqueueSpies.enqueueCompetitionCancelled).not.toHaveBeenCalled();
    });
  });

  it("P8b cancelling the only cabang sends the competition notice and no cabang notice", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedSecondHostCompetition(tx);
      const entrant = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      clearEnqueueSpies();

      const result = await cancelCabangAt(
        tx,
        fixture.host.ownerId,
        fixture.competitionId,
        fixture.biologi,
        T13,
      );

      expect(result.competitionCancelled).toBe(true);
      expect(enqueueSpies.enqueueCompetitionCategoryCancelled).not.toHaveBeenCalled();
      expect(enqueueSpies.enqueueCompetitionCancelled).toHaveBeenCalledTimes(1);
      const payload = enqueueSpies.enqueueCompetitionCancelled.mock.calls[0]![0] as {
        competitionId: string;
        epoch: number;
      };
      expect(payload).toEqual({ competitionId: fixture.competitionId, epoch: T13.getTime() });
      expect(await competitionRowOf(tx, fixture.competitionId)).toMatchObject({
        cancellationReason: "all_cabang_cancelled",
      });

      routeState.transaction = tx;
      await processCompetitionCancelledJob({
        id: "job_competition_only_cabang",
        data: payload,
      } as unknown as Parameters<typeof processCompetitionCancelledJob>[0]);

      expect(await cancelNoticesOf(tx, entrant.candidate.id)).toEqual([
        {
          title: "Lomba dibatalkan",
          body: '"Olimpiade Sains Nasional" dibatalkan oleh penyelenggara. Alasan: Minimum peserta tidak tercapai.',
        },
      ]);
      expect(emailSpies.sendCompetitionCancelledEmail).toHaveBeenCalledTimes(1);
      expect(emailSpies.sendCompetitionCancelledEmail.mock.calls[0]![0]).toMatchObject({
        recipientId: entrant.candidate.id,
        competitionTitle: "Olimpiade Sains Nasional",
        cancellationReason: "Minimum peserta tidak tercapai.",
      });
      expect(emailSpies.sendCompetitionCategoryCancelledEmail).not.toHaveBeenCalled();
    });
  });

  it("P8c cancelling one of two cabang sends the cabang notice", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedTwoCabang(tx, await seedHost(tx));
      const entrant = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      clearEnqueueSpies();

      const result = await cancelCabangAt(
        tx,
        fixture.host.ownerId,
        fixture.competitionId,
        fixture.biologi,
        T13,
      );

      expect(result.competitionCancelled).toBe(false);
      expect(enqueueSpies.enqueueCompetitionCancelled).not.toHaveBeenCalled();
      expect(enqueueSpies.enqueueCompetitionCategoryCancelled).toHaveBeenCalledTimes(1);
      const payload = enqueueSpies.enqueueCompetitionCategoryCancelled.mock.calls[0]![0] as {
        competitionId: string;
        categoryId: string;
        epoch: number;
      };

      routeState.transaction = tx;
      await processCompetitionCategoryCancelledJob({
        id: "job_cabang_of_two",
        data: payload,
      } as unknown as Parameters<typeof processCompetitionCategoryCancelledJob>[0]);

      expect(await cancelNoticesOf(tx, entrant.candidate.id)).toEqual([
        {
          title: "Cabang lomba dibatalkan",
          body: 'Cabang "Biologi" di "Olimpiade Sains Nasional" dibatalkan oleh penyelenggara. Alasan: Minimum peserta tidak tercapai.',
        },
      ]);
      expect(emailSpies.sendCompetitionCancelledEmail).not.toHaveBeenCalled();
    });
  });

  it("P9 a confirmed cabang keeps the competition running", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedTwoCabang(tx, await seedHost(tx));
      const owner = fixture.host.ownerId;
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      const kimiaTeam = await formTeamIn(tx, fixture.competitionId, fixture.kimia, "k", 1);
      await registerTeamAtT5(tx, fixture.competitionId, kimiaTeam);

      await confirmCabangAt(tx, owner, fixture.competitionId, fixture.kimia, T13);
      const result = await cancelCabangAt(
        tx,
        owner,
        fixture.competitionId,
        fixture.biologi,
        wibInstantOf(13, "10:01"),
      );

      expect(result.competitionCancelled).toBe(false);
      expect(await competitionRowOf(tx, fixture.competitionId)).toMatchObject({
        cancelledAt: null,
        cancellationReason: null,
      });
    });
  });

  it("P10 a cancelled cabang's unpaid payment takes no proof and a verified one stays", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const owner = fixture.host.ownerId;

      const paidTeam = await formTeamIn(tx, fixture.competitionId, fixture.fisika, "f1", 2);
      await registerTeamAtT5(tx, fixture.competitionId, paidTeam);
      const paidPaymentId = await paymentIdOfTeamCaptain(tx, paidTeam);
      const proof = await submitManualPaymentProof(
        {
          paymentId: paidPaymentId,
          submittedByUserId: paidTeam.captain.id,
          r2Key: `payment-proofs/${fixture.competitionId}/${paidPaymentId}/${randomUUID()}`,
          originalFileName: "bukti.jpg",
        },
        tx,
      );
      await verifyManualPaymentProof(fixture.host.institutionId, owner, proof.id, tx);

      const unpaidTeam = await formTeamIn(tx, fixture.competitionId, fixture.fisika, "f2", 2);
      await registerTeamAtT5(tx, fixture.competitionId, unpaidTeam);
      const unpaidPaymentId = await paymentIdOfTeamCaptain(tx, unpaidTeam);

      const eventsBefore = await paymentEventsOf(tx, paidPaymentId);
      const accrualsBefore = await feeAccrualsOf(tx, paidPaymentId);
      expect(eventsBefore.map((event) => event.eventType)).toContain("succeeded");
      expect(accrualsBefore.length).toBeGreaterThan(0);

      const result = await cancelCabangAt(tx, owner, fixture.competitionId, fixture.fisika, T16);
      expect(result.cancelledRegistrationCount).toBe(6);

      const submitError = await submitManualPaymentProof(
        {
          paymentId: unpaidPaymentId,
          submittedByUserId: unpaidTeam.captain.id,
          r2Key: `payment-proofs/${fixture.competitionId}/${unpaidPaymentId}/${randomUUID()}`,
          originalFileName: "bukti.jpg",
        },
        tx,
      ).then(
        () => null,
        (error: unknown) => error,
      );
      expect(submitError).toBeInstanceOf(ManualProofError);
      const manualError = submitError as ManualProofError;
      // The cancel disbanded the team, so its captain is no longer an active member of the payment's
      // group and the payment reads as not found.
      expect(manualError.status).toBe(404);
      expect(manualError.code).toBe("manual_proof_payment_not_found");
      expect(manualError.message).toBe("Pembayaran tidak ditemukan");
      expect(await proofRowsOfPayment(tx, unpaidPaymentId)).toEqual([]);
      expect(await paymentEventsOf(tx, paidPaymentId)).toEqual(eventsBefore);
      expect(await feeAccrualsOf(tx, paidPaymentId)).toEqual(accrualsBefore);
    });
  });

  it("P11 tells each entrant of a cancelled cabang, with the refund line for that cabang's payment group only", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const owner = fixture.host.ownerId;
      const entrantA = await registerIndividualAtT5(
        tx,
        fixture.competitionId,
        fixture.biologi,
        "a",
      );
      const entrantE = await registerIndividualAtT5(
        tx,
        fixture.competitionId,
        fixture.matematika,
        "e",
      );
      await registerIndividualAtT5(
        tx,
        fixture.competitionId,
        fixture.biologi,
        "e",
        entrantE.candidate,
      );
      const paidTeam = await formTeamIn(tx, fixture.competitionId, fixture.fisika, "f1", 2);
      await registerTeamAtT5(tx, fixture.competitionId, paidTeam);
      const paidPaymentId = await paymentIdOfTeamCaptain(tx, paidTeam);
      const proof = await submitManualPaymentProof(
        {
          paymentId: paidPaymentId,
          submittedByUserId: paidTeam.captain.id,
          r2Key: `payment-proofs/${fixture.competitionId}/${paidPaymentId}/${randomUUID()}`,
          originalFileName: "bukti.jpg",
        },
        tx,
      );
      await verifyManualPaymentProof(fixture.host.institutionId, owner, proof.id, tx);
      const unpaidTeam = await formTeamIn(tx, fixture.competitionId, fixture.fisika, "f2", 2);
      await registerTeamAtT5(tx, fixture.competitionId, unpaidTeam);
      clearEnqueueSpies();

      await cancelCabangAt(tx, owner, fixture.competitionId, fixture.biologi, T16);
      await cancelCabangAt(tx, owner, fixture.competitionId, fixture.fisika, T16);

      const payloads = enqueueSpies.enqueueCompetitionCategoryCancelled.mock.calls.map(
        (call) => call[0] as { competitionId: string; categoryId: string; epoch: number },
      );
      expect(payloads).toHaveLength(2);
      routeState.transaction = tx;
      for (const payload of payloads) {
        await processCompetitionCategoryCancelledJob({
          id: `job_cabang_${payload.categoryId}`,
          data: payload,
        } as unknown as Parameters<typeof processCompetitionCategoryCancelledJob>[0]);
      }

      const opening = (title: string): string =>
        `Cabang "${title}" di "Olimpiade Sains Nasional" dibatalkan oleh penyelenggara. Alasan: Minimum peserta tidak tercapai.`;
      for (const entrant of [entrantA, entrantE]) {
        expect(await noticesOf(tx, entrant.candidate.id)).toEqual([
          { title: "Cabang lomba dibatalkan", body: opening("Biologi") },
        ]);
      }
      const fisikaPeople = [paidTeam, unpaidTeam].flatMap((team) => [
        team.captain,
        ...team.members,
      ]);
      expect(fisikaPeople).toHaveLength(6);
      for (const person of fisikaPeople) {
        expect(await noticesOf(tx, person.id)).toEqual([
          {
            title: "Cabang lomba dibatalkan",
            body: `${opening("Fisika")} Hubungi penyelenggara untuk pengembalian dana.`,
          },
        ]);
      }

      const { slug } = await competitionRowOf(tx, fixture.competitionId);
      const sent = emailSpies.sendCompetitionCategoryCancelledEmail.mock.calls.map(
        (call) => call[0] as Record<string, unknown>,
      );
      expect(sent).toHaveLength(8);
      const sentTo = (userId: string) => sent.find((options) => options.recipientId === userId);
      const common = {
        competitionTitle: "Olimpiade Sains Nasional",
        publicCompetition: {
          institutionSlug: fixture.host.institutionSlug,
          competitionSlug: slug,
        },
      };
      for (const entrant of [entrantA, entrantE]) {
        expect(sentTo(entrant.candidate.id)).toMatchObject({
          ...common,
          categoryTitle: "Biologi",
          transferRefundNotice: false,
        });
      }
      for (const person of fisikaPeople) {
        expect(sentTo(person.id)).toMatchObject({
          ...common,
          categoryTitle: "Fisika",
          transferRefundNotice: true,
        });
      }

      const biologiGroup = await loadCompetitionPaymentGroupUserIds(
        fixture.competitionId,
        tx,
        fixture.biologi,
      );
      expect(biologiGroup.has(entrantA.candidate.id)).toBe(false);
      expect(biologiGroup.has(entrantE.candidate.id)).toBe(false);
    });
  });

  it("P12 a removal after the close records the cabang's confirmation before it takes the entry", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
      const d = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "d");

      await removeParticipant(
        {
          actorUserId: fixture.host.ownerId,
          institutionId: fixture.host.institutionId,
          competitionId: fixture.competitionId,
          registrationId: d.registrationId,
          reason: REMOVAL_REASON,
          confirmWholeTeam: false,
          newCaptainUserId: null,
          now: T11,
        },
        tx,
      );

      expect(await cabangRowOf(tx, fixture.biologi)).toMatchObject({
        participationConfirmedAt: T11,
        cancelledAt: null,
      });
      const summary = await getCabangParticipationSummary(
        fixture.competitionId,
        fixture.biologi,
        tx,
        T11,
      );
      expect(summary).toMatchObject({ participantEntryCount: 2, state: "confirmed" });
      expect(
        (await competitionRowOf(tx, fixture.competitionId)).participationConfirmedAt,
      ).toBeNull();
      const refused = await refusalOf(() =>
        cancelCabangAt(
          tx,
          fixture.host.ownerId,
          fixture.competitionId,
          fixture.biologi,
          wibInstantOf(11, "10:01"),
        ),
      );
      expect(refused).toEqual(refusal(409, DECISION_UNAVAILABLE, ALREADY_CONFIRMED_MESSAGE));
    });
  });

  it("P12b a removal before the close records no confirmation", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
      const d = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "d");

      await removeParticipant(
        {
          actorUserId: fixture.host.ownerId,
          institutionId: fixture.host.institutionId,
          competitionId: fixture.competitionId,
          registrationId: d.registrationId,
          reason: REMOVAL_REASON,
          confirmWholeTeam: false,
          newCaptainUserId: null,
          now: T5,
        },
        tx,
      );

      expect((await registrationRowOf(tx, d.registrationId)).status).toBe("cancelled");
      expect((await cabangRowOf(tx, fixture.biologi)).participationConfirmedAt).toBeNull();
    });
  });

  it("P13 the close check keeps the short teams of a cabang whose participation is confirmed", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const shortTeam = await formTeamIn(tx, fixture.competitionId, fixture.kimia, "k1", 0);
      const invitee = await seedCandidate(tx, "invitee");
      const invitationId = await inviteOk(tx, shortTeam.captain, shortTeam.teamId, invitee);
      await registerTeamAtT5(tx, fixture.competitionId, shortTeam);
      await confirmCabangAt(tx, fixture.host.ownerId, fixture.competitionId, fixture.kimia, T13);

      await runTeamCloseCheck(wibInstantOf(13, "11:00"), tx);

      expect(await teamStatusOf(tx, shortTeam.teamId)).toBe("submitted");
      expect(await registrationStatusesOfTeam(tx, shortTeam.teamId)).toEqual(["confirmed"]);
      expect(await invitationStatusOf(tx, invitationId)).toBe("cancelled");
    });
  });

  it("P14 refuses a cabang decision to an institution member and to a stranger", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const a = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
      const stranger = await seedCandidate(tx, "stranger");
      const member = await seedHostMember(tx, fixture.host, "member", "institution_member");

      for (const caller of [stranger, member]) {
        const error = await cancelCabangAt(
          tx,
          caller.id,
          fixture.competitionId,
          fixture.biologi,
          T11,
        ).then(
          () => null,
          (thrown: unknown) => thrown,
        );
        expect(error).toBeInstanceOf(AccessError);
        expect((error as AccessError).status).toBe(403);
        expect((error as AccessError).code).toBe("forbidden");
        expect((error as AccessError).message).toBe("Institution owner/staff access required");
      }

      expect((await cabangRowOf(tx, fixture.biologi)).cancelledAt).toBeNull();
      expect((await registrationRowOf(tx, a.registrationId)).status).toBe("confirmed");
    });
  });

  it("an institution member is refused the four participation decisions", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const a = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
      // The competition's own minimum is planted: the cabang save does not write one.
      await tx
        .update(competitions)
        .set({ minimumParticipantEntries: 3 })
        .where(eq(competitions.id, fixture.competitionId));
      const member = await seedHostMember(tx, fixture.host, "member", "institution_member");
      const decisions = [
        () =>
          cancelCompetitionForInsufficientParticipation(member.id, fixture.competitionId, tx, T16),
        () => confirmCompetitionWillProceed(member.id, fixture.competitionId, tx, T16),
        () => cancelCabangAt(tx, member.id, fixture.competitionId, fixture.biologi, T11),
        () => confirmCabangAt(tx, member.id, fixture.competitionId, fixture.biologi, T11),
      ];

      for (const decide of decisions) {
        const error = await decide().then(
          () => null,
          (thrown: unknown) => thrown,
        );
        expect(error).toBeInstanceOf(AccessError);
        expect((error as AccessError).status).toBe(403);
        expect((error as AccessError).code).toBe("forbidden");
      }

      expect(await competitionRowOf(tx, fixture.competitionId)).toMatchObject({
        status: "published",
        cancelledAt: null,
        participationConfirmedAt: null,
      });
      expect(await cabangRowOf(tx, fixture.biologi)).toMatchObject({
        cancelledAt: null,
        participationConfirmedAt: null,
      });
      expect((await registrationRowOf(tx, a.registrationId)).status).toBe("confirmed");

      // The paired positive: the owner's call on the same rows is not refused, so the member
      // refusals above cannot be passing because the competition or the cabang did not qualify.
      const confirmedCompetition = await confirmCompetitionWillProceed(
        fixture.host.ownerId,
        fixture.competitionId,
        tx,
        T16,
      );
      const confirmedCabang = await confirmCabangAt(
        tx,
        fixture.host.ownerId,
        fixture.competitionId,
        fixture.biologi,
        T11,
      );
      expect(confirmedCompetition.competition.participationConfirmedAt).toEqual(T16);
      expect(confirmedCabang.category.participationConfirmedAt).toEqual(T11);
    });
  });

  it("staff cancels a cabang for too few entries", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const a = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      const b = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
      const staff = await seedHostMember(tx, fixture.host, "staff", "institution_staff");
      clearEnqueueSpies();

      const result = await cancelCabangAt(
        tx,
        staff.id,
        fixture.competitionId,
        fixture.biologi,
        T11,
      );

      expect(result.category.cancelledAt).toEqual(T11);
      expect(result.cancelledRegistrationCount).toBe(2);
      expect((await cabangRowOf(tx, fixture.biologi)).cancelledAt).toEqual(T11);
      expect((await registrationRowOf(tx, a.registrationId)).status).toBe("cancelled");
      expect((await registrationRowOf(tx, b.registrationId)).status).toBe("cancelled");
      expect(enqueueSpies.enqueueCompetitionCategoryCancelled).toHaveBeenCalledTimes(1);
      expect(enqueueSpies.enqueueCompetitionCategoryCancelled).toHaveBeenCalledWith(
        expect.objectContaining({
          competitionId: fixture.competitionId,
          categoryId: fixture.biologi,
        }),
      );
      expect((await competitionRowOf(tx, fixture.competitionId)).cancelledAt).toBeNull();
    });
  });

  it("staff confirms a cabang will proceed", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const a = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      const b = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
      const staff = await seedHostMember(tx, fixture.host, "staff", "institution_staff");

      const result = await confirmCabangAt(
        tx,
        staff.id,
        fixture.competitionId,
        fixture.biologi,
        T11,
      );

      expect(result.category.participationConfirmedAt).toEqual(T11);
      expect(await cabangRowOf(tx, fixture.biologi)).toMatchObject({
        cancelledAt: null,
        participationConfirmedAt: T11,
      });
      expect((await registrationRowOf(tx, a.registrationId)).status).toBe("confirmed");
      expect((await registrationRowOf(tx, b.registrationId)).status).toBe("confirmed");
    });
  });

  it("staff cancels a competition for too few entries", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
      const registrationsMade = 2;
      // The competition's own minimum is planted: the cabang save does not write one.
      await tx
        .update(competitions)
        .set({ minimumParticipantEntries: 3 })
        .where(eq(competitions.id, fixture.competitionId));
      const staff = await seedHostMember(tx, fixture.host, "staff", "institution_staff");
      clearEnqueueSpies();

      const result = await cancelCompetitionForInsufficientParticipation(
        staff.id,
        fixture.competitionId,
        tx,
        T16,
      );

      expect((await competitionRowOf(tx, fixture.competitionId)).cancelledAt).toEqual(T16);
      const registrationStatuses = await tx
        .select({ status: competitionRegistrations.status })
        .from(competitionRegistrations)
        .where(eq(competitionRegistrations.competitionId, fixture.competitionId));
      expect(registrationStatuses).toHaveLength(registrationsMade);
      for (const row of registrationStatuses) expect(row.status).toBe("cancelled");
      expect(result.cancelledRegistrationCount).toBe(registrationsMade);
      expect(enqueueSpies.enqueueCompetitionCancelled).toHaveBeenCalledTimes(1);
      expect(enqueueSpies.enqueueCompetitionCancelled).toHaveBeenCalledWith(
        expect.objectContaining({ competitionId: fixture.competitionId }),
      );
    });
  });

  it("staff confirms a competition will proceed", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const a = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
      await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
      // The competition's own minimum is planted: the cabang save does not write one.
      await tx
        .update(competitions)
        .set({ minimumParticipantEntries: 3 })
        .where(eq(competitions.id, fixture.competitionId));
      const staff = await seedHostMember(tx, fixture.host, "staff", "institution_staff");

      await confirmCompetitionWillProceed(staff.id, fixture.competitionId, tx, T16);

      expect(await competitionRowOf(tx, fixture.competitionId)).toMatchObject({
        participationConfirmedAt: T16,
        cancelledAt: null,
      });
      expect((await registrationRowOf(tx, a.registrationId)).status).toBe("confirmed");
    });
  });

  it("P15 the decision route checks access before it reads the cabang and lets staff through", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const other = await publishedSecondHostCompetition(tx);
      const staff = await seedHostMember(tx, fixture.host, "staff", "institution_staff");
      const member = await seedHostMember(tx, fixture.host, "member", "institution_member");
      const stranger = await seedCandidate(tx, "stranger");
      const errorOfAnswer = (answer: Answer) =>
        answer.body.error as { code?: string; message?: string } | undefined;
      const foreignCabangBody = { decision: "cancel", categoryId: other.biologi };
      clearEnqueueSpies();

      const memberWithForeignCabang = await decideViaRoute(
        tx,
        fixture.host,
        fixture.competitionId,
        foreignCabangBody,
        member.id,
      );
      const strangerWithForeignCabang = await decideViaRoute(
        tx,
        fixture.host,
        fixture.competitionId,
        foreignCabangBody,
        stranger.id,
      );
      const staffWithForeignCabang = await decideViaRoute(
        tx,
        fixture.host,
        fixture.competitionId,
        foreignCabangBody,
        staff.id,
      );
      const staffWithNoCabang = await decideViaRoute(
        tx,
        fixture.host,
        fixture.competitionId,
        { decision: "cancel" },
        staff.id,
      );

      for (const refused of [memberWithForeignCabang, strangerWithForeignCabang]) {
        expect(refused.status).toBe(403);
        expect(errorOfAnswer(refused)).toEqual({
          code: "forbidden",
          message: "Institution owner/staff access required",
        });
      }
      expect(staffWithForeignCabang.status).toBe(404);
      expect(errorOfAnswer(staffWithForeignCabang)).toEqual({
        code: "competition_category_not_found",
        message: CABANG_NOT_FOUND_MESSAGE,
      });
      expect(staffWithNoCabang.status).toBe(400);
      expect(errorOfAnswer(staffWithNoCabang)).toEqual({
        code: "competition_invalid_payload",
        message: "categoryId is required for a competition with more than one cabang",
      });
      expect((await cabangRowOf(tx, fixture.biologi)).cancelledAt).toBeNull();
      expect((await cabangRowOf(tx, other.biologi)).cancelledAt).toBeNull();
      expect(enqueueSpies.enqueueCompetitionCategoryCancelled).not.toHaveBeenCalled();
      expect(enqueueSpies.enqueueCompetitionCancelled).not.toHaveBeenCalled();
    });
  });

  it("a staff member passes the access check on the route and is refused only by the timing", async () => {
    await inRollback(async (tx) => {
      const other = await publishedSecondHostCompetition(tx);
      const entrant = await registerIndividualAtT5(tx, other.competitionId, other.biologi, "a");
      const staff = await seedHostMember(tx, other.host, "staff", "institution_staff");
      clearEnqueueSpies();

      const answer = await decideViaRoute(
        tx,
        other.host,
        other.competitionId,
        { decision: "cancel" },
        staff.id,
      );

      // The route reads the real clock and the close is still ahead, so the answer is the
      // decision-unavailable refusal: access passed and only the timing refused. The row of the
      // competition cannot hold a cancellation before its own close, so no stand-in moves it.
      expect(answer.status).toBe(409);
      expect(answer.body.error).toEqual({
        code: DECISION_UNAVAILABLE,
        message: NOT_YET_MESSAGE,
      });
      expect((await registrationRowOf(tx, entrant.registrationId)).status).toBe("confirmed");
      expect((await cabangRowOf(tx, other.biologi)).cancelledAt).toBeNull();
      expect(enqueueSpies.enqueueCompetitionCancelled).not.toHaveBeenCalled();
    });
  });

  it("P16 a cancelled or a confirmed cabang keeps its close", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedTwoCabang(tx, await seedHost(tx));
      const { host, competitionId } = fixture;
      await cancelCabangAt(tx, host.ownerId, competitionId, fixture.biologi, T11);
      await confirmCabangAt(tx, host.ownerId, competitionId, fixture.kimia, T13);
      const biologiCloseBefore = await cabangCloseOf(tx, fixture.biologi);
      const kimiaCloseBefore = await cabangCloseOf(tx, fixture.kimia);
      const lockedMessage =
        "Tutup pendaftaran cabang ini tidak bisa diubah karena cabang sudah dibatalkan atau terkonfirmasi.";
      const lockedRefusalOf = (answer: Answer) => {
        const error = answer.body.error as
          | { code?: string; message?: string; details?: { fields?: string[] } }
          | undefined;
        return {
          status: answer.status,
          code: error?.code,
          message: error?.message,
          fields: error?.details?.fields,
        };
      };

      const movedCancelledClose = await putCategories(tx, host.ownerId, competitionId, [
        {
          ...BIOLOGI_REQUEST(fixture.biologi),
          registrationEnd: { date: dateAfter(12), time: null },
        },
        { id: fixture.kimia, ...KIMIA_REQUEST() },
      ]);
      const movedConfirmedClose = await putCategories(tx, host.ownerId, competitionId, [
        BIOLOGI_REQUEST(fixture.biologi),
        {
          id: fixture.kimia,
          ...KIMIA_REQUEST(),
          registrationEnd: { date: dateAfter(14), time: null },
        },
      ]);

      expect(lockedRefusalOf(movedCancelledClose)).toEqual({
        status: 409,
        code: "competition_category_close_locked",
        message: lockedMessage,
        fields: ["categories.0.registrationEnd"],
      });
      expect(lockedRefusalOf(movedConfirmedClose)).toEqual({
        status: 409,
        code: "competition_category_close_locked",
        message: lockedMessage,
        fields: ["categories.1.registrationEnd"],
      });
      expect(await cabangCloseOf(tx, fixture.biologi)).toEqual(biologiCloseBefore);
      expect(await cabangCloseOf(tx, fixture.kimia)).toEqual(kimiaCloseBefore);
      expect((await cabangRowOf(tx, fixture.biologi)).cancelledAt).toEqual(T11);
      expect((await cabangRowOf(tx, fixture.kimia)).participationConfirmedAt).toEqual(T13);
    });
  });

  it("P17 a cancelled cabang takes no individual registration", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { host, competitionId } = fixture;
      await cancelCabangAt(tx, host.ownerId, competitionId, fixture.biologi, T11);
      await cancelCabangAt(tx, host.ownerId, competitionId, fixture.kimia, T13);
      const candidate = await seedCandidate(tx, "a");

      const error = await createIndividualRegistration(
        candidate.id,
        competitionId,
        tx,
        T5,
        fixture.biologi,
      ).then(
        () => null,
        (thrown: unknown) => thrown,
      );

      expect(error).toBeInstanceOf(RegistrationError);
      expect({
        status: (error as RegistrationError).status,
        code: (error as RegistrationError).code,
        message: (error as RegistrationError).message,
      }).toEqual({
        status: 409,
        code: "cabang_cancelled",
        message: "Cabang has been cancelled",
      });
      const held = await tx
        .select({ id: competitionRegistrations.id })
        .from(competitionRegistrations)
        .where(
          and(
            eq(competitionRegistrations.competitionId, competitionId),
            eq(competitionRegistrations.studentId, candidate.id),
          ),
        );
      expect(held).toEqual([]);
    });
  });

  it("P18 a cancelled cabang takes no new team", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { host, competitionId } = fixture;
      await cancelCabangAt(tx, host.ownerId, competitionId, fixture.biologi, T11);
      await cancelCabangAt(tx, host.ownerId, competitionId, fixture.kimia, T13);
      const captain = await seedCandidate(tx, "c");

      const answer = await createTeamViaRoute(tx, captain.id, competitionId, {
        name: "Tim Garuda",
        categoryId: fixture.kimia,
      });

      const error = answer.body.error as { code?: string; message?: string } | undefined;
      expect({ status: answer.status, code: error?.code, message: error?.message }).toEqual({
        status: 409,
        code: "cabang_cancelled",
        message: "Cabang has been cancelled",
      });
      const captained = await tx
        .select({ id: teams.id })
        .from(teams)
        .where(eq(teams.captainId, captain.id));
      expect(captained).toEqual([]);
    });
  });

  it("P19 a cancelled cabang's forming team does not register", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const { host, competitionId } = fixture;
      const team = await formTeamIn(tx, competitionId, fixture.kimia, "kimia", 1);
      await cancelCabangAt(tx, host.ownerId, competitionId, fixture.biologi, T11);
      await cancelCabangAt(tx, host.ownerId, competitionId, fixture.kimia, T13);

      const error = await submitTeamRegistration(
        team.captain.id,
        competitionId,
        team.teamId,
        tx,
        T5,
      ).then(
        () => null,
        (thrown: unknown) => thrown,
      );

      expect(error).toBeInstanceOf(TeamError);
      expect({
        status: (error as TeamError).status,
        code: (error as TeamError).code,
        message: (error as TeamError).message,
      }).toEqual({
        status: 409,
        code: "team_not_forming",
        message: "Team is no longer in forming state",
      });
      expect(await teamStatusOf(tx, team.teamId)).toBe("cancelled");
    });
  });

  it("U1 unpublish is refused from the earliest cabang close", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const owner = fixture.host.ownerId;

      const refused = await refusalOf(() =>
        unpublishCompetition(owner, fixture.competitionId, tx, T11),
      );

      expect(refused).toEqual({
        status: 422,
        code: "competition_unpublish_blocked_after_registration_close",
        message: "Cannot withdraw a competition after its registration close",
        details: { fields: ["registrationEndAt"] },
      });
      expect((await competitionRowOf(tx, fixture.competitionId)).status).toBe("published");

      await unpublishCompetition(owner, fixture.competitionId, tx, T5);
      expect((await competitionRowOf(tx, fixture.competitionId)).status).toBe("draft");
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a cancelled cabang and its teams", () => {
  const errorOfAnswer = (answer: Answer): { code?: string; message?: string } =>
    (answer.body.error as { code?: string; message?: string } | undefined) ?? {};

  const registerViaRoute = async (
    tx: Database,
    userId: string,
    competitionId: string,
    categoryId: string,
  ): Promise<Answer> => {
    stageActor(tx, userId);
    const response = await registerRoute(
      new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/registrations`, {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": userId },
        body: JSON.stringify({ categoryId }),
      }),
      { params: Promise.resolve({ competitionId }) },
    );
    return answerOf(response);
  };

  const submitTeamViaRoute = async (
    tx: Database,
    captainId: string,
    competitionId: string,
    teamId: string,
  ): Promise<Answer> => {
    stageActor(tx, captainId);
    const response = await submitTeamRoute(
      new Request(
        `https://lombakita.test/api/v1/competitions/${competitionId}/teams/${teamId}/registrations`,
        { method: "POST", headers: { "X-Expected-User-Id": captainId } },
      ),
      { params: Promise.resolve({ competitionId, teamId }) },
    );
    return answerOf(response);
  };

  // A cabang cancelled while its teams were left standing, which is the state the cancel left
  // before it disbanded them.
  const plantCancelledCabang = async (tx: Database, cabangId: string): Promise<void> => {
    await tx
      .update(competitionCategories)
      .set({ cancelledAt: T13, cancellationReason: INSUFFICIENT_PARTICIPANTS_REASON })
      .where(eq(competitionCategories.id, cabangId));
  };

  const CANCELLED_REFUSAL = {
    status: 409,
    code: "cabang_cancelled",
    message: "Cabang has been cancelled",
  };

  const refusalOfAnswer = (answer: Answer) => ({
    status: answer.status,
    code: errorOfAnswer(answer).code,
    message: errorOfAnswer(answer).message,
  });

  const teamIdsOf = async (tx: Database, cabangId: string): Promise<string[]> => {
    const rows = await tx
      .select({ id: teams.id })
      .from(teams)
      .where(eq(teams.categoryId, cabangId));
    return rows.map((row) => row.id);
  };

  const activeMemberIdsOf = async (tx: Database, teamId: string): Promise<string[]> => {
    const rows = await tx
      .select({ userId: schema.teamMemberships.userId })
      .from(schema.teamMemberships)
      .where(
        and(eq(schema.teamMemberships.teamId, teamId), eq(schema.teamMemberships.status, "active")),
      );
    return rows.map((row) => row.userId);
  };

  const registrationIdsOf = async (tx: Database, cabangId: string): Promise<string[]> => {
    const rows = await tx
      .select({ id: competitionRegistrations.id })
      .from(competitionRegistrations)
      .where(eq(competitionRegistrations.categoryId, cabangId));
    return rows.map((row) => row.id);
  };

  it("CT1 disbands the forming and the registered teams of the cabang it cancels and leaves another cabang's team", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const forming = await formTeamIn(tx, fixture.competitionId, fixture.kimia, "forming", 1);
      const registered = await formTeamIn(
        tx,
        fixture.competitionId,
        fixture.kimia,
        "registered",
        1,
      );
      await registerTeamAtT5(tx, fixture.competitionId, registered);
      const otherCabang = await formTeamIn(tx, fixture.competitionId, fixture.fisika, "other", 2);

      await cancelCabangAt(tx, fixture.host.ownerId, fixture.competitionId, fixture.kimia, T13);

      expect({
        forming: await teamStatusOf(tx, forming.teamId),
        registered: await teamStatusOf(tx, registered.teamId),
        other: await teamStatusOf(tx, otherCabang.teamId),
        formingMembers: await activeMemberIdsOf(tx, forming.teamId),
        otherMembers: (await activeMemberIdsOf(tx, otherCabang.teamId)).length,
      }).toEqual({
        forming: "cancelled",
        registered: "cancelled",
        other: "forming",
        formingMembers: [],
        otherMembers: 3,
      });
    });
  });

  it("CT2 refuses an individual registration in a cancelled cabang and writes nothing", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      await plantCancelledCabang(tx, fixture.biologi);
      const candidate = await seedCandidate(tx, "late");

      const answer = await registerViaRoute(
        tx,
        candidate.id,
        fixture.competitionId,
        fixture.biologi,
      );

      expect(refusalOfAnswer(answer)).toEqual(CANCELLED_REFUSAL);
      expect(await registrationIdsOf(tx, fixture.biologi)).toEqual([]);
    });
  });

  it("CT3 refuses a team created in a cancelled cabang and writes nothing", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      await plantCancelledCabang(tx, fixture.kimia);
      const captain = await seedCandidate(tx, "captain");

      const answer = await createTeamViaRoute(tx, captain.id, fixture.competitionId, {
        name: "Tim Terlambat",
        categoryId: fixture.kimia,
      });

      expect(refusalOfAnswer(answer)).toEqual(CANCELLED_REFUSAL);
      expect(await teamIdsOf(tx, fixture.kimia)).toEqual([]);
    });
  });

  it("CT4 refuses the registration of a forming team of a cancelled cabang and writes nothing", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const team = await formTeamIn(tx, fixture.competitionId, fixture.kimia, "late", 1);
      await plantCancelledCabang(tx, fixture.kimia);

      const answer = await submitTeamViaRoute(
        tx,
        team.captain.id,
        fixture.competitionId,
        team.teamId,
      );

      expect(refusalOfAnswer(answer)).toEqual(CANCELLED_REFUSAL);
      expect(await teamStatusOf(tx, team.teamId)).toBe("forming");
      expect(await registrationIdsOf(tx, fixture.kimia)).toEqual([]);
    });
  });

  it("CT5 refuses accepting an invite to a forming team of a cancelled cabang and adds no member", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const team = await formTeamIn(tx, fixture.competitionId, fixture.kimia, "inviting", 0);
      const invitee = await seedCandidate(tx, "invitee");
      const invitationId = await inviteOk(tx, team.captain, team.teamId, invitee);
      await plantCancelledCabang(tx, fixture.kimia);

      const answer = await acceptViaRoute(tx, invitee.id, invitationId);

      expect(refusalOfAnswer(answer)).toEqual(CANCELLED_REFUSAL);
      expect(await activeMemberIdsOf(tx, team.teamId)).toEqual([team.captain.id]);
    });
  });

  it("CT6 answers cabang_cancelled to an accept of a cabang cancelled after its close, with the clock after the close", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const team = await formTeamIn(tx, fixture.competitionId, fixture.kimia, "inviting", 0);
      const invitee = await seedCandidate(tx, "invitee");
      const invitationId = await inviteOk(tx, team.captain, team.teamId, invitee);
      await cancelCabangAt(tx, fixture.host.ownerId, fixture.competitionId, fixture.kimia, T13);
      // The cancel disbands the cabang's teams and cancels their invites, so an accept that raced
      // the cancel is staged by putting the team and the invite back as the race left them.
      await tx.update(teams).set({ status: "forming" }).where(eq(teams.id, team.teamId));
      await tx
        .update(teamInvitations)
        .set({ status: "pending", expiresAt: new Date(T16.getTime() + DAY_MS) })
        .where(eq(teamInvitations.id, invitationId));

      const thrown = await acceptTeamInvitationForUser(invitationId, invitee.id, tx, T16).then(
        () => null,
        (error: unknown) => error,
      );

      expect(thrown).toBeInstanceOf(TeamError);
      expect({
        code: (thrown as TeamError).code,
        message: (thrown as TeamError).message,
      }).toEqual({ code: "cabang_cancelled", message: "Cabang has been cancelled" });
      expect(await activeMemberIdsOf(tx, team.teamId)).not.toContain(invitee.id);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the participation decision route names its cabang", () => {
  const errorOf = (answer: Answer): { code: string; message: string } =>
    answer.body.error as { code: string; message: string };

  it("DP1 the decision route refuses a cabang decision before its close", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));

      const answer = await decideViaRoute(tx, fixture.host, fixture.competitionId, {
        decision: "cancel",
        categoryId: fixture.biologi,
      });

      expect(answer.status).toBe(409);
      expect(errorOf(answer)).toEqual({ code: DECISION_UNAVAILABLE, message: NOT_YET_MESSAGE });
      expect((await cabangRowOf(tx, fixture.biologi)).cancelledAt).toBeNull();
    });
  });

  it("DP2 the decision route refuses a cabang of another competition and a categoryId that is not text", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const other = await publishedSecondHostCompetition(tx);

      for (const categoryId of [other.biologi, 42]) {
        const answer = await decideViaRoute(tx, fixture.host, fixture.competitionId, {
          decision: "cancel",
          categoryId,
        });
        expect(answer.status).toBe(404);
        expect(errorOf(answer)).toEqual({
          code: "competition_category_not_found",
          message: CABANG_NOT_FOUND_MESSAGE,
        });
      }

      expect((await cabangRowOf(tx, fixture.biologi)).cancelledAt).toBeNull();
      expect((await cabangRowOf(tx, other.biologi)).cancelledAt).toBeNull();
    });
  });

  it("DP3 the decision route asks for a cabang on a competition with several", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));

      const answer = await decideViaRoute(tx, fixture.host, fixture.competitionId, {
        decision: "cancel",
      });

      expect(answer.status).toBe(400);
      expect(errorOf(answer)).toEqual({
        code: "competition_invalid_payload",
        message: "categoryId is required for a competition with more than one cabang",
      });
    });
  });

  it("DP4 the decision route takes the only cabang when the body names none", async () => {
    await inRollback(async (tx) => {
      const other = await publishedSecondHostCompetition(tx);

      const answer = await decideViaRoute(tx, other.host, other.competitionId, {
        decision: "cancel",
      });

      expect(answer.status).toBe(409);
      expect(errorOf(answer)).toEqual({ code: DECISION_UNAVAILABLE, message: NOT_YET_MESSAGE });
      expect((await cabangRowOf(tx, other.biologi)).cancelledAt).toBeNull();
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a removed host takes no participation decision", () => {
  const BLOCKED_CODE = "competition_participation_decision_blocked_trust_removed";
  const BLOCKED_MESSAGE =
    "A host whose trust staff removed cannot decide whether a competition goes ahead";

  type Decide = (tx: Database, actorUserId: string, fixture: FourCabang) => Promise<unknown>;

  const writers: Array<{ writer: string; decide: Decide }> = [
    {
      writer: "cancelling a competition",
      decide: (tx, actorUserId, fixture) =>
        cancelCompetitionForInsufficientParticipation(actorUserId, fixture.competitionId, tx, T16),
    },
    {
      writer: "confirming a competition",
      decide: (tx, actorUserId, fixture) =>
        confirmCompetitionWillProceed(actorUserId, fixture.competitionId, tx, T16),
    },
    {
      writer: "cancelling a cabang",
      decide: (tx, actorUserId, fixture) =>
        cancelCabangAt(tx, actorUserId, fixture.competitionId, fixture.biologi, T11),
    },
    {
      writer: "confirming a cabang",
      decide: (tx, actorUserId, fixture) =>
        confirmCabangAt(tx, actorUserId, fixture.competitionId, fixture.biologi, T11),
    },
  ];

  it.each(writers)(
    "refuses $writer by a removed account and lets another member decide",
    async ({ decide }) => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const a = await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "a");
        await registerIndividualAtT5(tx, fixture.competitionId, fixture.biologi, "b");
        // The competition's own minimum is planted: the cabang save does not write one.
        await tx
          .update(competitions)
          .set({ minimumParticipantEntries: 3 })
          .where(eq(competitions.id, fixture.competitionId));
        const staff = await seedHostMember(tx, fixture.host, "staff", "institution_staff");
        await removeHostTrustAsStaff(tx, fixture.host.ownerId);
        clearEnqueueSpies();

        const refused = await refusalOf(() => decide(tx, fixture.host.ownerId, fixture));

        expect(refused).toEqual(refusal(403, BLOCKED_CODE, BLOCKED_MESSAGE));
        expect(await competitionRowOf(tx, fixture.competitionId)).toMatchObject({
          cancelledAt: null,
          participationConfirmedAt: null,
        });
        expect(await cabangRowOf(tx, fixture.biologi)).toMatchObject({
          cancelledAt: null,
          participationConfirmedAt: null,
        });
        expect((await registrationRowOf(tx, a.registrationId)).status).toBe("confirmed");
        expect(enqueueSpies.enqueueCompetitionCancelled).not.toHaveBeenCalled();
        expect(enqueueSpies.enqueueCompetitionCategoryCancelled).not.toHaveBeenCalled();

        await expect(decide(tx, staff.id, fixture)).resolves.toBeDefined();
      });
    },
  );

  it("answers a removed account on the decision route with the trust refusal", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      await removeHostTrustAsStaff(tx, fixture.host.ownerId);

      const answer = await decideViaRoute(tx, fixture.host, fixture.competitionId, {
        decision: "cancel",
        categoryId: fixture.biologi,
      });

      expect(answer.status).toBe(403);
      expect(answer.body.error).toEqual({ code: BLOCKED_CODE, message: BLOCKED_MESSAGE });
    });
  });
});
