// @vitest-environment node
//
// THE PUBLIC WINNERS OF A HOSTED COMPETITION, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. Individuals register
// through createIndividualRegistration, teams are formed through the teams, invitations and accept
// routes and registered by the service the team registrations route calls, drafts are written
// through the result route and published and unpublished through the publish and unpublish routes.
// The winners are read through loadPublicWinnerLines, the code the competition page calls. Every
// test runs inside a transaction that is always rolled back, so nothing it seeds survives it.
//
// States with no production path in this harness are written by a plain UPDATE or INSERT, each
// named at its helper: the candidate profile, the legal version of a registration, the first and
// the last published time of a result, the status of an account and of a registration row.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  candidateProfiles,
  competitionCategories,
  competitionRegistrations,
  competitionResults,
  competitions,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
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

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues };
});

// The storage seam of the de-identification action: three calls reach the network, and an empty
// bucket answers each of them.
vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  isR2Available: () => true,
  listObjects: async () => [],
  deleteObject: async () => undefined,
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

import { CategoriesPart } from "@/app/competitions/[institutionSlug]/[slug]/repost-category-section";
import { PUT as putCategoriesRoute } from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { POST as createTeamRoute } from "@/app/api/v1/competitions/[competitionId]/teams/route";
import { POST as acceptRoute } from "@/app/api/v1/me/invitations/team/[invitationId]/accept/route";
import { POST as inviteRoute } from "@/app/api/v1/teams/[teamId]/invitations/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { PUT as putResultRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/result/route";
import { POST as publishSingleResultRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/result/publish/route";
import { POST as unpublishResultRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/result/unpublish/route";
import { deidentifyAccount } from "@/server/accounts/account-deidentification-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import {
  loadPublicWinnerLines,
  type PublicWinnerLine,
} from "@/server/competitions/public-winners-read";
import {
  cancelRegistration,
  createIndividualRegistration,
} from "@/server/registrations/registration-service";
import { loadPublicCategoryViews } from "@/server/reposts/repost-public-read";
import {
  COMPETITION_INDEX_COLUMNS,
  toCompetitionIndexDocument,
} from "@/server/search/competition-index-documents";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";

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

const T5 = wibInstantOf(5, "10:00");
const FIRST_PUBLISH_AT = "2026-12-10T03:00:00.000Z";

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
      email: `pubwinners_owner_${id}@example.test`,
      username: `pubwinners_owner_${id}`,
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
      slug: `pubwinners-inst-${id}`,
      institutionType: "company",
      displayName: `Pemenang Publik ${id}`,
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

const seedCandidate = async (tx: Database, label: string): Promise<Candidate> => {
  const id = uniqueSuffix();
  const email = `pubwinners_${label}_${id}@example.test`.toLowerCase();
  const username = `pubwinners_${label}_${id}`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({ email, username, emailVerified: new Date(), candidateVerifiedAt: new Date() })
    .returning({ id: users.id });
  return { id: user!.id, email, username };
};

// Planted directly: the house plants platform_ops accounts, because no sign-up path creates one.
const seedOperator = async (tx: Database): Promise<string> => {
  const id = uniqueSuffix();
  const [row] = await tx
    .insert(users)
    .values({
      email: `ops_pubwinners_${id}@example.test`,
      username: `ops_pubwinners_${id}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return row!.id;
};

// ── Stand-ins ────────────────────────────────────────────────────────────────────────────────
// None of these states has a production path in this harness, so each is written directly.

type Person = { fullName: string; dateOfBirth: string };

// No onboarding runs in these tests, so the candidate profile row is inserted.
const plantProfile = async (tx: Database, userId: string, person: Person): Promise<void> => {
  await tx.insert(candidateProfiles).values({
    userId,
    fullName: person.fullName,
    phoneNumber: "+628123456789",
    occupation: "professional",
    dateOfBirth: person.dateOfBirth,
  });
};

// Every registration insert stamps the current legal version, so a version is moved by UPDATE.
const setLegalVersion = async (
  tx: Database,
  registrationId: string,
  version: string | null,
): Promise<void> => {
  await tx
    .update(competitionRegistrations)
    .set({ legalVersion: version })
    .where(eq(competitionRegistrations.id, registrationId));
};

// A publish stamps the time of the test run, so a chosen time is written by UPDATE.
const setFirstPublishedAt = async (
  tx: Database,
  registrationId: string,
  instant: string,
): Promise<void> => {
  await tx
    .update(competitionResults)
    .set({ firstPublishedAt: new Date(instant) })
    .where(eq(competitionResults.registrationId, registrationId));
};

const setPublishedAt = async (
  tx: Database,
  registrationId: string,
  instant: string,
): Promise<void> => {
  await tx
    .update(competitionResults)
    .set({ publishedAt: new Date(instant) })
    .where(eq(competitionResults.registrationId, registrationId));
};

// The de-identification action is exercised by its own test; the other tests write its marker.
const setAccountDeactivated = async (tx: Database, userId: string): Promise<void> => {
  await tx.update(users).set({ status: "deactivated" }).where(eq(users.id, userId));
};

// A payment expiry cancels a registration row while the membership stays active.
const setRegistrationCancelled = async (tx: Database, registrationId: string): Promise<void> => {
  await tx
    .update(competitionRegistrations)
    .set({ status: "cancelled" })
    .where(eq(competitionRegistrations.id, registrationId));
};

const setResultNotMarked = async (tx: Database, registrationId: string): Promise<void> => {
  await tx
    .update(competitionResults)
    .set({ isWinner: false })
    .where(eq(competitionResults.registrationId, registrationId));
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

const draftResultViaRoute = async (
  tx: Database,
  host: Host,
  competitionId: string,
  registrationId: string,
  resultLabel: string,
  isWinner: boolean,
): Promise<void> => {
  stageActor(tx, host.ownerId);
  const response = await putResultRoute(
    new Request(resultUrlOf(host, competitionId, registrationId), {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
      body: JSON.stringify({ resultLabel, resultNotes: null, isWinner }),
    }),
    resultRouteContext(host, competitionId, registrationId),
  );
  expect((await answerOf(response)).status).toBe(200);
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
  expect((await answerOf(response)).status).toBe(200);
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
  expect((await answerOf(response)).status).toBe(200);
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

type Fixture = { host: Host; competitionId: string; biologi: string; tim: string };

// One published hosted competition: a free individual cabang Biologi and a free team cabang Tim.
const publishedFixture = async (tx: Database): Promise<Fixture> => {
  const host = await seedHost(tx);
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const answer = await putCategories(tx, host.ownerId, competitionId, [
    {
      id: firstId,
      ...newCabang("Biologi", { registrationEnd: { date: dateAfter(10), time: null } }),
    },
    newCabang("Tim", {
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
  return { host, competitionId, biologi: idOf("Biologi"), tim: idOf("Tim") };
};

// ── Winners ──────────────────────────────────────────────────────────────────────────────────

type Registered = { candidate: Candidate; registrationId: string };

const registerIndividual = async (tx: Database, fixture: Fixture): Promise<Registered> => {
  const candidate = await seedCandidate(tx, "solo");
  const registration = await createIndividualRegistration(
    candidate.id,
    fixture.competitionId,
    tx,
    T5,
    fixture.biologi,
  );
  return { candidate, registrationId: registration.id };
};

type IndividualOptions = { isWinner?: boolean; legalVersion?: string | null };

// A registered, profiled individual whose result is drafted and published through the routes.
const publishedIndividual = async (
  tx: Database,
  fixture: Fixture,
  label: string,
  person: Person,
  options: IndividualOptions = {},
): Promise<Registered> => {
  const entrant = await registerIndividual(tx, fixture);
  await plantProfile(tx, entrant.candidate.id, person);
  const legalVersion = options.legalVersion === undefined ? "2.0" : options.legalVersion;
  await setLegalVersion(tx, entrant.registrationId, legalVersion);
  const { host, competitionId } = fixture;
  await draftResultViaRoute(
    tx,
    host,
    competitionId,
    entrant.registrationId,
    label,
    options.isWinner ?? true,
  );
  await publishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);
  return entrant;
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

type TeamMember = Registered & { person: Person };
type PublishedTeam = { teamId: string; teamName: string; members: TeamMember[] };

// A formed and registered team, every member profiled, whose captain's draft is published through
// the routes. The first person is the captain.
const publishedTeam = async (
  tx: Database,
  fixture: Fixture,
  teamName: string,
  label: string,
  people: Person[],
  isWinner = true,
): Promise<PublishedTeam> => {
  const { host, competitionId } = fixture;
  const captain = await seedCandidate(tx, "captain");
  const created = await createTeamViaRoute(tx, captain.id, competitionId, {
    name: teamName,
    categoryId: fixture.tim,
  });
  expect(created.status).toBe(201);
  const teamId = (created.body.team as { id: string }).id;
  const candidates = [captain];
  for (let index = 1; index < people.length; index++) {
    const member = await seedCandidate(tx, "member");
    await joinOk(tx, captain, teamId, member);
    candidates.push(member);
  }
  await submitTeamRegistration(captain.id, competitionId, teamId, tx, T5);
  const [teamRow] = await tx
    .select({ status: teams.status })
    .from(teams)
    .where(eq(teams.id, teamId));
  expect(teamRow!.status).toBe("submitted");

  const members: TeamMember[] = [];
  for (const [index, candidate] of candidates.entries()) {
    const registrationId = await liveRegistrationIdOfCandidate(tx, teamId, candidate.id);
    await plantProfile(tx, candidate.id, people[index]!);
    await setLegalVersion(tx, registrationId, "2.0");
    members.push({ candidate, registrationId, person: people[index]! });
  }
  const captainRow = members[0]!.registrationId;
  await draftResultViaRoute(tx, host, competitionId, captainRow, label, isWinner);
  await publishSingleResultViaRoute(tx, host, competitionId, captainRow);
  return { teamId, teamName, members };
};

const linesOf = (tx: Database, fixture: Fixture) =>
  loadPublicWinnerLines(fixture.competitionId, tx);

const textOf = (lines: Record<string, PublicWinnerLine[]>): string => JSON.stringify(lines);

const ADULT = (fullName: string): Person => ({ fullName, dateOfBirth: "1990-01-01" });

// Two teams of the left-out rules, used by the member test and by the markup test: the first has a
// member at an old legal version and a member whose registration row is cancelled, the second has
// a minor and a de-identified account. Each team has three members, the most a team can hold.
type LeftOutTeams = {
  elang: PublishedTeam;
  rajawali: PublishedTeam;
  expectedLines: PublicWinnerLine[];
};

const SURNAME_OF_MINOR = "Santoso";

const publishedLeftOutTeams = async (tx: Database, fixture: Fixture): Promise<LeftOutTeams> => {
  const elang = await publishedTeam(tx, fixture, "Tim Elang", "Juara 1", [
    ADULT("Andi Wijaya Kusuma"),
    ADULT("Bayu Versi Lama"),
    ADULT("Cici Dibatalkan"),
  ]);
  await setLegalVersion(tx, elang.members[1]!.registrationId, "1.9");
  await setRegistrationCancelled(tx, elang.members[2]!.registrationId);

  const rajawali = await publishedTeam(tx, fixture, "Tim Rajawali", "Juara 2", [
    ADULT("Dina Pratiwi Sari"),
    { fullName: `Eko ${SURNAME_OF_MINOR} Putra`, dateOfBirth: "2008-12-11" },
    ADULT("Fajar Dihapus"),
  ]);
  for (const member of rajawali.members) {
    await setFirstPublishedAt(tx, member.registrationId, FIRST_PUBLISH_AT);
  }
  await setAccountDeactivated(tx, rajawali.members[2]!.candidate.id);

  return {
    elang,
    rajawali,
    expectedLines: [
      {
        kind: "team",
        resultLabel: "Juara 1",
        teamName: "Tim Elang",
        memberNames: ["Andi Wijaya Kusuma"],
      },
      {
        kind: "team",
        resultLabel: "Juara 2",
        teamName: "Tim Rajawali",
        memberNames: ["Dina Pratiwi Sari", "Eko"],
      },
    ],
  };
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("the public winners of a hosted competition", () => {
  it("a published winner shows its label and name", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const person = { fullName: "Sari Putri Wijaya", dateOfBirth: "1999-05-01" };
      const winner = await publishedIndividual(tx, fixture, "Juara 1", person);
      await setFirstPublishedAt(tx, winner.registrationId, FIRST_PUBLISH_AT);

      const lines = await linesOf(tx, fixture);

      expect(lines).toEqual({
        [fixture.biologi]: [
          { kind: "individual", resultLabel: "Juara 1", name: "Sari Putri Wijaya" },
        ],
      });
      const text = textOf(lines);
      expect(text).not.toContain(winner.registrationId);
      expect(text).not.toContain(winner.candidate.id);
      expect(text).not.toContain("1999-05-01");
    });
  });

  it("a published result not marked winner shows no line", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      await publishedIndividual(tx, fixture, "Juara 1", ADULT("Sari Putri Wijaya"));
      await publishedIndividual(tx, fixture, "Harapan 1", ADULT("Rudi Hartono"), {
        isWinner: false,
      });

      const lines = await linesOf(tx, fixture);

      expect(lines).toEqual({
        [fixture.biologi]: [
          { kind: "individual", resultLabel: "Juara 1", name: "Sari Putri Wijaya" },
        ],
      });
      expect(textOf(lines)).not.toContain("Rudi");
    });
  });

  it("a draft winner shows no line until it is published and none after it is unpublished", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const entrant = await registerIndividual(tx, fixture);
      await plantProfile(tx, entrant.candidate.id, ADULT("Sari Putri Wijaya"));
      await setLegalVersion(tx, entrant.registrationId, "2.0");
      const { host, competitionId } = fixture;
      await draftResultViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1", true);
      const whileDraft = await linesOf(tx, fixture);

      await publishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);
      const whilePublished = await linesOf(tx, fixture);
      await unpublishViaRoute(tx, host, competitionId, entrant.registrationId);
      const afterUnpublish = await linesOf(tx, fixture);

      expect({ whileDraft, whilePublished, afterUnpublish }).toEqual({
        whileDraft: {},
        whilePublished: {
          [fixture.biologi]: [
            { kind: "individual", resultLabel: "Juara 1", name: "Sari Putri Wijaya" },
          ],
        },
        afterUnpublish: {},
      });
    });
  });

  it("a cancelled registration shows no line", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const winner = await publishedIndividual(tx, fixture, "Juara 1", ADULT("Sari Putri Wijaya"));
      await cancelRegistration(
        winner.candidate.id,
        fixture.competitionId,
        winner.registrationId,
        "Berhalangan hadir",
        tx,
      );

      expect(await linesOf(tx, fixture)).toEqual({});
    });
  });

  it("only a registration under version 2.0 or later is named", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const versions: Array<[string | null, string]> = [
        ["2.0", "Nama Dua Nol"],
        ["2.10", "Nama Dua Sepuluh"],
        ["10.0", "Nama Sepuluh Nol"],
        ["2.9", "Nama Dua Sembilan"],
        ["1.9", "Nama Satu Sembilan"],
        ["1.10", "Nama Satu Sepuluh"],
        [null, "Nama Tanpa Versi"],
      ];
      for (const [legalVersion, fullName] of versions) {
        await publishedIndividual(tx, fixture, "Juara 1", ADULT(fullName), { legalVersion });
      }

      const lines = await linesOf(tx, fixture);

      const shownNames = lines[fixture.biologi]!.map((line) =>
        line.kind === "individual" ? line.name : "",
      ).sort();
      expect(shownNames).toEqual(
        ["Nama Dua Nol", "Nama Dua Sepuluh", "Nama Sepuluh Nol", "Nama Dua Sembilan"].sort(),
      );
      const text = textOf(lines);
      expect(text).not.toContain("Nama Satu Sembilan");
      expect(text).not.toContain("Nama Satu Sepuluh");
      expect(text).not.toContain("Nama Tanpa Versi");
    });
  });

  it("a winner with no candidate profile shows no line", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const winner = await publishedIndividual(tx, fixture, "Juara 1", ADULT("Sari Putri Wijaya"));
      await tx.delete(candidateProfiles).where(eq(candidateProfiles.userId, winner.candidate.id));

      expect(await linesOf(tx, fixture)).toEqual({});
    });
  });

  it("a de-identified account shows no line, with its profile row left", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const winner = await publishedIndividual(tx, fixture, "Juara 1", ADULT("Sari Putri Wijaya"));
      await setAccountDeactivated(tx, winner.candidate.id);

      const lines = await linesOf(tx, fixture);

      expect(lines).toEqual({});
      const text = textOf(lines);
      expect(text).not.toContain("Sari Putri Wijaya");
      expect(text).not.toContain("Akun dihapus");
    });
  });

  it("an account de-identified by the real action shows no line", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const winner = await publishedIndividual(tx, fixture, "Juara 1", ADULT("Sari Putri Wijaya"));
      const operatorId = await seedOperator(tx);
      // The action opens its stages as transactions on the handle it is given, so it is given the
      // test transaction, whose own transactions are savepoints.
      const handle = {
        transaction: async (stage: (nested: Database) => Promise<unknown>) =>
          tx.transaction((nested) => stage(nested as unknown as Database)),
        select: tx.select.bind(tx),
      } as unknown as Database;

      await deidentifyAccount(
        operatorId,
        winner.candidate.id,
        { confirmUsername: winner.candidate.username, reason: "permintaan pemilik" },
        handle,
      );

      expect(await linesOf(tx, fixture)).toEqual({});
    });
  });

  it("a minor shows the first name only and the age is taken at the first publish", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const minor = await publishedIndividual(tx, fixture, "Juara 1", {
        fullName: "Budi Santoso Putra",
        dateOfBirth: "2008-12-11",
      });
      const adult = await publishedIndividual(tx, fixture, "Juara 2", {
        fullName: "Dewi Lestari Anggraini",
        dateOfBirth: "2008-12-10",
      });
      const oneWord = await publishedIndividual(tx, fixture, "Juara 3", {
        fullName: "Sari",
        dateOfBirth: "2008-12-11",
      });
      for (const entrant of [minor, adult, oneWord]) {
        await setFirstPublishedAt(tx, entrant.registrationId, FIRST_PUBLISH_AT);
      }
      const expected = {
        [fixture.biologi]: [
          { kind: "individual", resultLabel: "Juara 1", name: "Budi" },
          { kind: "individual", resultLabel: "Juara 2", name: "Dewi Lestari Anggraini" },
          { kind: "individual", resultLabel: "Juara 3", name: "Sari" },
        ],
      };

      const atFirstPublish = await linesOf(tx, fixture);
      await setPublishedAt(tx, minor.registrationId, "2027-01-15T03:00:00.000Z");
      const afterRepublishTime = await linesOf(tx, fixture);

      expect(atFirstPublish).toEqual(expected);
      expect(afterRepublishTime).toEqual(expected);
      expect(textOf(afterRepublishTime)).not.toContain("Santoso");
    });
  });

  it("a team shows its name with the members that pass", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const team = await publishedTeam(tx, fixture, "Tim Garuda", "Juara 1", [
        ADULT("Citra Lestari"),
        ADULT("Andi Wijaya"),
        ADULT("Budi Santoso"),
      ]);

      const lines = await linesOf(tx, fixture);

      expect(lines).toEqual({
        [fixture.tim]: [
          {
            kind: "team",
            resultLabel: "Juara 1",
            teamName: "Tim Garuda",
            memberNames: ["Andi Wijaya", "Budi Santoso", "Citra Lestari"],
          },
        ],
      });
      const text = textOf(lines);
      expect(text).not.toContain(team.teamId);
      for (const member of team.members) {
        expect(text).not.toContain(member.registrationId);
        expect(text).not.toContain(member.candidate.id);
      }
    });
  });

  it("a member who fails a rule is left out and the team line stays", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const { expectedLines } = await publishedLeftOutTeams(tx, fixture);

      const lines = await linesOf(tx, fixture);

      expect(lines).toEqual({ [fixture.tim]: expectedLines });
      const text = textOf(lines);
      for (const leftOut of ["Bayu Versi Lama", "Cici Dibatalkan", "Fajar Dihapus", "Santoso"]) {
        expect(text).not.toContain(leftOut);
      }
    });
  });

  it("a team with no member that passes has no line", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const team = await publishedTeam(tx, fixture, "Tim Lama", "Juara 1", [
        ADULT("Gita Pertama"),
        ADULT("Hana Kedua"),
      ]);
      for (const member of team.members) await setLegalVersion(tx, member.registrationId, "1.9");

      const lines = await linesOf(tx, fixture);

      expect(lines).toEqual({});
      const text = textOf(lines);
      expect(text).not.toContain("Tim Lama");
      expect(text).not.toContain("Gita Pertama");
      expect(text).not.toContain("Hana Kedua");
    });
  });

  it("a team with one published row not marked has no line", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const team = await publishedTeam(tx, fixture, "Tim Sebagian", "Juara 1", [
        ADULT("Indra Pertama"),
        ADULT("Joko Kedua"),
      ]);
      await setResultNotMarked(tx, team.members[1]!.registrationId);

      expect(await linesOf(tx, fixture)).toEqual({});
    });
  });

  it("winners are ordered by label, then first publish", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const bella = await publishedIndividual(tx, fixture, "Juara 3", ADULT("Bella"));
      const anton = await publishedIndividual(tx, fixture, "Juara 3", ADULT("Anton"));
      await publishedIndividual(tx, fixture, "Juara 10", ADULT("Sepuluh Orang"));
      await publishedIndividual(tx, fixture, "Juara 2", ADULT("Dua Orang"));
      await publishedIndividual(tx, fixture, "Juara 1", ADULT("Satu Orang"));
      await setFirstPublishedAt(tx, anton.registrationId, "2026-12-10T03:00:00.000Z");
      await setFirstPublishedAt(tx, bella.registrationId, "2026-12-11T03:00:00.000Z");
      await publishedTeam(tx, fixture, "Tim Juara", "Juara 1", [ADULT("Kiki Satu"), ADULT("Lala")]);

      const lines = await linesOf(tx, fixture);

      expect(lines).toEqual({
        [fixture.biologi]: [
          { kind: "individual", resultLabel: "Juara 1", name: "Satu Orang" },
          { kind: "individual", resultLabel: "Juara 2", name: "Dua Orang" },
          { kind: "individual", resultLabel: "Juara 3", name: "Anton" },
          { kind: "individual", resultLabel: "Juara 3", name: "Bella" },
          { kind: "individual", resultLabel: "Juara 10", name: "Sepuluh Orang" },
        ],
        [fixture.tim]: [
          {
            kind: "team",
            resultLabel: "Juara 1",
            teamName: "Tim Juara",
            memberNames: ["Kiki Satu", "Lala"],
          },
        ],
      });
    });
  });

  it("the public page markup holds the names that pass and none that fail", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      const { elang, rajawali } = await publishedLeftOutTeams(tx, fixture);
      const categories = await loadPublicCategoryViews(tx, fixture.competitionId);
      const lines = await linesOf(tx, fixture);

      const markup = renderToStaticMarkup(
        createElement(CategoriesPart, {
          categories,
          isLombaClosed: false,
          now: new Date(),
          kind: "hosted",
          winnerLinesByCategoryId: lines,
          language: "id",
        }),
      );

      for (const shown of [
        "Pemenang",
        "Juara 1",
        "Juara 2",
        "Tim Elang",
        "Tim Rajawali",
        "Andi Wijaya Kusuma",
        "Dina Pratiwi Sari",
        "Eko",
      ]) {
        expect(markup).toContain(shown);
      }
      const hidden = ["Bayu Versi Lama", "Cici Dibatalkan", "Fajar Dihapus", SURNAME_OF_MINOR];
      for (const team of [elang, rajawali]) {
        hidden.push(team.teamId);
        for (const member of team.members) {
          hidden.push(member.registrationId, member.candidate.id, member.person.dateOfBirth);
        }
      }
      hidden.push("legal", "application/ld+json");
      for (const absent of hidden) {
        expect(markup).not.toContain(absent);
      }
    });
  });

  it("the search document of a hosted competition holds no winner", async () => {
    await inRollback(async (tx) => {
      const fixture = await publishedFixture(tx);
      await publishedIndividual(tx, fixture, "Juara 1", ADULT("Sari Putri Wijaya"));

      const [row] = await tx
        .select(COMPETITION_INDEX_COLUMNS)
        .from(competitions)
        .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
        .where(eq(competitions.id, fixture.competitionId));
      const document = toCompetitionIndexDocument(row!);

      expect(Object.keys(document).sort()).toEqual([
        "categoryTitles",
        "createdAt",
        "deadline",
        "description",
        "featuredOrder",
        "id",
        "institutionName",
        "institutionSlug",
        "isFeatured",
        "mode",
        "slug",
        "status",
        "title",
        "topics",
      ]);
      expect(JSON.stringify(document)).not.toContain("Sari Putri Wijaya");
    });
  });
});
