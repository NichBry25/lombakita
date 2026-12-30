// @vitest-environment node
//
// THE WINDOWS BOUND TO A REGISTRATION CLOSE READ THE CLOSE OF THE REGISTRATION'S CABANG, AGAINST A
// REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. Individuals register
// through the registrations route, teams are created, joined and invited through the teams,
// invitations and accept routes, and a team is registered by the service the team registrations
// route calls. Every test runs inside a transaction that is always rolled back, so nothing it
// seeds survives it.
//
// A service call at a moment other than the run's clock gets the test transaction as its database
// and that moment as its clock.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionDocumentRequests,
  competitionParticipantRemovals,
  competitionRegistrations,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  notifications,
  teamCaptainOffers,
  teamInvitations,
  teamMemberships,
  teams,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { membershipIdOf } from "@/server/testing/team-seed";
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
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

const noticeSpies = vi.hoisted(() => ({
  sendTeamCloseNoticeEmail: vi.fn(),
}));

vi.mock("@/server/teams/team-close-notices", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/teams/team-close-notices")>();
  return { ...actual, ...noticeSpies };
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
import { POST as createTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/route";
import { POST as acceptRoute } from "@/app/api/v1/me/invitations/team/[invitationId]/accept/route";
import { POST as inviteRoute } from "@/app/api/v1/teams/[teamId]/invitations/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { formatWib } from "@/lib/dates/date-format";
import {
  processTeamJoinReminderJob,
  type TeamJoinReminderJob,
} from "@/server/async/jobs/team-join-reminder";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import {
  getParticipantRemovalPanelData,
  removeParticipant,
  undoParticipantRemoval,
} from "@/server/participants/participant-removal-service";
import { ParticipantRemovalError } from "@/server/participants/participant-removal-core";
import { createDocumentRequestsForRegistrations } from "@/server/registration-documents/registration-document-service";
import { RegistrationDocumentError } from "@/server/registration-documents/registration-document-core";
import { countUnreadInboxItems, listUserInbox } from "@/server/notifications/inbox-service";
import {
  expireCaptainOffersPastRegistrationClose,
  offerCaptainRole,
  readTeamCaptainHandOverState,
} from "@/server/teams/team-captain-offer-service";
import {
  remindCaptainsBeforeClose,
  runTeamCloseCheck,
  TEAM_BELOW_MINIMUM_CANCELLATION_REASON,
} from "@/server/teams/team-close-check-service";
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
  noticeSpies.sendTeamCloseNoticeEmail.mockReset();
  noticeSpies.sendTeamCloseNoticeEmail.mockResolvedValue(undefined);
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
const KIMIA_CLOSE = wibInstantOf(12, "23:59");
const FISIKA_CLOSE = wibInstantOf(15, "23:59");
const RA = wibInstantOf(12, "21:59");
const RB = wibInstantOf(15, "21:59");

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
      email: `cabangwindows_${label}_${id}@example.test`,
      username: `cabangwindows_${label}_${id}`,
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
      slug: `cabangwindows-inst-${id}`,
      institutionType: "company",
      displayName: `Jendela Cabang ${id}`,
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
  const email = `cabangwindows_${label}_${id}@example.test`.toLowerCase();
  const username = `cabangwindows_${label}_${id}`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username,
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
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
  const response = await publishRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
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

// ── Competitions ─────────────────────────────────────────────────────────────────────────────

// A cabang request that passes every rule of a draft and of the publish checklist. Every cabang is
// free, with a submission deadline on day 24 and a result announcement on day 27.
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

type FourCabang = {
  host: Host;
  competitionId: string;
  biologi: string;
  matematika: string;
  kimia: string;
  fisika: string;
};

// The four-cabang competition, published.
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

// ── Entries ──────────────────────────────────────────────────────────────────────────────────

type RegisteredIndividual = { candidate: Candidate; registrationId: string };

// An individual who registers through the registrations route, in the cabang named.
const registerIndividualIn = async (
  tx: Database,
  fixture: FourCabang,
  cabangId: string,
  label: string,
  candidate?: Candidate,
): Promise<RegisteredIndividual> => {
  const person = candidate ?? (await seedCandidate(tx, label));
  const answer = await registerViaRoute(tx, person.id, fixture.competitionId, {
    categoryId: cabangId,
  });
  expect(answer.status).toBe(201);
  return { candidate: person, registrationId: (answer.body.registration as { id: string }).id };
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
  fixture: FourCabang,
  cabangId: string,
  label: string,
  joinedMemberCount: number,
): Promise<FormedTeam> => {
  const captain = await seedCandidate(tx, `${label}captain`);
  const teamId = await createTeamOk(
    tx,
    captain,
    fixture.competitionId,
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
  fixture: FourCabang,
  team: FormedTeam,
): Promise<void> => {
  await submitTeamRegistration(team.captain.id, fixture.competitionId, team.teamId, tx, T5);
  expect(await teamStatusOf(tx, team.teamId)).toBe("submitted");
};

// ── Row readers ──────────────────────────────────────────────────────────────────────────────

const teamStatusOf = async (tx: Database, teamId: string): Promise<string> => {
  const [row] = await tx.select({ status: teams.status }).from(teams).where(eq(teams.id, teamId));
  return row!.status;
};

const markerOf = async (tx: Database, teamId: string): Promise<number | null> => {
  const [row] = await tx
    .select({ marker: teams.joinReminderCloseAt })
    .from(teams)
    .where(eq(teams.id, teamId));
  return row!.marker?.getTime() ?? null;
};

const invitationStatusOf = async (tx: Database, invitationId: string): Promise<string> => {
  const [row] = await tx
    .select({ status: teamInvitations.status })
    .from(teamInvitations)
    .where(eq(teamInvitations.id, invitationId));
  return row!.status;
};

const registrationOf = async (tx: Database, registrationId: string) => {
  const [row] = await tx
    .select({
      status: competitionRegistrations.status,
      cancellationReason: competitionRegistrations.cancellationReason,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.id, registrationId));
  return row!;
};

// The registration of a team member in that team.
const teamRegistrationIdOf = async (
  tx: Database,
  teamId: string,
  userId: string,
): Promise<string> => {
  const [row] = await tx
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, teamId),
        eq(competitionRegistrations.studentId, userId),
      ),
    );
  return row!.id;
};

const membershipStatusOf = async (
  tx: Database,
  teamId: string,
  userId: string,
): Promise<string> => {
  const [row] = await tx
    .select({ status: teamMemberships.status })
    .from(teamMemberships)
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.userId, userId)));
  return row!.status;
};

const activeMembershipCountOf = async (tx: Database, teamId: string): Promise<number> => {
  const rows = await tx
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.status, "active")));
  return rows.length;
};

const notificationsOf = (tx: Database, userId: string) =>
  tx
    .select({ type: notifications.type, title: notifications.title, body: notifications.body })
    .from(notifications)
    .where(eq(notifications.userId, userId));

const offerRowsOf = (tx: Database, teamId: string) =>
  tx
    .select({
      id: teamCaptainOffers.id,
      status: teamCaptainOffers.status,
      decidedAt: teamCaptainOffers.decidedAt,
    })
    .from(teamCaptainOffers)
    .where(eq(teamCaptainOffers.teamId, teamId))
    .orderBy(asc(teamCaptainOffers.createdAt));

const removalRowOf = async (tx: Database, registrationId: string) => {
  const [row] = await tx
    .select({
      removedAfterRegistrationClose: competitionParticipantRemovals.removedAfterRegistrationClose,
      undoneAt: competitionParticipantRemovals.undoneAt,
    })
    .from(competitionParticipantRemovals)
    .where(eq(competitionParticipantRemovals.registrationId, registrationId));
  return row!;
};

const documentRequestRegistrationIdsOf = async (
  tx: Database,
  registrationIds: string[],
): Promise<string[]> => {
  const rows = await tx
    .select({ registrationId: competitionDocumentRequests.registrationId })
    .from(competitionDocumentRequests);
  return rows
    .map((row) => row.registrationId)
    .filter((registrationId) => registrationIds.includes(registrationId))
    .sort();
};

const callsOf = (spy: ReturnType<typeof vi.fn>, teamId: string): Record<string, unknown>[] =>
  spy.mock.calls
    .map((call) => call[0] as Record<string, unknown>)
    .filter((argument) => argument.teamId === teamId);

// ── Actions ──────────────────────────────────────────────────────────────────────────────────

const REMOVAL_REASON = "Melanggar aturan lomba";

const removeAt = (fixture: FourCabang, registrationId: string, now: Date, tx: Database) =>
  removeParticipant(
    {
      actorUserId: fixture.host.ownerId,
      institutionId: fixture.host.institutionId,
      competitionId: fixture.competitionId,
      registrationId,
      reason: REMOVAL_REASON,
      confirmWholeTeam: false,
      newCaptainUserId: null,
      now,
    },
    tx,
  );

const undoAt = (fixture: FourCabang, registrationId: string, now: Date, tx: Database) =>
  undoParticipantRemoval(
    {
      actorUserId: fixture.host.ownerId,
      institutionId: fixture.host.institutionId,
      competitionId: fixture.competitionId,
      registrationId,
      now,
    },
    tx,
  );

const askForDocument = (fixture: FourCabang, registrationIds: string[], tx: Database) =>
  createDocumentRequestsForRegistrations(
    fixture.host.institutionId,
    fixture.competitionId,
    fixture.host.ownerId,
    registrationIds,
    { title: "Surat izin sekolah", instructions: null, dueAt: wibInstantOf(18, "10:00") },
    tx,
    T11,
  );

type Refusal = { code: string; status: number; message: string };

const refusalOf = async (run: () => Promise<unknown>): Promise<Refusal> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof ParticipantRemovalError) {
      return { code: error.code, status: error.status, message: error.message };
    }
    if (error instanceof RegistrationDocumentError) {
      return { code: error.code, status: error.httpStatus, message: error.message };
    }
    throw error;
  }
  throw new Error("expected a refusal");
};

const reminderJob = (teamId: string, competitionId: string, markedClose: string) =>
  ({
    id: "job-reminder",
    data: { teamId, competitionId, markedClose },
  }) as unknown as TeamJoinReminderJob;

// The job reads the clock for its own "now", so it runs with Date faked to the moment given.
const runReminderJobAt = async (
  tx: Database,
  captain: Candidate,
  moment: Date,
  teamId: string,
  competitionId: string,
): Promise<void> => {
  const queued = callsOf(enqueueSpies.enqueueTeamJoinReminder, teamId);
  expect(queued).toHaveLength(1);
  stageActor(tx, captain.id);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(moment);
  try {
    await processTeamJoinReminderJob(
      reminderJob(teamId, competitionId, String(queued[0]!.markedClose)),
    );
  } finally {
    vi.useRealTimers();
  }
};

const reminderBody = (
  close: Date,
  inviteeName: string,
  missingCount: number,
  minTeamSize: number,
): string =>
  [
    `Pendaftaran ditutup pada ${formatWib(close, "longDateTime")} WIB.`,
    `Undangan untuk ${inviteeName} belum diterima.`,
    `Tim Anda masih membutuhkan ${missingCount} anggota lagi untuk mencapai jumlah minimal ${minTeamSize} anggota.`,
    "Jika sampai saat itu jumlah anggota masih kurang, pendaftaran tim dibatalkan secara otomatis.",
    "Anda masih dapat membatalkan undangan dan mengundang orang lain sebelum pendaftaran ditutup.",
  ].join(" ");

// ── The tests ────────────────────────────────────────────────────────────────────────────────

const UNDO_UNAVAILABLE_MESSAGE = "Penghapusan ini tidak dapat dibatalkan lagi.";
const NEEDS_WHOLE_TEAM_MESSAGE =
  "Tim akan kurang dari jumlah minimum anggota. Konfirmasi untuk menghapus seluruh tim.";
const ASKING_PAUSED_MESSAGE =
  "Dokumen baru tidak dapat diminta sejak pendaftaran ditutup sampai acara dimulai.";

describe.skipIf(skipWithoutDatabase)("the windows of a registration read its cabang close", () => {
  it("W1 the close check settles the teams of a cabang that closed and leaves the others", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const kimia = await formTeamIn(tx, fixture, fixture.kimia, "kimia", 0);
      const kimiaInvitee = await seedCandidate(tx, "k2");
      const kimiaInvitationId = await inviteOk(tx, kimia.captain, kimia.teamId, kimiaInvitee);
      await registerTeamAtT5(tx, fixture, kimia);
      const fisika = await formTeamIn(tx, fixture, fixture.fisika, "fisika", 1);
      const fisikaInvitee = await seedCandidate(tx, "f2");
      const fisikaInvitationId = await inviteOk(tx, fisika.captain, fisika.teamId, fisikaInvitee);
      await registerTeamAtT5(tx, fixture, fisika);
      const kimiaCaptainRegistrationId = await teamRegistrationIdOf(
        tx,
        kimia.teamId,
        kimia.captain.id,
      );
      const fisikaCaptainRegistrationId = await teamRegistrationIdOf(
        tx,
        fisika.teamId,
        fisika.captain.id,
      );
      const fisikaMemberRegistrationId = await teamRegistrationIdOf(
        tx,
        fisika.teamId,
        fisika.members[0]!.id,
      );

      await runTeamCloseCheck(T13, tx);

      expect(await invitationStatusOf(tx, kimiaInvitationId)).toBe("cancelled");
      expect(await teamStatusOf(tx, kimia.teamId)).toBe("forming");
      expect(await registrationOf(tx, kimiaCaptainRegistrationId)).toEqual({
        status: "cancelled",
        cancellationReason: TEAM_BELOW_MINIMUM_CANCELLATION_REASON,
      });
      expect(await invitationStatusOf(tx, fisikaInvitationId)).toBe("pending");
      expect(await teamStatusOf(tx, fisika.teamId)).toBe("submitted");
      expect((await registrationOf(tx, fisikaCaptainRegistrationId)).status).toBe("confirmed");
      expect((await registrationOf(tx, fisikaMemberRegistrationId)).status).toBe("confirmed");
    });
  });

  it("W2 the close check measures a team against its cabang minimum", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const fisika = await formTeamIn(tx, fixture, fixture.fisika, "fisika", 1);
      const invitee = await seedCandidate(tx, "f2");
      const invitationId = await inviteOk(tx, fisika.captain, fisika.teamId, invitee);
      await registerTeamAtT5(tx, fixture, fisika);
      const captainRegistrationId = await teamRegistrationIdOf(
        tx,
        fisika.teamId,
        fisika.captain.id,
      );
      const memberRegistrationId = await teamRegistrationIdOf(
        tx,
        fisika.teamId,
        fisika.members[0]!.id,
      );

      await runTeamCloseCheck(T16, tx);

      expect(await invitationStatusOf(tx, invitationId)).toBe("cancelled");
      expect(await teamStatusOf(tx, fisika.teamId)).toBe("forming");
      const reason = {
        status: "cancelled",
        cancellationReason: TEAM_BELOW_MINIMUM_CANCELLATION_REASON,
      };
      expect(await registrationOf(tx, captainRegistrationId)).toEqual(reason);
      expect(await registrationOf(tx, memberRegistrationId)).toEqual(reason);
      const notices = callsOf(enqueueSpies.enqueueTeamCancelledBelowMinimum, fisika.teamId);
      expect(
        notices.map((notice) => ({
          memberCount: notice.memberCount,
          minTeamSize: notice.minTeamSize,
        })),
      ).toEqual([
        { memberCount: 2, minTeamSize: 3 },
        { memberCount: 2, minTeamSize: 3 },
      ]);
    });
  });

  it("W3 the reminder goes before each team's cabang close, with the cabang minimum", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const kimia = await formTeamIn(tx, fixture, fixture.kimia, "kimia", 0);
      const kimiaInvitee = await seedCandidate(tx, "k2");
      await inviteOk(tx, kimia.captain, kimia.teamId, kimiaInvitee);
      await registerTeamAtT5(tx, fixture, kimia);
      const fisika = await formTeamIn(tx, fixture, fixture.fisika, "fisika", 1);
      const fisikaInvitee = await seedCandidate(tx, "f2");
      await inviteOk(tx, fisika.captain, fisika.teamId, fisikaInvitee);
      await registerTeamAtT5(tx, fixture, fisika);

      await remindCaptainsBeforeClose(RA, tx);

      expect(await markerOf(tx, kimia.teamId)).toBe(KIMIA_CLOSE.getTime());
      expect(await markerOf(tx, fisika.teamId)).toBeNull();
      await runReminderJobAt(tx, kimia.captain, RA, kimia.teamId, fixture.competitionId);
      const title = "Pendaftaran Olimpiade Sains Nasional ditutup dalam 24 jam";
      // The start of the username of the invited account, which every seeded candidate shares.
      const kimiaBody = reminderBody(KIMIA_CLOSE, "ca•••", 1, 2);
      expect(await notificationsOf(tx, kimia.captain.id)).toEqual([
        { type: "team_join_reminder", title, body: kimiaBody },
      ]);
      expect(noticeSpies.sendTeamCloseNoticeEmail).toHaveBeenCalledTimes(1);
      expect(noticeSpies.sendTeamCloseNoticeEmail).toHaveBeenCalledWith(
        expect.objectContaining({ notice: { title, body: kimiaBody } }),
      );

      await remindCaptainsBeforeClose(RB, tx);

      expect(await markerOf(tx, fisika.teamId)).toBe(FISIKA_CLOSE.getTime());
      await runReminderJobAt(tx, fisika.captain, RB, fisika.teamId, fixture.competitionId);
      const fisikaBody = reminderBody(FISIKA_CLOSE, "ca•••", 1, 3);
      expect(await notificationsOf(tx, fisika.captain.id)).toEqual([
        { type: "team_join_reminder", title, body: fisikaBody },
      ]);
    });
  });

  it("W4 a captain offer ends at its team's cabang close", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const kimiaA = await formTeamIn(tx, fixture, fixture.kimia, "kimiaa", 1);
      const fisikaA = await formTeamIn(tx, fixture, fixture.fisika, "fisikaa", 1);
      const kimiaC = await formTeamIn(tx, fixture, fixture.kimia, "kimiac", 1);
      const fisikaC = await formTeamIn(tx, fixture, fixture.fisika, "fisikac", 1);

      const refused = await offerCaptainRole(
        kimiaA.captain.id,
        kimiaA.teamId,
        { membershipId: await membershipIdOf(tx, kimiaA.teamId, kimiaA.members[0]!.id) },
        tx,
        T13,
      );
      const accepted = await offerCaptainRole(
        fisikaA.captain.id,
        fisikaA.teamId,
        { membershipId: await membershipIdOf(tx, fisikaA.teamId, fisikaA.members[0]!.id) },
        tx,
        T13,
      );

      expect(refused).toEqual({ ok: false, code: "captain_offer_registration_closed" });
      expect(await offerRowsOf(tx, kimiaA.teamId)).toEqual([]);
      expect(accepted.ok).toBe(true);
      const fisikaAOffers = await offerRowsOf(tx, fisikaA.teamId);
      expect(fisikaAOffers.map((offer) => offer.status)).toEqual(["open"]);

      const kimiaCOffer = await offerCaptainRole(
        kimiaC.captain.id,
        kimiaC.teamId,
        { membershipId: await membershipIdOf(tx, kimiaC.teamId, kimiaC.members[0]!.id) },
        tx,
        T5,
      );
      const fisikaCOffer = await offerCaptainRole(
        fisikaC.captain.id,
        fisikaC.teamId,
        { membershipId: await membershipIdOf(tx, fisikaC.teamId, fisikaC.members[0]!.id) },
        tx,
        T5,
      );
      expect([kimiaCOffer.ok, fisikaCOffer.ok]).toEqual([true, true]);
      const fisikaCOfferId = fisikaCOffer.ok ? fisikaCOffer.offerId : "";

      const kimiaCState = await readTeamCaptainHandOverState(
        { id: kimiaC.teamId, status: "forming" },
        tx,
        T13,
      );
      const fisikaCState = await readTeamCaptainHandOverState(
        { id: fisikaC.teamId, status: "forming" },
        tx,
        T13,
      );
      expect(kimiaCState.openOffer).toBeNull();
      expect(fisikaCState.openOffer?.id).toBe(fisikaCOfferId);

      await expireCaptainOffersPastRegistrationClose(T13, tx);

      const [kimiaCRow] = await offerRowsOf(tx, kimiaC.teamId);
      const [fisikaCRow] = await offerRowsOf(tx, fisikaC.teamId);
      expect(kimiaCRow).toMatchObject({ status: "expired", decidedAt: T13 });
      expect(fisikaCRow).toMatchObject({ status: "open", decidedAt: null });
    });
  });

  it("W11 the inbox shows a captain offer until its team's cabang closes", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const kimia = await formTeamIn(tx, fixture, fixture.kimia, "kimiainbox", 1);
      const fisika = await formTeamIn(tx, fixture, fixture.fisika, "fisikainbox", 1);
      const kimiaMember = kimia.members[0]!;
      const fisikaMember = fisika.members[0]!;

      const kimiaOffer = await offerCaptainRole(
        kimia.captain.id,
        kimia.teamId,
        { membershipId: await membershipIdOf(tx, kimia.teamId, kimiaMember.id) },
        tx,
        T5,
      );
      const fisikaOffer = await offerCaptainRole(
        fisika.captain.id,
        fisika.teamId,
        { membershipId: await membershipIdOf(tx, fisika.teamId, fisikaMember.id) },
        tx,
        T5,
      );
      expect([kimiaOffer.ok, fisikaOffer.ok]).toEqual([true, true]);
      const kimiaOfferId = kimiaOffer.ok ? kimiaOffer.offerId : "";
      const fisikaOfferId = fisikaOffer.ok ? fisikaOffer.offerId : "";
      const captainOfferIdsOf = async (userId: string, now: Date): Promise<string[]> => {
        const items = await listUserInbox(userId, tx, now);
        return items.filter((item) => item.kind === "captain_offer").map((item) => item.id);
      };

      expect({
        kimiaAtT5: await captainOfferIdsOf(kimiaMember.id, T5),
        fisikaAtT5: await captainOfferIdsOf(fisikaMember.id, T5),
        kimiaAtT13: await captainOfferIdsOf(kimiaMember.id, T13),
        fisikaAtT13: await captainOfferIdsOf(fisikaMember.id, T13),
      }).toEqual({
        kimiaAtT5: [kimiaOfferId],
        fisikaAtT5: [fisikaOfferId],
        kimiaAtT13: [],
        fisikaAtT13: [fisikaOfferId],
      });
      expect({
        kimia:
          (await countUnreadInboxItems(kimiaMember.id, tx, T5)) -
          (await countUnreadInboxItems(kimiaMember.id, tx, T13)),
        fisika:
          (await countUnreadInboxItems(fisikaMember.id, tx, T5)) -
          (await countUnreadInboxItems(fisikaMember.id, tx, T13)),
      }).toEqual({ kimia: 1, fisika: 0 });
    });
  });

  it("W5 a removal after a cabang close is flagged by that cabang's close", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const inBiologi = await registerIndividualIn(tx, fixture, fixture.biologi, "a");
      const inMatematika = await registerIndividualIn(tx, fixture, fixture.matematika, "b");

      const removedA = await removeAt(fixture, inBiologi.registrationId, T11, tx);
      const removedB = await removeAt(fixture, inMatematika.registrationId, T11, tx);

      expect([removedA.removedCount, removedB.removedCount]).toEqual([1, 1]);
      expect((await removalRowOf(tx, inBiologi.registrationId)).removedAfterRegistrationClose).toBe(
        true,
      );
      expect(
        (await removalRowOf(tx, inMatematika.registrationId)).removedAfterRegistrationClose,
      ).toBe(false);
      const cancelled = { status: "cancelled", cancellationReason: "removed_by_host" };
      expect(await registrationOf(tx, inBiologi.registrationId)).toEqual(cancelled);
      expect(await registrationOf(tx, inMatematika.registrationId)).toEqual(cancelled);
    });
  });

  it("W6 an undo is closed by the close of the restored row's cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const inBiologi = await registerIndividualIn(tx, fixture, fixture.biologi, "a");
      const inMatematika = await registerIndividualIn(tx, fixture, fixture.matematika, "b");
      const removedAt = wibInstantOf(10, "12:00");
      await removeAt(fixture, inBiologi.registrationId, removedAt, tx);
      await removeAt(fixture, inMatematika.registrationId, removedAt, tx);

      const panelOf = (registrationId: string) =>
        getParticipantRemovalPanelData(
          {
            institutionId: fixture.host.institutionId,
            actorUserId: fixture.host.ownerId,
            competitionId: fixture.competitionId,
            registrationId,
            now: T11,
          },
          tx,
        );
      const panelA = await panelOf(inBiologi.registrationId);
      const panelB = await panelOf(inMatematika.registrationId);
      expect([panelA, panelB]).toEqual([
        expect.objectContaining({ kind: "removed", canUndo: false }),
        expect.objectContaining({ kind: "removed", canUndo: true }),
      ]);

      const refusal = await refusalOf(() => undoAt(fixture, inBiologi.registrationId, T11, tx));
      const restored = await undoAt(fixture, inMatematika.registrationId, T11, tx);

      expect(refusal).toEqual({
        code: "participant_removal_undo_unavailable",
        status: 409,
        message: UNDO_UNAVAILABLE_MESSAGE,
      });
      expect((await registrationOf(tx, inBiologi.registrationId)).status).toBe("cancelled");
      expect((await removalRowOf(tx, inBiologi.registrationId)).undoneAt).toBeNull();
      expect(restored.restoredCount).toBe(1);
      expect((await registrationOf(tx, inMatematika.registrationId)).status).toBe("confirmed");
    });
  });

  it("W7 an undo restores a person who holds a place in another cabang", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const inBiologi = await registerIndividualIn(tx, fixture, fixture.biologi, "a");
      const inMatematika = await registerIndividualIn(
        tx,
        fixture,
        fixture.matematika,
        "a",
        inBiologi.candidate,
      );
      await removeAt(fixture, inMatematika.registrationId, T11, tx);

      const restored = await undoAt(
        fixture,
        inMatematika.registrationId,
        wibInstantOf(11, "11:00"),
        tx,
      );

      expect(restored.restoredCount).toBe(1);
      expect((await registrationOf(tx, inMatematika.registrationId)).status).toBe("confirmed");
      expect((await registrationOf(tx, inBiologi.registrationId)).status).toBe("confirmed");
    });
  });

  it("W8 a removal measures a team against its cabang minimum", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const fisika = await formTeamIn(tx, fixture, fixture.fisika, "fisika", 2);
      const kimia = await formTeamIn(tx, fixture, fixture.kimia, "kimia", 2);
      await registerTeamAtT5(tx, fixture, fisika);
      await registerTeamAtT5(tx, fixture, kimia);
      const fisikaRegistrationIds = await Promise.all(
        [fisika.captain, ...fisika.members].map((person) =>
          teamRegistrationIdOf(tx, fisika.teamId, person.id),
        ),
      );
      const kimiaRegistrationIds = await Promise.all(
        [kimia.captain, ...kimia.members].map((person) =>
          teamRegistrationIdOf(tx, kimia.teamId, person.id),
        ),
      );

      const refusal = await refusalOf(() => removeAt(fixture, fisikaRegistrationIds[1]!, T11, tx));
      const removed = await removeAt(fixture, kimiaRegistrationIds[1]!, T11, tx);

      expect(refusal).toEqual({
        code: "team_removal_needs_whole_team",
        status: 409,
        message: NEEDS_WHOLE_TEAM_MESSAGE,
      });
      for (const registrationId of fisikaRegistrationIds) {
        expect((await registrationOf(tx, registrationId)).status).toBe("confirmed");
      }
      expect(await membershipStatusOf(tx, fisika.teamId, fisika.members[0]!.id)).toBe("active");
      expect(removed.removedCount).toBe(1);
      expect(await registrationOf(tx, kimiaRegistrationIds[1]!)).toEqual({
        status: "cancelled",
        cancellationReason: "removed_by_host",
      });
      expect((await registrationOf(tx, kimiaRegistrationIds[0]!)).status).toBe("confirmed");
      expect((await registrationOf(tx, kimiaRegistrationIds[2]!)).status).toBe("confirmed");
    });
  });

  it("W9 document asking pauses by the cabang of each asked registration", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const inBiologi = await registerIndividualIn(tx, fixture, fixture.biologi, "a");
      const inMatematika = await registerIndividualIn(tx, fixture, fixture.matematika, "b");
      const bothIds = [inBiologi.registrationId, inMatematika.registrationId];
      const paused = {
        code: "document_request_closed_until_start",
        status: 409,
        message: ASKING_PAUSED_MESSAGE,
      };

      const askedBiologi = await refusalOf(() =>
        askForDocument(fixture, [inBiologi.registrationId], tx),
      );
      const askedBoth = await refusalOf(() => askForDocument(fixture, bothIds, tx));

      expect(askedBiologi).toEqual(paused);
      expect(askedBoth).toEqual(paused);
      expect(await documentRequestRegistrationIdsOf(tx, bothIds)).toEqual([]);

      const askedMatematika = await askForDocument(fixture, [inMatematika.registrationId], tx);

      expect(askedMatematika.created).toHaveLength(1);
      expect(askedMatematika.created[0]!.registrationId).toBe(inMatematika.registrationId);
      expect(askedMatematika.skipped).toEqual([]);
      expect(await documentRequestRegistrationIdsOf(tx, bothIds)).toEqual([
        inMatematika.registrationId,
      ]);
    });
  });

  it("W10 an undo of a team member is measured against its cabang maximum", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFourCabang(tx, await seedHost(tx));
      const fisika = await formTeamIn(tx, fixture, fixture.fisika, "fisika", 3);
      await registerTeamAtT5(tx, fixture, fisika);
      const member = fisika.members[0]!;
      const memberRegistrationId = await teamRegistrationIdOf(tx, fisika.teamId, member.id);

      const removed = await removeAt(fixture, memberRegistrationId, T11, tx);
      const restored = await undoAt(fixture, memberRegistrationId, wibInstantOf(11, "11:00"), tx);

      expect(removed.removedCount).toBe(1);
      expect(restored.restoredCount).toBe(1);
      expect((await registrationOf(tx, memberRegistrationId)).status).toBe("confirmed");
      expect(await membershipStatusOf(tx, fisika.teamId, member.id)).toBe("active");
      expect(await activeMembershipCountOf(tx, fisika.teamId)).toBe(4);
    });
  });
});
