// @vitest-environment node
//
// THE WINNER MARK, THE FIRST PUBLISHED TIME AND THE REPUBLISH NOTICE, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. Individuals register
// through createIndividualRegistration, teams are formed through the teams, invitations and accept
// routes and registered by the service the team registrations route calls, drafts are written
// through the result route and published and unpublished through the publish and unpublish routes.
// The notice is written by the real result-published job, run on the data the enqueue spy recorded
// for each publish. Every test runs inside a transaction that is always rolled back, so nothing it
// seeds survives it.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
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
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  notifications,
  registrationSeenMarks,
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

const enqueueSpies = vi.hoisted(() => ({
  enqueueResultPublished: vi.fn(),
}));

const emailSpies = vi.hoisted(() => ({
  sendResultPublishedEmail: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues, ...enqueueSpies };
});

vi.mock("@/server/notifications/notification-email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/notifications/notification-email")>()),
  ...emailSpies,
}));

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
import { POST as unpublishResultRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/result/unpublish/route";
import { POST as publishCabangResultsRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/results/publish/route";
import {
  processResultPublishedJob,
  type ResultPublishedJob,
} from "@/server/async/jobs/result-published";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { listCandidateRegistrationsPage } from "@/server/candidate-registrations/candidate-registration-service";
import { markOwnRegistrationSeen } from "@/server/candidate-registrations/registration-seen-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import { getSubmissionViewForRegistration } from "@/server/submissions/submission-service";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  enqueueSpies.enqueueResultPublished.mockReset();
  enqueueSpies.enqueueResultPublished.mockResolvedValue({});
  emailSpies.sendResultPublishedEmail.mockReset();
  emailSpies.sendResultPublishedEmail.mockResolvedValue(undefined);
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
const COMPETITION_TITLE = "Olimpiade Sains Nasional";

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────

type Host = {
  ownerId: string;
  institutionId: string;
  institutionSlug: string;
};

const seedHost = async (tx: Database): Promise<Host> => {
  const id = uniqueSuffix();
  const [owner] = await tx
    .insert(users)
    .values({
      email: `winnerpub_owner_${id}@example.test`,
      username: `winnerpub_owner_${id}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  const ownerId = owner!.id;
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `winnerpub-inst-${id}`,
      institutionType: "company",
      displayName: `Hasil Pemenang ${id}`,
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
  const email = `winnerpub_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `winnerpub_${label}_${id}`.toLowerCase(),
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

const resultRouteContext = (host: Host, competitionId: string, registrationId: string) => ({
  params: Promise.resolve({
    institutionSlug: host.institutionSlug,
    competitionId,
    registrationId,
  }),
});

const putResultViaRoute = async (
  tx: Database,
  host: Host,
  competitionId: string,
  registrationId: string,
  body: Record<string, unknown>,
): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const response = await putResultRoute(
    new Request(resultUrlOf(host, competitionId, registrationId), {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
      body: JSON.stringify(body),
    }),
    resultRouteContext(host, competitionId, registrationId),
  );
  return answerOf(response);
};

const draftWinnerViaRoute = async (
  tx: Database,
  host: Host,
  competitionId: string,
  registrationId: string,
  resultLabel: string,
  isWinner: boolean,
): Promise<void> => {
  const answer = await putResultViaRoute(tx, host, competitionId, registrationId, {
    resultLabel,
    resultNotes: null,
    isWinner,
  });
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
    resultRouteContext(host, competitionId, registrationId),
  );
  const answer = await answerOf(response);
  expect(answer.status).toBe(200);
};

const unpublishViaRoute = async (
  tx: Database,
  host: Host,
  competitionId: string,
  registrationId: string,
): Promise<void> => {
  stageActor(tx, host.ownerId);
  const response = await unpublishResultRoute(
    new Request(`${resultUrlOf(host, competitionId, registrationId)}/unpublish`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
    }),
    resultRouteContext(host, competitionId, registrationId),
  );
  const answer = await answerOf(response);
  expect(answer.status).toBe(200);
};

const publishCabangResultsViaRoute = async (
  tx: Database,
  host: Host,
  competitionId: string,
  categoryId: string,
): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const response = await publishCabangResultsRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/results/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
        body: JSON.stringify({ categoryId }),
      },
    ),
    { params: Promise.resolve({ institutionSlug: host.institutionSlug, competitionId }) },
  );
  return answerOf(response);
};

// The competitions here hold several cabang, so only the competition's own dates move: the copy
// helper of the hosted cabang seed refuses a competition that does not hold exactly one.
const endTheEvent = async (tx: Database, competitionId: string): Promise<void> => {
  await tx
    .update(competitions)
    .set({
      registrationStartAt: new Date(Date.now() - 10 * DAY_MS),
      registrationEndAt: new Date(Date.now() - 5 * DAY_MS),
      eventStartAt: new Date(Date.now() - 3 * DAY_MS),
      eventEndAt: new Date(Date.now() - DAY_MS),
    })
    .where(eq(competitions.id, competitionId));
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
      title: COMPETITION_TITLE,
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

type PublishedCompetition = {
  host: Host;
  competitionId: string;
  biologi: string;
  matematika: string;
  kimia: string;
};

// One published competition: an individual cabang, a cabang open to both and a team cabang.
const publishedCompetition = async (tx: Database): Promise<PublishedCompetition> => {
  const host = await seedHost(tx);
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const answer = await putCategories(tx, host.ownerId, competitionId, [
    {
      id: firstId,
      ...newCabang("Biologi", { registrationEnd: { date: dateAfter(10), time: null } }),
    },
    newCabang("Matematika", { mode: "both", minTeamSize: 2, maxTeamSize: 3 }),
    newCabang("Kimia", {
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 3,
      registrationEnd: { date: dateAfter(12), time: null },
    }),
  ]);
  expect(answer.status).toBe(200);
  const saved = answer.body.categories as StoredCabang[];
  const idOf = (title: string): string => saved.find((cabang) => cabang.title === title)!.id;
  const published = await publishAs(tx, host, competitionId);
  expect(published.status).toBe(200);
  return {
    host,
    competitionId,
    biologi: idOf("Biologi"),
    matematika: idOf("Matematika"),
    kimia: idOf("Kimia"),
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

const formTeamIn = async (
  tx: Database,
  competitionId: string,
  cabangId: string,
  label: string,
  joinedMemberCount: number,
): Promise<FormedTeam> => {
  const captain = await seedCandidate(tx, `${label}captain`);
  const created = await createTeamViaRoute(tx, captain.id, competitionId, {
    name: `Tim ${label} ${uniqueSuffix()}`,
    categoryId: cabangId,
  });
  expect(created.status).toBe(201);
  const teamId = (created.body.team as { id: string }).id;
  const members: Candidate[] = [];
  for (let index = 0; index < joinedMemberCount; index++) {
    const member = await seedCandidate(tx, `${label}member`);
    await joinOk(tx, captain, teamId, member);
    members.push(member);
  }
  return { captain, members, teamId };
};

const registerTeamAtT5 = async (
  tx: Database,
  competitionId: string,
  team: FormedTeam,
): Promise<void> => {
  await submitTeamRegistration(team.captain.id, competitionId, team.teamId, tx, T5);
  const [row] = await tx
    .select({ status: teams.status })
    .from(teams)
    .where(eq(teams.id, team.teamId));
  expect(row!.status).toBe("submitted");
};

const liveRegistrationIdOfCandidate = async (
  tx: Database,
  teamId: string,
  candidateId: string,
): Promise<string> => {
  const rows = await tx
    .select({
      id: competitionRegistrations.id,
      studentId: competitionRegistrations.studentId,
      status: competitionRegistrations.status,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.teamId, teamId));
  const live = rows.find((row) => row.studentId === candidateId && row.status !== "cancelled");
  return live!.id;
};

// ── Row readers ──────────────────────────────────────────────────────────────────────────────

const resultRowOf = async (tx: Database, registrationId: string) => {
  const [row] = await tx
    .select({
      resultStatus: competitionResults.resultStatus,
      isWinner: competitionResults.isWinner,
      publishedAt: competitionResults.publishedAt,
      firstPublishedAt: competitionResults.firstPublishedAt,
    })
    .from(competitionResults)
    .where(eq(competitionResults.registrationId, registrationId));
  return row!;
};

const timeOf = (instant: Date | null): number | null => instant?.getTime() ?? null;

const inboxRowsOf = async (tx: Database, userId: string) =>
  tx
    .select({ title: notifications.title, body: notifications.body })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, "result_published")));

const resultNoticeLinkOf = async (tx: Database, userId: string): Promise<string | null> => {
  const rows = await tx
    .select({ registrationId: notifications.registrationId })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, "result_published")));
  expect(rows).toHaveLength(1);
  return rows[0]!.registrationId;
};

const waitUntilClockPasses = async (instant: Date): Promise<void> => {
  while (Date.now() <= instant.getTime()) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

// The job runs on the data the enqueue spy recorded for the nth publish of the test.
const runResultPublishedJobFor = async (tx: Database, nthPublish: number): Promise<void> => {
  const recorded = enqueueSpies.enqueueResultPublished.mock.calls[nthPublish]?.[0];
  expect(recorded).toBeDefined();
  routeState.transaction = tx;
  await processResultPublishedJob({
    id: `job-${nthPublish}`,
    data: recorded,
  } as unknown as ResultPublishedJob);
};

const FIRST_NOTICE = {
  title: "Hasil diumumkan",
  body: `Hasil lomba "${COMPETITION_TITLE}" telah diumumkan.`,
};
const REPUBLISH_NOTICE = {
  title: "Hasil diperbarui",
  body: `Hasil lomba "${COMPETITION_TITLE}" diperbarui.`,
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("the winner mark and the first published time", () => {
  it("the draft route stores the winner mark and returns it", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, biologi } = await publishedCompetition(tx);
      const entrant = await registerIndividualAtT5(tx, competitionId, biologi, "draft");

      const marked = await putResultViaRoute(tx, host, competitionId, entrant.registrationId, {
        resultLabel: "Juara 1",
        resultNotes: null,
        isWinner: true,
      });
      const afterMarked = await resultRowOf(tx, entrant.registrationId);
      const refused = await putResultViaRoute(tx, host, competitionId, entrant.registrationId, {
        resultLabel: "Juara 1",
        resultNotes: null,
        isWinner: "ya",
      });
      const afterRefused = await resultRowOf(tx, entrant.registrationId);
      await putResultViaRoute(tx, host, competitionId, entrant.registrationId, {
        resultLabel: "Juara 1",
        resultNotes: null,
      });
      const afterOmitted = await resultRowOf(tx, entrant.registrationId);

      expect({
        markedStatus: marked.status,
        returnedMark: (marked.body.result as { isWinner: boolean }).isWinner,
        storedAfterMarked: afterMarked.isWinner,
        refusedStatus: refused.status,
        refusedCode: (refused.body.error as { code: string }).code,
        storedAfterRefused: afterRefused.isWinner,
        storedAfterOmitted: afterOmitted.isWinner,
      }).toEqual({
        markedStatus: 200,
        returnedMark: true,
        storedAfterMarked: true,
        refusedStatus: 400,
        refusedCode: "result_invalid_payload",
        storedAfterRefused: true,
        storedAfterOmitted: false,
      });
    });
  });

  it("an individual publish keeps the mark and stores the first published time equal to the published time", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, biologi } = await publishedCompetition(tx);
      const entrant = await registerIndividualAtT5(tx, competitionId, biologi, "single");
      await draftWinnerViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1", true);

      await publishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);

      const row = await resultRowOf(tx, entrant.registrationId);
      expect(row.resultStatus).toBe("published");
      expect(row.isWinner).toBe(true);
      expect(row.firstPublishedAt).not.toBeNull();
      expect(timeOf(row.firstPublishedAt)).toBe(timeOf(row.publishedAt));
    });
  });

  it("an unpublish keeps the mark and the first published time, and a republish keeps the first one", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, biologi } = await publishedCompetition(tx);
      const entrant = await registerIndividualAtT5(tx, competitionId, biologi, "again");
      await draftWinnerViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1", true);
      await publishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);
      const firstTime = (await resultRowOf(tx, entrant.registrationId)).firstPublishedAt!;

      await unpublishViaRoute(tx, host, competitionId, entrant.registrationId);
      const afterUnpublish = await resultRowOf(tx, entrant.registrationId);
      await waitUntilClockPasses(firstTime);
      await draftWinnerViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1", false);
      await publishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);
      const afterRepublish = await resultRowOf(tx, entrant.registrationId);

      expect({
        unpublished: {
          status: afterUnpublish.resultStatus,
          publishedAt: afterUnpublish.publishedAt,
          isWinner: afterUnpublish.isWinner,
          firstPublishedAt: timeOf(afterUnpublish.firstPublishedAt),
        },
        republished: {
          firstPublishedAt: timeOf(afterRepublish.firstPublishedAt),
          publishedLater: timeOf(afterRepublish.publishedAt)! > firstTime.getTime(),
          isWinner: afterRepublish.isWinner,
        },
      }).toEqual({
        unpublished: {
          status: "draft",
          publishedAt: null,
          isWinner: true,
          firstPublishedAt: firstTime.getTime(),
        },
        republished: {
          firstPublishedAt: firstTime.getTime(),
          publishedLater: true,
          isWinner: false,
        },
      });
    });
  });

  it("a team publish writes the captain's draft mark onto every member row", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, kimia } = await publishedCompetition(tx);
      const team = await formTeamIn(tx, competitionId, kimia, "kimia", 2);
      await registerTeamAtT5(tx, competitionId, team);
      const captainRow = await liveRegistrationIdOfCandidate(tx, team.teamId, team.captain.id);
      const memberRows = [
        await liveRegistrationIdOfCandidate(tx, team.teamId, team.members[0]!.id),
        await liveRegistrationIdOfCandidate(tx, team.teamId, team.members[1]!.id),
      ];
      const allRows = [captainRow, ...memberRows];
      await draftWinnerViaRoute(tx, host, competitionId, captainRow, "Juara 1", true);

      await publishSingleResultViaRoute(tx, host, competitionId, captainRow);
      const published = [];
      for (const registrationId of allRows) published.push(await resultRowOf(tx, registrationId));
      await unpublishViaRoute(tx, host, competitionId, captainRow);
      await waitUntilClockPasses(published[0]!.publishedAt!);
      await draftWinnerViaRoute(tx, host, competitionId, captainRow, "Juara 1", false);
      await publishSingleResultViaRoute(tx, host, competitionId, captainRow);
      const republished = [];
      for (const registrationId of allRows) republished.push(await resultRowOf(tx, registrationId));

      expect({
        firstPublish: published.map((row) => ({
          status: row.resultStatus,
          isWinner: row.isWinner,
          firstEqualsPublished: timeOf(row.firstPublishedAt) === timeOf(row.publishedAt),
        })),
        republish: republished.map((row) => ({
          status: row.resultStatus,
          isWinner: row.isWinner,
        })),
        firstTimesKept: republished.map((row) => timeOf(row.firstPublishedAt)),
      }).toEqual({
        firstPublish: allRows.map(() => ({
          status: "published",
          isWinner: true,
          firstEqualsPublished: true,
        })),
        republish: allRows.map(() => ({ status: "published", isWinner: false })),
        firstTimesKept: published.map((row) => timeOf(row.firstPublishedAt)),
      });
    });
  });

  it("the cabang publish writes each draft's mark", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, matematika } = await publishedCompetition(tx);
      const marked = await registerIndividualAtT5(tx, competitionId, matematika, "marked");
      const unmarked = await registerIndividualAtT5(tx, competitionId, matematika, "unmarked");
      const team = await formTeamIn(tx, competitionId, matematika, "math", 1);
      await registerTeamAtT5(tx, competitionId, team);
      const captainRow = await liveRegistrationIdOfCandidate(tx, team.teamId, team.captain.id);
      const memberRow = await liveRegistrationIdOfCandidate(tx, team.teamId, team.members[0]!.id);
      await draftWinnerViaRoute(tx, host, competitionId, marked.registrationId, "Juara 1", true);
      await draftWinnerViaRoute(
        tx,
        host,
        competitionId,
        unmarked.registrationId,
        "Harapan 1",
        false,
      );
      await draftWinnerViaRoute(tx, host, competitionId, captainRow, "Juara 2", true);
      await endTheEvent(tx, competitionId);

      const answer = await publishCabangResultsViaRoute(tx, host, competitionId, matematika);

      const rows = {
        marked: await resultRowOf(tx, marked.registrationId),
        unmarked: await resultRowOf(tx, unmarked.registrationId),
        captain: await resultRowOf(tx, captainRow),
        member: await resultRowOf(tx, memberRow),
      };
      expect(answer.status).toBe(200);
      expect(
        Object.entries(rows).map(([name, row]) => ({
          name,
          status: row.resultStatus,
          isWinner: row.isWinner,
          firstEqualsPublished: timeOf(row.firstPublishedAt) === timeOf(row.publishedAt),
        })),
      ).toEqual([
        { name: "marked", status: "published", isWinner: true, firstEqualsPublished: true },
        { name: "unmarked", status: "published", isWinner: false, firstEqualsPublished: true },
        { name: "captain", status: "published", isWinner: true, firstEqualsPublished: true },
        { name: "member", status: "published", isWinner: true, firstEqualsPublished: true },
      ]);
    });
  });

  it("a member who joins after the first publish gets the first published time of the republish and the others keep theirs", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, kimia } = await publishedCompetition(tx);
      const team = await formTeamIn(tx, competitionId, kimia, "late", 1);
      await registerTeamAtT5(tx, competitionId, team);
      const captainRow = await liveRegistrationIdOfCandidate(tx, team.teamId, team.captain.id);
      const memberRow = await liveRegistrationIdOfCandidate(tx, team.teamId, team.members[0]!.id);
      await draftWinnerViaRoute(tx, host, competitionId, captainRow, "Juara 1", true);
      await publishSingleResultViaRoute(tx, host, competitionId, captainRow);
      const firstTime = (await resultRowOf(tx, captainRow)).firstPublishedAt!;
      await unpublishViaRoute(tx, host, competitionId, captainRow);
      const latecomer = await seedCandidate(tx, "latecomer");
      await joinOk(tx, team.captain, team.teamId, latecomer);
      const latecomerRow = await liveRegistrationIdOfCandidate(tx, team.teamId, latecomer.id);
      await waitUntilClockPasses(firstTime);

      await publishSingleResultViaRoute(tx, host, competitionId, captainRow);

      const captain = await resultRowOf(tx, captainRow);
      const member = await resultRowOf(tx, memberRow);
      const late = await resultRowOf(tx, latecomerRow);
      expect({
        captainFirst: timeOf(captain.firstPublishedAt),
        memberFirst: timeOf(member.firstPublishedAt),
        lateFirstIsNewPublish: timeOf(late.firstPublishedAt) === timeOf(late.publishedAt),
        lateFirstIsLater: timeOf(late.firstPublishedAt)! > firstTime.getTime(),
      }).toEqual({
        captainFirst: firstTime.getTime(),
        memberFirst: firstTime.getTime(),
        lateFirstIsNewPublish: true,
        lateFirstIsLater: true,
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the notice a result publish writes to the inbox", () => {
  it("a first publish tells the candidate Hasil diumumkan", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, biologi } = await publishedCompetition(tx);
      const entrant = await registerIndividualAtT5(tx, competitionId, biologi, "first");
      await draftWinnerViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1", true);
      await publishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);

      await runResultPublishedJobFor(tx, 0);

      expect(await inboxRowsOf(tx, entrant.candidate.id)).toEqual([FIRST_NOTICE]);
    });
  });

  it("a republish tells the candidate Hasil diperbarui", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, biologi } = await publishedCompetition(tx);
      const entrant = await registerIndividualAtT5(tx, competitionId, biologi, "second");
      await draftWinnerViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1", true);
      await publishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);
      const firstTime = (await resultRowOf(tx, entrant.registrationId)).firstPublishedAt!;
      await unpublishViaRoute(tx, host, competitionId, entrant.registrationId);
      await waitUntilClockPasses(firstTime);
      await publishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);

      await runResultPublishedJobFor(tx, 1);

      expect(await inboxRowsOf(tx, entrant.candidate.id)).toEqual([REPUBLISH_NOTICE]);
    });
  });

  it("a team republish gives every member the same notice, a late joiner included", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId, kimia } = await publishedCompetition(tx);
      const team = await formTeamIn(tx, competitionId, kimia, "notice", 1);
      await registerTeamAtT5(tx, competitionId, team);
      const captainRow = await liveRegistrationIdOfCandidate(tx, team.teamId, team.captain.id);
      await draftWinnerViaRoute(tx, host, competitionId, captainRow, "Juara 1", true);
      await publishSingleResultViaRoute(tx, host, competitionId, captainRow);
      const firstTime = (await resultRowOf(tx, captainRow)).firstPublishedAt!;
      await unpublishViaRoute(tx, host, competitionId, captainRow);
      const latecomer = await seedCandidate(tx, "noticelate");
      await joinOk(tx, team.captain, team.teamId, latecomer);
      await waitUntilClockPasses(firstTime);
      await publishSingleResultViaRoute(tx, host, competitionId, captainRow);

      await runResultPublishedJobFor(tx, 1);

      const recipients = [team.captain, team.members[0]!, latecomer];
      const inboxes = [];
      for (const recipient of recipients) inboxes.push(await inboxRowsOf(tx, recipient.id));
      expect(inboxes).toEqual([[REPUBLISH_NOTICE], [REPUBLISH_NOTICE], [REPUBLISH_NOTICE]]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)(
  "the result notice marks the dashboard row until the registration is opened",
  () => {
    it("an individual publish links the notice to the entrant's registration and marks the row unseen until it is opened", async () => {
      await inRollback(async (tx) => {
        const { host, competitionId, biologi } = await publishedCompetition(tx);
        const entrant = await registerIndividualAtT5(tx, competitionId, biologi, "mark");
        await draftWinnerViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1", true);
        await publishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);

        await runResultPublishedJobFor(tx, 0);

        expect(await resultNoticeLinkOf(tx, entrant.candidate.id)).toBe(entrant.registrationId);
        const unseenRead = await listCandidateRegistrationsPage(entrant.candidate.id, 1, tx);
        expect(unseenRead.registrations).toHaveLength(1);
        expect(unseenRead.registrations[0]).toMatchObject({
          id: entrant.registrationId,
          unseen: true,
          newestActivity: { type: "result_published" },
        });
        expect(unseenRead.unseenCount).toBe(1);

        await markOwnRegistrationSeen(entrant.registrationId, entrant.candidate.id, tx);

        const seenRead = await listCandidateRegistrationsPage(entrant.candidate.id, 1, tx);
        expect(seenRead.registrations[0]!.unseen).toBe(false);
        expect(seenRead.unseenCount).toBe(0);
      });
    });

    it("a team publish links each member's notice to that member's own row", async () => {
      await inRollback(async (tx) => {
        const { host, competitionId, kimia } = await publishedCompetition(tx);
        const team = await formTeamIn(tx, competitionId, kimia, "link", 1);
        await registerTeamAtT5(tx, competitionId, team);
        const captainRow = await liveRegistrationIdOfCandidate(tx, team.teamId, team.captain.id);
        await draftWinnerViaRoute(tx, host, competitionId, captainRow, "Juara 1", true);
        await publishSingleResultViaRoute(tx, host, competitionId, captainRow);

        await runResultPublishedJobFor(tx, 0);

        const member = team.members[0]!;
        const memberRow = await liveRegistrationIdOfCandidate(tx, team.teamId, member.id);
        expect(memberRow).not.toBe(captainRow);
        expect(await resultNoticeLinkOf(tx, team.captain.id)).toBe(captainRow);
        expect(await resultNoticeLinkOf(tx, member.id)).toBe(memberRow);
      });
    });

    it("a teammate opening the captain's registration marks nothing, and the member's own row stays unseen", async () => {
      await inRollback(async (tx) => {
        const { host, competitionId, kimia } = await publishedCompetition(tx);
        const team = await formTeamIn(tx, competitionId, kimia, "peek", 1);
        await registerTeamAtT5(tx, competitionId, team);
        const captainRow = await liveRegistrationIdOfCandidate(tx, team.teamId, team.captain.id);
        await draftWinnerViaRoute(tx, host, competitionId, captainRow, "Juara 1", true);
        await publishSingleResultViaRoute(tx, host, competitionId, captainRow);
        await runResultPublishedJobFor(tx, 0);
        const member = team.members[0]!;
        const memberRow = await liveRegistrationIdOfCandidate(tx, team.teamId, member.id);

        const admitted = await getSubmissionViewForRegistration(captainRow, member.id, tx);
        expect(admitted).not.toBeNull();
        await markOwnRegistrationSeen(captainRow, member.id, tx);

        const marks = await tx
          .select({ registrationId: registrationSeenMarks.registrationId })
          .from(registrationSeenMarks)
          .where(
            and(
              eq(registrationSeenMarks.registrationId, captainRow),
              eq(registrationSeenMarks.userId, member.id),
            ),
          );
        expect(marks).toEqual([]);
        const markedAnywhere = await tx
          .select({ registrationId: registrationSeenMarks.registrationId })
          .from(registrationSeenMarks)
          .where(eq(registrationSeenMarks.userId, member.id));
        expect(markedAnywhere).toEqual([]);
        const captainMarks = await tx
          .select({ registrationId: registrationSeenMarks.registrationId })
          .from(registrationSeenMarks)
          .where(eq(registrationSeenMarks.registrationId, captainRow));
        expect(captainMarks).toEqual([]);

        const memberRead = await listCandidateRegistrationsPage(member.id, 1, tx);
        expect(memberRead.registrations.find((item) => item.id === memberRow)!.unseen).toBe(true);
        expect(memberRead.unseenCount).toBe(1);
        const captainRead = await listCandidateRegistrationsPage(team.captain.id, 1, tx);
        expect(captainRead.unseenCount).toBe(1);

        await markOwnRegistrationSeen(memberRow, member.id, tx);

        expect((await listCandidateRegistrationsPage(member.id, 1, tx)).unseenCount).toBe(0);
        expect((await listCandidateRegistrationsPage(team.captain.id, 1, tx)).unseenCount).toBe(1);
      });
    });
  },
);
