// @vitest-environment node
//
// THE RESULTS OF ONE CABANG ARE PUBLISHED IN ONE ACTION, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. Individuals register
// through createIndividualRegistration, teams are formed through the teams, invitations and accept
// routes and registered by the service the team registrations route calls, drafts are written
// through the result route and published through the single and the bulk publish routes. Every test
// runs inside a transaction that is always rolled back, so nothing it seeds survives it.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionRegistrations,
  competitionResults,
  competitions,
  financeFeeRules,
  institutionAuditLogs,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  teamMemberships,
  teams,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import type { Database } from "@/server/db/client";
import { bulkPublishWaitMessageOf } from "@/lib/competitions/bulk-result-publish-window";
import { refusalMessageFrom } from "@/components/institution/cabang-results-publish-button";
import { ORGANIZER_COMPETITION_PAGE_WORDS } from "@/lib/language/words/organizer-competition-page-words";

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
import { POST as acceptRoute } from "@/app/api/v1/me/invitations/team/[invitationId]/accept/route";
import { POST as inviteRoute } from "@/app/api/v1/teams/[teamId]/invitations/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { PUT as putResultRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/result/route";
import { POST as publishSingleResultRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/result/publish/route";
import { POST as publishCabangResultsRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/results/publish/route";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { createCompetitionReport } from "@/server/competitions/competition-report-service";
import { freezeCompetition } from "@/server/competitions/competition-freeze-service";
import { cancelCabangForInsufficientParticipation } from "@/server/competitions/competition-participation-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import {
  createIndividualRegistration,
  cancelRegistration,
} from "@/server/registrations/registration-service";
import { removeTeamMember } from "@/server/teams/team-service";
import {
  cancelTeamRegistration,
  submitTeamRegistration,
} from "@/server/teams/team-registration-service";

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
const T13 = wibInstantOf(13, "10:00");

const CABANG_NOT_FOUND_MESSAGE = "Cabang tidak ditemukan di lomba ini.";
const GUIDELINE_ITEM = "tanpa-kata-sandi";
const FREEZE_NOTE = "Diminta transfer di luar rekening yang tertulis.";
const REPORT_INPUT = { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" };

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
      email: `cabangresult_${label}_${id}@example.test`,
      username: `cabangresult_${label}_${id}`,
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
      slug: `cabangresult-inst-${id}`,
      institutionType: "company",
      displayName: `Hasil Cabang ${id}`,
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
  const email = `cabangresult_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `cabangresult_${label}_${id}`.toLowerCase(),
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return { id: user!.id, email };
};

// Planted directly: the house plants platform_ops accounts, because no sign-up path creates one.
const seedStaff = async (tx: Database): Promise<string> => {
  const id = uniqueSuffix();
  const [row] = await tx
    .insert(users)
    .values({
      email: `ops_cabangresult_${id}@example.test`,
      username: `ops_cabangresult_${id}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return row!.id;
};

// The host's owner and staff are refused a registration, so a test builds the entry first and
// inserts the membership after.
const seedMembership = async (
  tx: Database,
  institutionId: string,
  userId: string,
  membershipRole: "institution_staff" | "institution_member",
): Promise<void> => {
  await tx
    .insert(institutionMemberships)
    .values({ institutionId, userId, membershipRole, status: "active" });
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

const singlePublishAnswerOf = async (
  tx: Database,
  host: Host,
  competitionId: string,
  registrationId: string,
): Promise<Answer> => {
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
  return answerOf(response);
};

const publishSingleResultViaRoute = async (
  tx: Database,
  host: Host,
  competitionId: string,
  registrationId: string,
): Promise<void> => {
  const answer = await singlePublishAnswerOf(tx, host, competitionId, registrationId);
  expect(answer.status).toBe(200);
};

const publishCabangResultsViaRoute = async (
  tx: Database,
  actorUserId: string,
  institutionSlug: string,
  competitionId: string,
  categoryId: string,
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await publishCabangResultsRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/results/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
        body: JSON.stringify({ categoryId }),
      },
    ),
    { params: Promise.resolve({ institutionSlug, competitionId }) },
  );
  return answerOf(response);
};

const publishCabangResultsAsOwner = (
  tx: Database,
  host: Host,
  competitionId: string,
  categoryId: string,
): Promise<Answer> =>
  publishCabangResultsViaRoute(tx, host.ownerId, host.institutionSlug, competitionId, categoryId);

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

// The four-cabang competition, published: every cabang free, with no minimum.
const publishedFourCabang = async (tx: Database, host: Host): Promise<FourCabang> => {
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const saved = await saveCabang(tx, host, competitionId, [
    {
      id: firstId,
      ...newCabang("Biologi", { registrationEnd: { date: dateAfter(10), time: null } }),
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

const teamStatusOf = async (tx: Database, teamId: string): Promise<string> => {
  const [row] = await tx.select({ status: teams.status }).from(teams).where(eq(teams.id, teamId));
  return row!.status;
};

const registerTeamAtT5 = async (
  tx: Database,
  competitionId: string,
  team: FormedTeam,
): Promise<void> => {
  await submitTeamRegistration(team.captain.id, competitionId, team.teamId, tx, T5);
  expect(await teamStatusOf(tx, team.teamId)).toBe("submitted");
};

const registrationRowsOfTeam = (tx: Database, teamId: string) =>
  tx
    .select({
      id: competitionRegistrations.id,
      studentId: competitionRegistrations.studentId,
      status: competitionRegistrations.status,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.teamId, teamId));

const liveRegistrationIdOfCandidate = async (
  tx: Database,
  teamId: string,
  candidateId: string,
): Promise<string> => {
  const rows = await registrationRowsOfTeam(tx, teamId);
  const live = rows.find((row) => row.studentId === candidateId && row.status !== "cancelled");
  return live!.id;
};

// ── Row readers ──────────────────────────────────────────────────────────────────────────────

const resultRowOf = async (tx: Database, registrationId: string) => {
  const [row] = await tx
    .select({
      resultStatus: competitionResults.resultStatus,
      resultLabel: competitionResults.resultLabel,
      publishedAt: competitionResults.publishedAt,
      updatedAt: competitionResults.updatedAt,
    })
    .from(competitionResults)
    .where(eq(competitionResults.registrationId, registrationId));
  return row ?? null;
};

const resultStatusOf = async (tx: Database, registrationId: string): Promise<string | null> =>
  (await resultRowOf(tx, registrationId))?.resultStatus ?? null;

const publishedAtOf = async (tx: Database, registrationId: string): Promise<Date | null> =>
  (await resultRowOf(tx, registrationId))?.publishedAt ?? null;

const publishedAuditMetadataOf = async (
  tx: Database,
  institutionId: string,
): Promise<Array<Record<string, unknown>>> => {
  const rows = await tx
    .select({ metadata: institutionAuditLogs.metadata })
    .from(institutionAuditLogs)
    .where(
      and(
        eq(institutionAuditLogs.institutionId, institutionId),
        eq(institutionAuditLogs.action, "result_published"),
      ),
    );
  return rows.map((row) => row.metadata as Record<string, unknown>);
};

const competitionCancellationOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select({
      cancelledAt: competitions.cancelledAt,
      cancellationReason: competitions.cancellationReason,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!;
};

const membershipIdOfTeamMember = async (
  tx: Database,
  teamId: string,
  userId: string,
): Promise<string> => {
  const [row] = await tx
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.userId, userId)));
  return row!.id;
};

const liveRowCountOfTeam = async (tx: Database, teamId: string): Promise<number> => {
  const rows = await tx
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, teamId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );
  return rows.length;
};

// ── Calls ────────────────────────────────────────────────────────────────────────────────────

const waitUntilClockPasses = async (instant: Date): Promise<void> => {
  while (Date.now() <= instant.getTime()) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

type Refusal = { status: number; code: string; message: string };

const refusalOfAnswer = (answer: Answer, status: number, code: string): Refusal => {
  expect({
    status: answer.status,
    code: (answer.body.error as { code?: unknown } | undefined)?.code,
  }).toEqual({ status, code });
  const error = answer.body.error as { code: string; message: string };
  return { status: answer.status, code: error.code, message: error.message };
};

const freezeCompetitionOnReport = async (
  tx: Database,
  staffId: string,
  competitionId: string,
): Promise<void> => {
  const reporter = await seedCandidate(tx, "reporter");
  const report = await createCompetitionReport(reporter.id, competitionId, REPORT_INPUT, tx);
  await freezeCompetition(
    staffId,
    competitionId,
    { reportIds: [report.id], guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
    tx,
  );
};

// The competitions here hold several cabang, so only the competition's own dates move: the copy
// helper of the hosted cabang seed refuses a competition that does not hold exactly one.
const moveTheEventEnd = async (
  tx: Database,
  competitionId: string,
  eventEndAt: Date | null,
): Promise<void> => {
  await tx
    .update(competitions)
    .set({
      registrationStartAt: new Date(Date.now() - 10 * DAY_MS),
      registrationEndAt: new Date(Date.now() - 5 * DAY_MS),
      eventStartAt: new Date(Date.now() - 3 * DAY_MS),
      eventEndAt,
    })
    .where(eq(competitions.id, competitionId));
};

const endTheEvent = (tx: Database, competitionId: string): Promise<void> =>
  moveTheEventEnd(tx, competitionId, new Date(Date.now() - DAY_MS));

const eventEndOf = async (tx: Database, competitionId: string): Promise<Date | null> => {
  const [row] = await tx
    .select({ eventEndAt: competitions.eventEndAt })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!.eventEndAt;
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)(
  "the results of one cabang are published in one action",
  () => {
    it("RB1 publishes every draft of the cabang and only that cabang", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrantA = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        const entrantB = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "b");
        const entrantC = await registerIndividualAtT5(tx, competitionId, fixture.matematika, "c");
        const team = await formTeamIn(tx, competitionId, fixture.kimia, "kimia", 1);
        await registerTeamAtT5(tx, competitionId, team);
        const memberL = team.members[0]!;
        const rowOfK = await liveRegistrationIdOfCandidate(tx, team.teamId, team.captain.id);
        const rowOfL = await liveRegistrationIdOfCandidate(tx, team.teamId, memberL.id);
        await draftResultViaRoute(tx, host, competitionId, entrantA.registrationId, "Juara 1");
        await draftResultViaRoute(tx, host, competitionId, entrantB.registrationId, "Juara 2");
        await draftResultViaRoute(tx, host, competitionId, entrantC.registrationId, "Juara 1");
        await draftResultViaRoute(tx, host, competitionId, rowOfK, "Juara 3");
        await endTheEvent(tx, competitionId);

        const answer = await publishCabangResultsAsOwner(tx, host, competitionId, fixture.biologi);

        const publishedAtOfA = await publishedAtOf(tx, entrantA.registrationId);
        const rowOfA = await resultRowOf(tx, entrantA.registrationId);
        const rowOfB = await resultRowOf(tx, entrantB.registrationId);
        expect({
          answer: { status: answer.status, body: answer.body },
          resultOfA: { status: rowOfA?.resultStatus, label: rowOfA?.resultLabel },
          resultOfB: { status: rowOfB?.resultStatus, label: rowOfB?.resultLabel },
          sharedPublishedAt: (await publishedAtOf(tx, entrantB.registrationId))?.getTime(),
          statusOfC: await resultStatusOf(tx, entrantC.registrationId),
          statusOfK: await resultStatusOf(tx, rowOfK),
          resultOfL: await resultRowOf(tx, rowOfL),
        }).toEqual({
          answer: { status: 200, body: { publishedCount: 2, skippedWithoutLabelCount: 0 } },
          resultOfA: { status: "published", label: "Juara 1" },
          resultOfB: { status: "published", label: "Juara 2" },
          sharedPublishedAt: publishedAtOfA?.getTime(),
          statusOfC: "draft",
          statusOfK: "draft",
          resultOfL: null,
        });
        expect(publishedAtOfA).not.toBeNull();
        expect(enqueueSpies.enqueueResultPublished).toHaveBeenCalledTimes(2);
        expect(enqueueSpies.enqueueResultPublished).toHaveBeenCalledWith({
          registrationId: entrantA.registrationId,
          competitionId,
          teamId: undefined,
          publishedAt: publishedAtOfA,
        });
        expect(enqueueSpies.enqueueResultPublished).toHaveBeenCalledWith({
          registrationId: entrantB.registrationId,
          competitionId,
          teamId: undefined,
          publishedAt: publishedAtOfA,
        });
        const audited = (await publishedAuditMetadataOf(tx, host.institutionId))
          .map((metadata) => metadata.registrationId)
          .sort();
        expect(audited).toEqual([entrantA.registrationId, entrantB.registrationId].sort());
      });
    });

    it("RB2 publishes a team once to every member row from its latest draft", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const team = await formTeamIn(tx, competitionId, fixture.kimia, "kimia", 1);
        await registerTeamAtT5(tx, competitionId, team);
        const rowOfK = await liveRegistrationIdOfCandidate(tx, team.teamId, team.captain.id);
        const rowOfL = await liveRegistrationIdOfCandidate(tx, team.teamId, team.members[0]!.id);
        await draftResultViaRoute(tx, host, competitionId, rowOfL, "Juara 2");
        const draftOfL = await resultRowOf(tx, rowOfL);
        await waitUntilClockPasses(draftOfL!.updatedAt);
        await draftResultViaRoute(tx, host, competitionId, rowOfK, "Juara 3");
        await endTheEvent(tx, competitionId);

        const answer = await publishCabangResultsAsOwner(tx, host, competitionId, fixture.kimia);

        const resultOfK = await resultRowOf(tx, rowOfK);
        const resultOfL = await resultRowOf(tx, rowOfL);
        expect({
          answer: { status: answer.status, body: answer.body },
          resultOfK: { status: resultOfK?.resultStatus, label: resultOfK?.resultLabel },
          resultOfL: { status: resultOfL?.resultStatus, label: resultOfL?.resultLabel },
          sharedPublishedAt: resultOfL?.publishedAt?.getTime(),
        }).toEqual({
          answer: { status: 200, body: { publishedCount: 1, skippedWithoutLabelCount: 0 } },
          resultOfK: { status: "published", label: "Juara 3" },
          resultOfL: { status: "published", label: "Juara 3" },
          sharedPublishedAt: resultOfK?.publishedAt?.getTime(),
        });
        expect(resultOfK?.publishedAt).not.toBeNull();
        expect(enqueueSpies.enqueueResultPublished).toHaveBeenCalledTimes(1);
        expect(enqueueSpies.enqueueResultPublished).toHaveBeenCalledWith({
          registrationId: rowOfK,
          competitionId,
          teamId: team.teamId,
          publishedAt: resultOfK?.publishedAt,
        });
        const audited = await publishedAuditMetadataOf(tx, host.institutionId);
        expect(audited).toHaveLength(1);
        expect(audited[0]).toMatchObject({ registrationId: rowOfK, teamId: team.teamId });
      });
    });

    it("RB2b publishes a team's active row only and leaves a cancelled member row's draft unpublished", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const team = await formTeamIn(tx, competitionId, fixture.kimia, "kimia", 1);
        await registerTeamAtT5(tx, competitionId, team);
        const rowOfK = await liveRegistrationIdOfCandidate(tx, team.teamId, team.captain.id);
        const rowOfL = await liveRegistrationIdOfCandidate(tx, team.teamId, team.members[0]!.id);
        await draftResultViaRoute(tx, host, competitionId, rowOfK, "Juara 3");
        await draftResultViaRoute(tx, host, competitionId, rowOfL, "Juara 3");
        await tx
          .update(competitionRegistrations)
          .set({ status: "cancelled", cancelledAt: new Date(), cancellationReason: "Dikeluarkan" })
          .where(eq(competitionRegistrations.id, rowOfL));
        await endTheEvent(tx, competitionId);

        const answer = await publishCabangResultsAsOwner(tx, host, competitionId, fixture.kimia);

        expect({
          answer: { status: answer.status, body: answer.body },
          statusOfK: await resultStatusOf(tx, rowOfK),
          statusOfL: await resultStatusOf(tx, rowOfL),
          publishedRows: (
            await tx
              .select({ id: competitionResults.registrationId })
              .from(competitionResults)
              .where(
                and(
                  eq(competitionResults.competitionId, competitionId),
                  eq(competitionResults.resultStatus, "published"),
                ),
              )
          ).map((row) => row.id),
        }).toEqual({
          answer: { status: 200, body: { publishedCount: 1, skippedWithoutLabelCount: 0 } },
          statusOfK: "published",
          statusOfL: "draft",
          publishedRows: [rowOfK],
        });
      });
    });

    it("RB3 leaves a cancelled registration's draft, a blank draft and an entry with no draft as they are", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrantD = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "d");
        const entrantE = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "e");
        const entrantF = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "f");
        await draftResultViaRoute(tx, host, competitionId, entrantD.registrationId, "Juara 1");
        await draftResultViaRoute(tx, host, competitionId, entrantE.registrationId, "   ");
        await cancelRegistration(
          entrantD.candidate.id,
          competitionId,
          entrantD.registrationId,
          "Berhalangan hadir",
          tx,
        );
        await endTheEvent(tx, competitionId);

        const answer = await publishCabangResultsAsOwner(tx, host, competitionId, fixture.biologi);

        expect({
          answer: { status: answer.status, body: answer.body },
          statusOfD: await resultStatusOf(tx, entrantD.registrationId),
          statusOfE: await resultStatusOf(tx, entrantE.registrationId),
          resultOfF: await resultRowOf(tx, entrantF.registrationId),
          audited: await publishedAuditMetadataOf(tx, host.institutionId),
        }).toEqual({
          answer: { status: 200, body: { publishedCount: 0, skippedWithoutLabelCount: 1 } },
          statusOfD: "draft",
          statusOfE: "draft",
          resultOfF: null,
          audited: [],
        });
        expect(enqueueSpies.enqueueResultPublished).not.toHaveBeenCalled();
      });
    });

    it("RB4 keeps a published result as it is", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrantA = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        const entrantB = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "b");
        await draftResultViaRoute(tx, host, competitionId, entrantA.registrationId, "Juara 1");
        await publishSingleResultViaRoute(tx, host, competitionId, entrantA.registrationId);
        const publishedAtOfAThen = await publishedAtOf(tx, entrantA.registrationId);
        await draftResultViaRoute(tx, host, competitionId, entrantB.registrationId, "Juara 2");
        await endTheEvent(tx, competitionId);

        const answer = await publishCabangResultsAsOwner(tx, host, competitionId, fixture.biologi);

        expect({
          answer: { status: answer.status, body: answer.body },
          publishedAtOfA: (await publishedAtOf(tx, entrantA.registrationId))?.getTime(),
          statusOfB: await resultStatusOf(tx, entrantB.registrationId),
        }).toEqual({
          answer: { status: 200, body: { publishedCount: 1, skippedWithoutLabelCount: 0 } },
          publishedAtOfA: publishedAtOfAThen?.getTime(),
          statusOfB: "published",
        });
        expect(publishedAtOfAThen).not.toBeNull();
      });
    });

    it("RB5 refuses a cabang of another competition", async () => {
      await inRollback(async (tx) => {
        const other = await publishedSecondHostCompetition(tx);
        const entrantG = await registerIndividualAtT5(tx, other.competitionId, other.biologi, "g");
        await draftResultViaRoute(
          tx,
          other.host,
          other.competitionId,
          entrantG.registrationId,
          "Juara 1",
        );
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const entrantA = await registerIndividualAtT5(
          tx,
          fixture.competitionId,
          fixture.biologi,
          "a",
        );
        await draftResultViaRoute(
          tx,
          fixture.host,
          fixture.competitionId,
          entrantA.registrationId,
          "Juara 1",
        );

        const answer = await publishCabangResultsAsOwner(
          tx,
          fixture.host,
          fixture.competitionId,
          other.biologi,
        );

        expect({
          refusal: refusalOfAnswer(answer, 404, "result_category_not_found"),
          statusOfG: await resultStatusOf(tx, entrantG.registrationId),
          statusOfA: await resultStatusOf(tx, entrantA.registrationId),
        }).toEqual({
          refusal: {
            status: 404,
            code: "result_category_not_found",
            message: CABANG_NOT_FOUND_MESSAGE,
          },
          statusOfG: "draft",
          statusOfA: "draft",
        });
      });
    });

    it("RB6 refuses an organizer who holds an entry in the competition", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrantS = await registerIndividualAtT5(tx, competitionId, fixture.matematika, "s");
        await seedMembership(tx, host.institutionId, entrantS.candidate.id, "institution_staff");
        const entrantA = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        await draftResultViaRoute(tx, host, competitionId, entrantA.registrationId, "Juara 1");

        const answer = await publishCabangResultsViaRoute(
          tx,
          entrantS.candidate.id,
          host.institutionSlug,
          competitionId,
          fixture.biologi,
        );

        expect({
          refusal: refusalOfAnswer(answer, 403, "result_actor_is_entrant"),
          statusOfA: await resultStatusOf(tx, entrantA.registrationId),
        }).toEqual({
          refusal: {
            status: 403,
            code: "result_actor_is_entrant",
            message:
              "Anda terdaftar di lomba ini, jadi tidak dapat mengubah atau menerbitkan hasil peserta lain. Minta pemilik atau staf lain untuk melakukannya.",
          },
          statusOfA: "draft",
        });
      });
    });

    it("RB7 refuses an entry the organizer once held", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const captainK = await seedCandidate(tx, "k");
        const memberT = await seedCandidate(tx, "t");
        const memberM = await seedCandidate(tx, "m");
        const teamId = await createTeamOk(
          tx,
          captainK,
          competitionId,
          fixture.kimia,
          "Tim Kimia Uji",
        );
        await joinOk(tx, captainK, teamId, memberT);
        await joinOk(tx, captainK, teamId, memberM);
        await submitTeamRegistration(captainK.id, competitionId, teamId, tx);
        await cancelTeamRegistration(captainK.id, competitionId, teamId, "uji", tx);
        const membershipOfT = await membershipIdOfTeamMember(tx, teamId, memberT.id);
        await removeTeamMember(captainK.id, teamId, membershipOfT, tx);
        await submitTeamRegistration(captainK.id, competitionId, teamId, tx);
        expect(await liveRowCountOfTeam(tx, teamId)).toBeGreaterThan(0);
        await seedMembership(tx, host.institutionId, memberT.id, "institution_staff");
        const liveRowOfK = await liveRegistrationIdOfCandidate(tx, teamId, captainK.id);
        await draftResultViaRoute(tx, host, competitionId, liveRowOfK, "Juara 3");

        const answer = await publishCabangResultsViaRoute(
          tx,
          memberT.id,
          host.institutionSlug,
          competitionId,
          fixture.kimia,
        );

        expect({
          refusal: refusalOfAnswer(answer, 403, "result_own_place"),
          statusOfK: await resultStatusOf(tx, liveRowOfK),
        }).toEqual({
          refusal: {
            status: 403,
            code: "result_own_place",
            message:
              "Anda tidak dapat mengubah atau menerbitkan hasil untuk pendaftaran Anda sendiri.",
          },
          statusOfK: "draft",
        });
      });
    });

    it("RB8 publishes nothing in a cancelled cabang", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedTwoCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrantA = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        await draftResultViaRoute(tx, host, competitionId, entrantA.registrationId, "Juara 1");
        await cancelCabangForInsufficientParticipation(
          host.ownerId,
          competitionId,
          fixture.biologi,
          tx,
          T13,
        );
        await endTheEvent(tx, competitionId);

        const answer = await publishCabangResultsAsOwner(tx, host, competitionId, fixture.biologi);

        expect({
          answer: { status: answer.status, body: answer.body },
          statusOfA: await resultStatusOf(tx, entrantA.registrationId),
          audited: await publishedAuditMetadataOf(tx, host.institutionId),
        }).toEqual({
          answer: { status: 200, body: { publishedCount: 0, skippedWithoutLabelCount: 0 } },
          statusOfA: "draft",
          audited: [],
        });
        expect(enqueueSpies.enqueueResultPublished).not.toHaveBeenCalled();
      });
    });

    it("RB9 refuses a cancelled competition and a frozen one", async () => {
      await inRollback(async (tx) => {
        const host = await seedHost(tx);
        const cancelled = await publishedTwoCabang(tx, host);
        const entrantA = await registerIndividualAtT5(
          tx,
          cancelled.competitionId,
          cancelled.biologi,
          "a",
        );
        await draftResultViaRoute(
          tx,
          host,
          cancelled.competitionId,
          entrantA.registrationId,
          "Juara 1",
        );
        await cancelCabangForInsufficientParticipation(
          host.ownerId,
          cancelled.competitionId,
          cancelled.biologi,
          tx,
          T13,
        );
        await cancelCabangForInsufficientParticipation(
          host.ownerId,
          cancelled.competitionId,
          cancelled.kimia,
          tx,
          wibInstantOf(13, "10:01"),
        );
        const cancellation = await competitionCancellationOf(tx, cancelled.competitionId);
        expect(cancellation.cancellationReason).toBe("all_cabang_cancelled");

        const cancelledAnswer = await publishCabangResultsAsOwner(
          tx,
          host,
          cancelled.competitionId,
          cancelled.biologi,
        );

        expect({
          refusal: refusalOfAnswer(cancelledAnswer, 409, "result_competition_cancelled"),
          statusOfA: await resultStatusOf(tx, entrantA.registrationId),
        }).toEqual({
          refusal: {
            status: 409,
            code: "result_competition_cancelled",
            message: "Results cannot be created or published for a cancelled competition",
          },
          statusOfA: "draft",
        });

        const frozen = await publishedFourCabang(tx, host);
        const entrantB = await registerIndividualAtT5(
          tx,
          frozen.competitionId,
          frozen.biologi,
          "b",
        );
        await draftResultViaRoute(
          tx,
          host,
          frozen.competitionId,
          entrantB.registrationId,
          "Juara 1",
        );
        await freezeCompetitionOnReport(tx, await seedStaff(tx), frozen.competitionId);

        const frozenAnswer = await publishCabangResultsAsOwner(
          tx,
          host,
          frozen.competitionId,
          frozen.biologi,
        );

        expect({
          refusal: refusalOfAnswer(frozenAnswer, 409, "competition_frozen"),
          statusOfB: await resultStatusOf(tx, entrantB.registrationId),
        }).toEqual({
          refusal: {
            status: 409,
            code: "competition_frozen",
            message: "This competition is under review by Lombakita staff",
          },
          statusOfB: "draft",
        });
      });
    });

    it("RB10 refuses a caller who administers no workspace of the slug", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrantA = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        await draftResultViaRoute(tx, host, competitionId, entrantA.registrationId, "Juara 1");
        const outsiderX = await seedCandidate(tx, "x");
        const memberN = await seedCandidate(tx, "n");
        await seedMembership(tx, host.institutionId, memberN.id, "institution_member");
        const expected = {
          status: 403,
          code: "forbidden",
          message: "institution_owner or institution_staff access required",
        };

        const answerOfX = await publishCabangResultsViaRoute(
          tx,
          outsiderX.id,
          host.institutionSlug,
          competitionId,
          fixture.biologi,
        );
        const answerOfN = await publishCabangResultsViaRoute(
          tx,
          memberN.id,
          host.institutionSlug,
          competitionId,
          fixture.biologi,
        );

        expect({
          refusals: [
            refusalOfAnswer(answerOfX, 403, "forbidden"),
            refusalOfAnswer(answerOfN, 403, "forbidden"),
          ],
          statusOfA: await resultStatusOf(tx, entrantA.registrationId),
        }).toEqual({ refusals: [expected, expected], statusOfA: "draft" });
      });
    });

    it("RB11 refuses a competition of another workspace", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const other = await publishedSecondHostCompetition(tx);
        const entrantG = await registerIndividualAtT5(tx, other.competitionId, other.biologi, "g");
        await draftResultViaRoute(
          tx,
          other.host,
          other.competitionId,
          entrantG.registrationId,
          "Juara 1",
        );

        const answer = await publishCabangResultsAsOwner(
          tx,
          fixture.host,
          other.competitionId,
          other.biologi,
        );

        expect({
          refusal: refusalOfAnswer(answer, 404, "result_registration_not_found"),
          statusOfG: await resultStatusOf(tx, entrantG.registrationId),
        }).toEqual({
          refusal: {
            status: 404,
            code: "result_registration_not_found",
            message: "Registration not found",
          },
          statusOfG: "draft",
        });
      });
    });

    it("RB12 the single publish refuses the draft of a cancelled registration", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrantD = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "d");
        await draftResultViaRoute(tx, host, competitionId, entrantD.registrationId, "Juara 1");
        await cancelRegistration(
          entrantD.candidate.id,
          competitionId,
          entrantD.registrationId,
          "Berhalangan hadir",
          tx,
        );

        const answer = await singlePublishAnswerOf(
          tx,
          host,
          competitionId,
          entrantD.registrationId,
        );

        expect({
          refusal: refusalOfAnswer(answer, 409, "result_registration_cancelled"),
          statusOfD: await resultStatusOf(tx, entrantD.registrationId),
          audited: await publishedAuditMetadataOf(tx, host.institutionId),
        }).toEqual({
          refusal: {
            status: 409,
            code: "result_registration_cancelled",
            message: "Results cannot be published for a cancelled registration",
          },
          statusOfD: "draft",
          audited: [],
        });
        expect(enqueueSpies.enqueueResultPublished).not.toHaveBeenCalled();
      });
    });

    it("RB13 refuses the bulk publish while the event end is ahead and changes nothing", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrant = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        await draftResultViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1");
        const storedEnd = await eventEndOf(tx, competitionId);

        const answer = await publishCabangResultsAsOwner(tx, host, competitionId, fixture.biologi);

        const refusal = refusalOfAnswer(answer, 409, "result_publish_before_event_end");
        expect(storedEnd!.getTime()).toBeGreaterThan(Date.now());
        expect(refusal.message).toBe(bulkPublishWaitMessageOf(storedEnd, "id"));
        expect(await resultStatusOf(tx, entrant.registrationId)).toBe("draft");
        expect(await publishedAuditMetadataOf(tx, host.institutionId)).toEqual([]);
        expect(enqueueSpies.enqueueResultPublished).not.toHaveBeenCalled();
      });
    });

    it("RB14 refuses the bulk publish when the competition has no event end", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrant = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        await draftResultViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1");
        await moveTheEventEnd(tx, competitionId, null);

        const answer = await publishCabangResultsAsOwner(tx, host, competitionId, fixture.biologi);

        const refusal = refusalOfAnswer(answer, 409, "result_publish_before_event_end");
        expect(refusal.message).toBe(bulkPublishWaitMessageOf(null, "id"));
        expect(await resultStatusOf(tx, entrant.registrationId)).toBe("draft");
        expect(await publishedAuditMetadataOf(tx, host.institutionId)).toEqual([]);
        expect(enqueueSpies.enqueueResultPublished).not.toHaveBeenCalled();
      });
    });

    it.each([
      ["the event end", false],
      ["no event end", true],
    ])("answers the route with %s, which the button reads", async (_case, hasNoEnd) => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrant = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        await draftResultViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1");
        if (hasNoEnd) await moveTheEventEnd(tx, competitionId, null);
        const storedEnd = await eventEndOf(tx, competitionId);

        const answer = await publishCabangResultsAsOwner(tx, host, competitionId, fixture.biologi);

        const refusal = refusalOfAnswer(answer, 409, "result_publish_before_event_end");
        expect(refusal.message).toBe(bulkPublishWaitMessageOf(storedEnd, "id"));
        expect((answer.body.error as { details?: unknown }).details).toEqual({
          eventEndAt: storedEnd?.toISOString() ?? null,
        });
        const sentenceIn = (language: "id" | "en") =>
          refusalMessageFrom(
            new Response(JSON.stringify(answer.body), { status: answer.status }),
            ORGANIZER_COMPETITION_PAGE_WORDS[language].results,
            language,
          );
        expect(await sentenceIn("en")).toBe(bulkPublishWaitMessageOf(storedEnd, "en"));
        expect(await sentenceIn("id")).toBe(refusal.message);
      });
    });

    it("RB15 judges the end by the instant", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrant = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        await draftResultViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1");

        await moveTheEventEnd(tx, competitionId, new Date(Date.now() + 60 * 1000));
        const beforeTheEnd = await publishCabangResultsAsOwner(
          tx,
          host,
          competitionId,
          fixture.biologi,
        );
        const statusBeforeTheEnd = await resultStatusOf(tx, entrant.registrationId);
        await moveTheEventEnd(tx, competitionId, new Date(Date.now() - 60 * 1000));
        const afterTheEnd = await publishCabangResultsAsOwner(
          tx,
          host,
          competitionId,
          fixture.biologi,
        );

        refusalOfAnswer(beforeTheEnd, 409, "result_publish_before_event_end");
        expect(statusBeforeTheEnd).toBe("draft");
        expect({ status: afterTheEnd.status, body: afterTheEnd.body }).toEqual({
          status: 200,
          body: { publishedCount: 1, skippedWithoutLabelCount: 0 },
        });
        expect(await resultStatusOf(tx, entrant.registrationId)).toBe("published");
      });
    });

    it("RB16 the single publish still publishes one result while the event end is ahead", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedFourCabang(tx, await seedHost(tx));
        const { host, competitionId } = fixture;
        const entrant = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        await draftResultViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1");

        await publishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);

        expect(await resultStatusOf(tx, entrant.registrationId)).toBe("published");
        expect((await eventEndOf(tx, competitionId))!.getTime()).toBeGreaterThan(Date.now());
      });
    });
  },
);
