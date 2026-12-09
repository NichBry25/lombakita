// @vitest-environment node
//
// THE LEGAL VERSION STAMPS AND THE FIRST PUBLISHED BACKFILL, THROUGH THE CODE THAT WRITES THEIR ROWS,
// AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route and a competition is published through the publish route. Individuals register
// through createIndividualRegistration, teams are formed through the teams, invitations and accept
// routes and registered by the service the team registrations route calls, drafts are written
// through the result route and published and unpublished through the single result routes. Every
// test runs inside a transaction that is always rolled back, so nothing it seeds survives it.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { LEGAL_DOCUMENT } from "@/config/company";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitionRegistrations,
  competitionResults,
  financeFeeRules,
  financePayments,
  institutionAuditLogs,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  teamMemberships,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import type { Database } from "@/server/db/client";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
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
import { POST as unpublishSingleResultRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/result/unpublish/route";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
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

const OLDER_LEGAL_VERSION = "1.8";
const FIRST_AUDIT_AT = new Date("2026-11-01T03:00:00.000Z");
const SECOND_AUDIT_AT = new Date("2026-11-02T03:00:00.000Z");
const TEAM_AUDIT_AT = new Date("2026-11-03T03:00:00.000Z");

const FIRST_PUBLISHED_BACKFILL_MIGRATION = resolve(
  process.cwd(),
  "drizzle/0111_hosted_informed_schema.sql",
);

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
      email: `informedpath_owner_${id}@example.test`,
      username: `informedpath_owner_${id}`,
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
      slug: `informedpath-inst-${id}`,
      institutionType: "company",
      displayName: `Jalur Informed ${id}`,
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
  const email = `informedpath_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `informedpath_${label}_${id}`.toLowerCase(),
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

const resultRouteContextOf = (host: Host, competitionId: string, registrationId: string) => ({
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
): Promise<void> => {
  stageActor(tx, host.ownerId);
  const response = await putResultRoute(
    new Request(resultUrlOf(host, competitionId, registrationId), {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
      body: JSON.stringify({ resultLabel, resultNotes: null }),
    }),
    resultRouteContextOf(host, competitionId, registrationId),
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
    resultRouteContextOf(host, competitionId, registrationId),
  );
  expect((await answerOf(response)).status).toBe(200);
};

const unpublishSingleResultViaRoute = async (
  tx: Database,
  host: Host,
  competitionId: string,
  registrationId: string,
): Promise<void> => {
  stageActor(tx, host.ownerId);
  const response = await unpublishSingleResultRoute(
    new Request(`${resultUrlOf(host, competitionId, registrationId)}/unpublish`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
    }),
    resultRouteContextOf(host, competitionId, registrationId),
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

type TwoCabang = { host: Host; competitionId: string; biologi: string; kimia: string };

// An individual cabang and a team cabang of 2 to 3 members, both free, in one published competition.
const publishedIndividualAndTeamCabang = async (tx: Database): Promise<TwoCabang> => {
  const host = await seedHost(tx);
  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const answer = await putCategories(tx, host.ownerId, competitionId, [
    {
      id: firstId,
      ...newCabang("Biologi", { registrationEnd: { date: dateAfter(10), time: null } }),
    },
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
  return { host, competitionId, biologi: idOf("Biologi"), kimia: idOf("Kimia") };
};

// The cabang is priced by planting one wave on it, because the charging gates of the cabang save
// refuse a publish this test does not need to make.
const makeCabangPaid = async (tx: Database, cabangId: string): Promise<void> => {
  await tx
    .update(competitionCategories)
    .set({ feeState: "stated" })
    .where(eq(competitionCategories.id, cabangId));
  await tx
    .insert(competitionCategoryFeeWaves)
    .values({ categoryId: cabangId, position: 0, amount: 100_000, endsOn: null });
};

// ── Entries ──────────────────────────────────────────────────────────────────────────────────

const registerIndividualAtT5 = async (
  tx: Database,
  competitionId: string,
  cabangId: string,
  label: string,
): Promise<{ candidate: Candidate; registrationId: string }> => {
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

const submitTeamAtT5 = async (
  tx: Database,
  competitionId: string,
  team: FormedTeam,
): Promise<void> => {
  await submitTeamRegistration(team.captain.id, competitionId, team.teamId, tx, T5);
};

// ── Row readers and writers ──────────────────────────────────────────────────────────────────

const registrationOf = async (tx: Database, teamId: string, userId: string) => {
  const [row] = await tx
    .select({
      id: competitionRegistrations.id,
      legalVersion: competitionRegistrations.legalVersion,
    })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, teamId),
        eq(competitionRegistrations.studentId, userId),
      ),
    );
  return row!;
};

const membershipVersionOf = async (
  tx: Database,
  teamId: string,
  userId: string,
): Promise<string | null> => {
  const [row] = await tx
    .select({ legalVersion: teamMemberships.legalVersion })
    .from(teamMemberships)
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.userId, userId)));
  return row!.legalVersion;
};

const setMembershipVersion = async (
  tx: Database,
  teamId: string,
  userId: string,
  legalVersion: string | null,
): Promise<void> => {
  await tx
    .update(teamMemberships)
    .set({ legalVersion })
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.userId, userId)));
};

const resultRowOf = async (tx: Database, registrationId: string) => {
  const [row] = await tx
    .select({
      resultStatus: competitionResults.resultStatus,
      publishedAt: competitionResults.publishedAt,
      firstPublishedAt: competitionResults.firstPublishedAt,
    })
    .from(competitionResults)
    .where(eq(competitionResults.registrationId, registrationId));
  return row!;
};

const clearFirstPublishedAt = async (tx: Database, registrationIds: string[]): Promise<void> => {
  for (const registrationId of registrationIds) {
    await tx
      .update(competitionResults)
      .set({ firstPublishedAt: null })
      .where(eq(competitionResults.registrationId, registrationId));
  }
};

const publishAuditIdsOf = async (tx: Database, institutionId: string): Promise<string[]> => {
  const rows = await tx
    .select({ id: institutionAuditLogs.id })
    .from(institutionAuditLogs)
    .where(
      and(
        eq(institutionAuditLogs.institutionId, institutionId),
        eq(institutionAuditLogs.action, "result_published"),
      ),
    );
  return rows.map((row) => row.id);
};

const setAuditCreatedAt = async (tx: Database, auditId: string, createdAt: Date): Promise<void> => {
  await tx
    .update(institutionAuditLogs)
    .set({ createdAt })
    .where(eq(institutionAuditLogs.id, auditId));
};

const firstPublishedBackfillStatements = (): string[] =>
  readFileSync(FIRST_PUBLISHED_BACKFILL_MIGRATION, "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement.includes('UPDATE "competition_results"'));

const runFirstPublishedBackfill = async (tx: Database): Promise<void> => {
  for (const statement of firstPublishedBackfillStatements()) {
    await tx.execute(sql.raw(statement));
  }
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)(
  "the legal version stamps and the first published backfill",
  () => {
    it("an individual registration stores the version of the serving code", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedIndividualAndTeamCabang(tx);
        const entrant = await registerIndividualAtT5(
          tx,
          fixture.competitionId,
          fixture.biologi,
          "a",
        );

        const [stored] = await tx
          .select({ legalVersion: competitionRegistrations.legalVersion })
          .from(competitionRegistrations)
          .where(eq(competitionRegistrations.id, entrant.registrationId));

        expect(stored!.legalVersion).toBe(LEGAL_DOCUMENT.version);
      });
    });

    it("a captain's membership and an accepting member's membership store the version", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedIndividualAndTeamCabang(tx);
        const team = await formTeamIn(tx, fixture.competitionId, fixture.kimia, "kimia", 1);

        expect(await membershipVersionOf(tx, team.teamId, team.captain.id)).toBe(
          LEGAL_DOCUMENT.version,
        );
        expect(await membershipVersionOf(tx, team.teamId, team.members[0]!.id)).toBe(
          LEGAL_DOCUMENT.version,
        );
      });
    });

    it("a free team submit gives each member's registration that member's own version", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedIndividualAndTeamCabang(tx);
        const team = await formTeamIn(tx, fixture.competitionId, fixture.kimia, "kimia", 2);
        const [firstMember, secondMember] = team.members;
        await setMembershipVersion(tx, team.teamId, firstMember!.id, OLDER_LEGAL_VERSION);
        await setMembershipVersion(tx, team.teamId, secondMember!.id, null);

        await submitTeamAtT5(tx, fixture.competitionId, team);

        expect(OLDER_LEGAL_VERSION).not.toBe(LEGAL_DOCUMENT.version);
        expect((await registrationOf(tx, team.teamId, team.captain.id)).legalVersion).toBe(
          LEGAL_DOCUMENT.version,
        );
        expect((await registrationOf(tx, team.teamId, firstMember!.id)).legalVersion).toBe(
          OLDER_LEGAL_VERSION,
        );
        expect((await registrationOf(tx, team.teamId, secondMember!.id)).legalVersion).toBeNull();
      });
    });

    it("a paid team submit gives each member's registration that member's own version", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedIndividualAndTeamCabang(tx);
        await makeCabangPaid(tx, fixture.kimia);
        const team = await formTeamIn(tx, fixture.competitionId, fixture.kimia, "kimia", 2);
        const [firstMember, secondMember] = team.members;
        await setMembershipVersion(tx, team.teamId, firstMember!.id, OLDER_LEGAL_VERSION);
        await setMembershipVersion(tx, team.teamId, secondMember!.id, null);

        await submitTeamAtT5(tx, fixture.competitionId, team);

        const captainRow = await registrationOf(tx, team.teamId, team.captain.id);
        const payments = await tx
          .select({ id: financePayments.id })
          .from(financePayments)
          .where(eq(financePayments.competitionRegistrationId, captainRow.id));
        expect(payments).toHaveLength(1);
        expect(captainRow.legalVersion).toBe(LEGAL_DOCUMENT.version);
        expect((await registrationOf(tx, team.teamId, firstMember!.id)).legalVersion).toBe(
          OLDER_LEGAL_VERSION,
        );
        expect((await registrationOf(tx, team.teamId, secondMember!.id)).legalVersion).toBeNull();
      });
    });

    it("a member who joins a submitted team stores the version on the membership and on the registration", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedIndividualAndTeamCabang(tx);
        const team = await formTeamIn(tx, fixture.competitionId, fixture.kimia, "kimia", 1);
        await submitTeamAtT5(tx, fixture.competitionId, team);
        const lateMember = await seedCandidate(tx, "latemember");

        await joinOk(tx, team.captain, team.teamId, lateMember);

        expect(await membershipVersionOf(tx, team.teamId, lateMember.id)).toBe(
          LEGAL_DOCUMENT.version,
        );
        expect((await registrationOf(tx, team.teamId, lateMember.id)).legalVersion).toBe(
          LEGAL_DOCUMENT.version,
        );
      });
    });

    it("an unpublished individual result takes the time of its earliest publish audit row", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedIndividualAndTeamCabang(tx);
        const { host, competitionId } = fixture;
        const entrant = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        await draftResultViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1");
        await publishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);
        await unpublishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);
        await publishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);
        await unpublishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);
        const auditIds = await publishAuditIdsOf(tx, host.institutionId);
        expect(auditIds).toHaveLength(2);
        await setAuditCreatedAt(tx, auditIds[0]!, FIRST_AUDIT_AT);
        await setAuditCreatedAt(tx, auditIds[1]!, SECOND_AUDIT_AT);
        await clearFirstPublishedAt(tx, [entrant.registrationId]);

        await runFirstPublishedBackfill(tx);
        const afterFirstRun = await resultRowOf(tx, entrant.registrationId);
        await runFirstPublishedBackfill(tx);
        const afterSecondRun = await resultRowOf(tx, entrant.registrationId);

        expect(afterFirstRun.resultStatus).toBe("draft");
        expect(afterFirstRun.firstPublishedAt?.toISOString()).toBe(FIRST_AUDIT_AT.toISOString());
        expect(afterSecondRun.firstPublishedAt?.toISOString()).toBe(FIRST_AUDIT_AT.toISOString());
      });
    });

    it("an unpublished team result gives every member row the time of the audit row", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedIndividualAndTeamCabang(tx);
        const { host, competitionId } = fixture;
        const team = await formTeamIn(tx, competitionId, fixture.kimia, "kimia", 1);
        await submitTeamAtT5(tx, competitionId, team);
        const captainRow = await registrationOf(tx, team.teamId, team.captain.id);
        const memberRow = await registrationOf(tx, team.teamId, team.members[0]!.id);
        await draftResultViaRoute(tx, host, competitionId, captainRow.id, "Juara 3");
        await publishSingleResultViaRoute(tx, host, competitionId, captainRow.id);
        await unpublishSingleResultViaRoute(tx, host, competitionId, captainRow.id);
        const auditIds = await publishAuditIdsOf(tx, host.institutionId);
        expect(auditIds).toHaveLength(1);
        await setAuditCreatedAt(tx, auditIds[0]!, TEAM_AUDIT_AT);
        await clearFirstPublishedAt(tx, [captainRow.id, memberRow.id]);

        await runFirstPublishedBackfill(tx);
        const captainResult = await resultRowOf(tx, captainRow.id);
        const memberResult = await resultRowOf(tx, memberRow.id);

        expect(captainResult.resultStatus).toBe("draft");
        expect(memberResult.resultStatus).toBe("draft");
        expect(captainResult.firstPublishedAt?.toISOString()).toBe(TEAM_AUDIT_AT.toISOString());
        expect(memberResult.firstPublishedAt?.toISOString()).toBe(TEAM_AUDIT_AT.toISOString());
      });
    });

    it("a published individual result takes its published time", async () => {
      await inRollback(async (tx) => {
        const fixture = await publishedIndividualAndTeamCabang(tx);
        const { host, competitionId } = fixture;
        const entrant = await registerIndividualAtT5(tx, competitionId, fixture.biologi, "a");
        await draftResultViaRoute(tx, host, competitionId, entrant.registrationId, "Juara 1");
        await publishSingleResultViaRoute(tx, host, competitionId, entrant.registrationId);
        await clearFirstPublishedAt(tx, [entrant.registrationId]);

        await runFirstPublishedBackfill(tx);
        const stored = await resultRowOf(tx, entrant.registrationId);

        expect(stored.publishedAt).not.toBeNull();
        expect(stored.firstPublishedAt).not.toBeNull();
        expect(stored.firstPublishedAt?.getTime()).toBe(stored.publishedAt?.getTime());
      });
    });
  },
);
