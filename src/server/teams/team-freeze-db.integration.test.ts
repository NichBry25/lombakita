// @vitest-environment node

// What a frozen or waiting competition does to the hourly team close check and the join reminder,
// against real rows. Accounts come through the real sign-up and host step services, the Email
// organisasi through its real code services, workspaces and drafts through their services,
// publishing through the real publish route, teams through the team services, reports through the
// report service, and the freeze and the lift through their services. A row is planted directly only
// where no production path reaches it, and each such place says so. Every test runs in a transaction
// that is rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const mocks = vi.hoisted(() => ({
  sentCodes: [] as Array<{ email: string; code: string }>,
  organizationCodes: [] as Array<{ email: string; code: string }>,
  windowCounts: new Map<string, number>(),
}));

// The routes read the pooled connection and the session cookie, and this process has neither. Both
// are staged per request and reset before each test.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    serverEnv: { ...actual.serverEnv, authSecret: "test-registration-code-secret" },
  };
});

vi.mock("@/server/auth/email-verification", () => ({
  sendRegistrationVerificationEmail: async (options: { email: string; code: string }) => {
    mocks.sentCodes.push({ email: options.email, code: options.code });
  },
  sendOrganizationEmailCode: async (options: { email: string; code: string }) => {
    mocks.organizationCodes.push({ email: options.email, code: options.code });
  },
}));

vi.mock("@/server/redis/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/redis/rate-limit")>();
  return {
    ...actual,
    checkFixedWindowLimitFailClosed: async (params: {
      key: string;
      limit: number;
      windowSeconds: number;
    }) => {
      const count = (mocks.windowCounts.get(params.key) ?? 0) + 1;
      mocks.windowCounts.set(params.key, count);
      if (count > params.limit) {
        return { decision: "throttled" as const, retryAfterSeconds: params.windowSeconds };
      }
      return { decision: "allowed" as const };
    },
  };
});

// This process has no queue, so every enqueue is a spy that resolves. The tests read the two the
// close check and the reminder make.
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
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "recruiter" },
    } as unknown as AuthenticatedSession;
  },
  requireSessionRole: async () => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "recruiter" },
    } as unknown as AuthenticatedSession;
  },
}));

import {
  registerUserWithCredentials,
  verifyEmailCodeAndSetPassword,
} from "@/server/auth/credentials-auth";
import { markRoleAsVerified } from "@/server/auth/role-verification";
import {
  createInstitutionWorkspaceForUser,
  updateInstitutionProfileForOwnerBySlug,
} from "@/server/institution-workspace/institution-service";
import {
  confirmOrganizationEmailCode,
  issueOrganizationEmailCode,
} from "@/server/host-trust/organization-email-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import type { CompetitionDraftFields } from "@/server/competitions/competition-core";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { setCompetitionOrganizerContactForEditor } from "@/server/competitions/competition-organizer-contact-service";
import {
  freezeCompetition,
  liftCompetitionFreeze,
} from "@/server/competitions/competition-freeze-service";
import { createCompetitionReport } from "@/server/competitions/competition-report-service";
import { TeamError } from "@/server/teams/team-core";
import {
  acceptTeamInvitationForUser,
  createTeam,
  inviteTeamMember,
} from "@/server/teams/team-service";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";
import {
  TEAM_BELOW_MINIMUM_CANCELLATION_REASON,
  markJoinReminderForCurrentClose,
  remindCaptainsBeforeClose,
  runTeamCloseCheck,
  settleTeamsAtRegistrationClose,
} from "@/server/teams/team-close-check-service";
import { enqueueTeamCancelledBelowMinimum, enqueueTeamJoinReminder } from "@/server/async/enqueue";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";

const PASSWORD = "fresh-pass-3";

const CANDIDATE_DETAILS = {
  name: "Rina Pratama",
  signupRole: "candidate",
  fullName: "Rina Pratama",
  phoneNumber: "0812345678",
  occupation: "college_student",
  dateOfBirth: "2000-01-15",
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const GUIDELINE_ITEM = "tanpa-kata-sandi";
const FREEZE_NOTE = "Diminta transfer di luar rekening yang tertulis.";
const LIFT_NOTE = "Tidak terbukti.";
const REPORT_INPUT = { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" };

// Every competition here is a free team competition of 3 to 4, so a team of 2 is short.
const SHORT_TEAM_DRAFT: CompetitionDraftFields = { mode: "team", minTeamSize: 3, maxTeamSize: 4 };

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      routeState.transaction = tx as unknown as Database;
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  } finally {
    routeState.transaction = null;
  }
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sentCodes.length = 0;
  mocks.organizationCodes.length = 0;
  mocks.windowCounts.clear();
  routeState.transaction = null;
  routeState.actorUserId = null;
});

// ── Accounts, workspaces and staff ───────────────────────────────────────────────────────────

// A fresh part for every address and name, so test files running at once never wait on one
// another's uncommitted unique rows.
const freshPart = (): string => randomUUID().slice(0, 8);

const latestCode = (): string => {
  const sent = mocks.sentCodes.at(-1);
  if (!sent) throw new Error("No code was sent");
  return sent.code;
};

const latestOrganizationCodeFor = (address: string): string => {
  const sent = mocks.organizationCodes.filter((entry) => entry.email === address).at(-1);
  if (!sent) throw new Error(`No Email organisasi code was sent to ${address}`);
  return sent.code;
};

const userIdOfAddress = async (tx: Database, address: string): Promise<string> => {
  const [row] = await tx
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, address));
  if (!row) throw new Error("No user row");
  return row.id;
};

const signUpParticipant = async (tx: Database, address: string): Promise<string> => {
  await registerUserWithCredentials(
    { ...CANDIDATE_DETAILS, email: address, password: PASSWORD },
    tx,
  );
  await verifyEmailCodeAndSetPassword(
    { ...CANDIDATE_DETAILS, email: address, code: latestCode(), password: PASSWORD },
    tx,
  );
  return userIdOfAddress(tx, address);
};

const signUpCandidate = (tx: Database): Promise<string> =>
  signUpParticipant(tx, `peserta.${freshPart()}@peserta.local`);

const signUpReporter = (tx: Database): Promise<string> =>
  signUpParticipant(tx, `pelapor.${freshPart()}@pelapor.local`);

// Signs in under .local, which no trust source accepts, so trust comes from the Email organisasi.
const signUpHost = async (tx: Database, label: string): Promise<string> => {
  const userId = await signUpParticipant(tx, `${label}.${freshPart()}@pemilik.local`);
  await markRoleAsVerified(userId, "recruiter", null, tx);
  return userId;
};

const usernameOf = async (tx: Database, userId: string): Promise<string> => {
  const [row] = await tx
    .select({ username: schema.users.username })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  if (!row) throw new Error("No user row");
  return row.username;
};

// Confirms an Email organisasi through the real code services, which also trusts the account.
const confirmOrganizationEmail = async (
  tx: Database,
  userId: string,
  address: string,
): Promise<void> => {
  await issueOrganizationEmailCode(userId, address, tx);
  await confirmOrganizationEmailCode(userId, latestOrganizationCodeFor(address), tx);
};

// Planted directly: the house plants platform_ops accounts, because no sign-up path creates one.
const seedStaff = async (tx: Database): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `ops_freeze_${suffix}@example.test`,
      username: `ops_freeze_${suffix}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No staff row");
  return row.id;
};

type Owner = { institutionId: string; slug: string; ownerId: string };

// The owner signed up and took the host step, confirmed an Email organisasi (which trusts the
// account), created the workspace and saved its website.
const buildUntickedOwner = async (tx: Database): Promise<Owner> => {
  const ownerId = await signUpHost(tx, "pemilik");
  await confirmOrganizationEmail(tx, ownerId, `budi.${freshPart()}@students.acme.example`);
  const workspace = await createInstitutionWorkspaceForUser(
    ownerId,
    { displayName: `Ruang Kerja ${freshPart()}`, institutionType: "company" },
    tx,
  );
  await updateInstitutionProfileForOwnerBySlug(
    ownerId,
    workspace.slug,
    { websiteUrl: "https://www.acme.example" },
    tx,
  );
  return { institutionId: workspace.institutionId, slug: workspace.slug, ownerId };
};

// ── Drafts and publishing ────────────────────────────────────────────────────────────────────

const validTimeline = () => {
  const now = Date.now();
  return {
    registrationStartAt: new Date(now + 7 * DAY_MS),
    registrationEndAt: new Date(now + 14 * DAY_MS),
    participantConfirmationAt: new Date(now + 20 * DAY_MS),
    eventStartAt: new Date(now + 30 * DAY_MS),
    eventEndAt: new Date(now + 31 * DAY_MS),
    resultAnnouncementAt: new Date(now + 40 * DAY_MS),
  };
};

// The timeline of the close check tests that run past the event start: R is the real clock the test
// read once at its start, the close E is R plus 14 days, the participant confirmation moment P is E
// plus 12 hours, the event start S is E plus one day.
const timelineFrom = (r: number): CompetitionDraftFields => {
  const closeAt = r + 14 * DAY_MS;
  const eventStartAt = closeAt + DAY_MS;
  return {
    registrationStartAt: new Date(r + DAY_MS),
    registrationEndAt: new Date(closeAt),
    participantConfirmationAt: new Date(closeAt + 12 * HOUR_MS),
    eventStartAt: new Date(eventStartAt),
    eventEndAt: new Date(eventStartAt + DAY_MS),
    resultAnnouncementAt: new Date(eventStartAt + 5 * DAY_MS),
  };
};

const createPublishableDraft = async (
  tx: Database,
  owner: Owner,
  title: string,
  patch: CompetitionDraftFields,
): Promise<string> => {
  const draft = await createCompetitionDraft(
    owner.ownerId,
    {
      institutionSlug: owner.slug,
      title,
      description: "Deskripsi kompetisi untuk pengujian.",
      slug: null,
      category: "hackathon",
      mode: "individual",
      ...validTimeline(),
    },
    tx,
  );
  await updateCompetitionDraft(owner.ownerId, draft.id, { location: "online" }, tx);
  await setCompetitionEligibilityForEditor(owner.ownerId, draft.id, { audience: ["umum"] }, tx);
  await setCompetitionOrganizerContactForEditor(
    owner.ownerId,
    draft.id,
    { kind: "whatsapp", value: "081298765432" },
    tx,
  );
  await updateCompetitionDraft(owner.ownerId, draft.id, patch, tx);
  return draft.id;
};

const storedStatusOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select({ status: schema.competitions.status })
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row.status;
};

const pressPublish = async (
  tx: Database,
  owner: Owner,
  competitionId: string,
): Promise<{ status: number }> => {
  routeState.transaction = tx;
  routeState.actorUserId = owner.ownerId;
  const response = await publishRoute(
    new Request(
      `http://localhost/api/v1/institutions/${owner.slug}/competitions/${competitionId}/publish`,
      { method: "POST", headers: { [SESSION_USER_HEADER]: owner.ownerId } },
    ),
    { params: Promise.resolve({ institutionSlug: owner.slug, competitionId }) },
  );
  return { status: response.status };
};

// A published free team competition of the workspace: the draft is published through the publish
// route, and the stored status is the precondition every test reads. The participant confirmation
// moment is planted null right after publish when the test asks for it: every publish since the
// participation decisions needs the moment and the published edit keeps a null, so a row published
// before those decisions holds one that no production path builds today.
const buildPublishedTeamCompetition = async (
  tx: Database,
  owner: Owner,
  title: string,
  options: { timelineFrom?: number; withNoConfirmationMoment?: boolean } = {},
): Promise<string> => {
  const patch =
    options.timelineFrom === undefined
      ? SHORT_TEAM_DRAFT
      : { ...SHORT_TEAM_DRAFT, ...timelineFrom(options.timelineFrom) };
  const competitionId = await createPublishableDraft(tx, owner, title, patch);
  await pressPublish(tx, owner, competitionId);
  expect(await storedStatusOf(tx, competitionId)).toBe("published");
  if (options.withNoConfirmationMoment) {
    await tx
      .update(schema.competitions)
      .set({ participantConfirmationAt: null })
      .where(eq(schema.competitions.id, competitionId));
    expect((await competitionRowOf(tx, competitionId)).participantConfirmationAt).toBeNull();
  }
  return competitionId;
};

const competitionRowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

// E is the registration close, S the event start, N the registration start plus one hour, as the
// draft stored them.
const storedDatesOf = async (tx: Database, competitionId: string) => {
  const row = await competitionRowOf(tx, competitionId);
  if (!row.registrationEndAt || !row.eventStartAt || !row.registrationStartAt) {
    throw new Error("A date is missing");
  }
  return {
    closeAt: row.registrationEndAt,
    eventStartAt: row.eventStartAt,
    registrationNowAt: new Date(row.registrationStartAt.getTime() + HOUR_MS),
  };
};

// ── Reports, freezes and lifts ───────────────────────────────────────────────────────────────

const fileReport = async (tx: Database, competitionId: string): Promise<string> => {
  const reporterId = await signUpReporter(tx);
  const report = await createCompetitionReport(reporterId, competitionId, REPORT_INPUT, tx);
  return report.id;
};

// A report of its own and the freeze of its competition, by staff, with the clock the test names.
const freezeCompetitionOnReport = async (
  tx: Database,
  staffId: string,
  competitionId: string,
  now: Date,
): Promise<void> => {
  const reportId = await fileReport(tx, competitionId);
  await freezeCompetition(
    staffId,
    competitionId,
    { reportIds: [reportId], guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
    tx,
    now,
  );
};

const lift = (tx: Database, staffId: string, competitionId: string, now: Date) =>
  liftCompetitionFreeze(staffId, competitionId, { note: LIFT_NOTE }, tx, now);

// A competition waiting for the date check: frozen a day before its close and lifted a day after.
const makeCompetitionWait = async (
  tx: Database,
  staffId: string,
  competitionId: string,
): Promise<void> => {
  const dates = await storedDatesOf(tx, competitionId);
  await freezeCompetitionOnReport(
    tx,
    staffId,
    competitionId,
    new Date(dates.closeAt.getTime() - DAY_MS),
  );
  await lift(tx, staffId, competitionId, new Date(dates.closeAt.getTime() + DAY_MS));
  expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).not.toBeNull();
};

// ── Teams ────────────────────────────────────────────────────────────────────────────────────

type ShortTeam = {
  teamId: string;
  captainId: string;
  memberId: string;
  pendingInviteeId: string;
  pendingInvitationId: string;
};

type ShortTeamClock = { formedAt: Date; joinedAt: Date; submittedAt: Date };

// A short team: the captain and one member who joined through an invite and its acceptance,
// submitted through submitTeamRegistration while a third invite is pending, so the free team
// registers short.
const buildShortTeam = async (
  tx: Database,
  competitionId: string,
  name: string,
  clock: ShortTeamClock,
): Promise<ShortTeam> => {
  const captainId = await signUpCandidate(tx);
  const memberId = await signUpCandidate(tx);
  const pendingInviteeId = await signUpCandidate(tx);
  const team = await createTeam(captainId, competitionId, { name }, tx, clock.formedAt);
  const memberInvitation = await inviteTeamMember(
    captainId,
    team.id,
    { invitedIdentifier: await usernameOf(tx, memberId) },
    tx,
    clock.formedAt,
  );
  const pendingInvitation = await inviteTeamMember(
    captainId,
    team.id,
    { invitedIdentifier: await usernameOf(tx, pendingInviteeId) },
    tx,
    clock.formedAt,
  );
  await acceptTeamInvitationForUser(memberInvitation.id, memberId, tx, clock.joinedAt);
  await submitTeamRegistration(captainId, competitionId, team.id, tx, clock.submittedAt);
  return {
    teamId: team.id,
    captainId,
    memberId,
    pendingInviteeId,
    pendingInvitationId: pendingInvitation.id,
  };
};

const buildShortTeamAt = (tx: Database, competitionId: string, name: string, at: Date) =>
  buildShortTeam(tx, competitionId, name, { formedAt: at, joinedAt: at, submittedAt: at });

const teamStateOf = async (tx: Database, teamId: string) => {
  const [team] = await tx
    .select({
      status: schema.teams.status,
      joinReminderCloseAt: schema.teams.joinReminderCloseAt,
    })
    .from(schema.teams)
    .where(eq(schema.teams.id, teamId));
  if (!team) throw new Error("No team row");
  const registrations = await tx
    .select({
      status: schema.competitionRegistrations.status,
      cancellationReason: schema.competitionRegistrations.cancellationReason,
    })
    .from(schema.competitionRegistrations)
    .where(eq(schema.competitionRegistrations.teamId, teamId));
  return { ...team, registrations };
};

const expectTeamStillRegistered = async (tx: Database, teamId: string) => {
  const state = await teamStateOf(tx, teamId);
  expect(state.status).toBe("submitted");
  expect(state.registrations.map((row) => row.status)).toEqual(["confirmed", "confirmed"]);
};

const expectTeamRevertedAtClose = async (tx: Database, teamId: string) => {
  const state = await teamStateOf(tx, teamId);
  expect(state.status).toBe("forming");
  expect(state.registrations.map((row) => row.status)).toEqual(["cancelled", "cancelled"]);
  expect(state.registrations.map((row) => row.cancellationReason)).toEqual([
    TEAM_BELOW_MINIMUM_CANCELLATION_REASON,
    TEAM_BELOW_MINIMUM_CANCELLATION_REASON,
  ]);
};

const cancelledNoticeTeamIds = (): string[] =>
  vi
    .mocked(enqueueTeamCancelledBelowMinimum)
    .mock.calls.map((call) => (call[0] as { teamId: string }).teamId);

const reminderTeamIds = (): string[] =>
  vi
    .mocked(enqueueTeamJoinReminder)
    .mock.calls.map((call) => (call[0] as { teamId: string }).teamId);

const refusalOf = async (promise: Promise<unknown>): Promise<unknown> => {
  const outcome = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  if (outcome === null) throw new Error("Expected a refusal, but the call resolved");
  return outcome;
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)(
  "team close check and reminder under a freeze (real database)",
  () => {
    it("the team close check leaves a frozen or waiting competition's teams alone", async () => {
      await inRollback(async (tx) => {
        const owner = await buildUntickedOwner(tx);
        const staffId = await seedStaff(tx);
        const live = await buildPublishedTeamCompetition(tx, owner, "Lomba Hidup");
        const frozen = await buildPublishedTeamCompetition(tx, owner, "Lomba Beku");
        const waiting = await buildPublishedTeamCompetition(tx, owner, "Lomba Tunggu");
        const dates = await storedDatesOf(tx, live);
        const liveTeam = await buildShortTeamAt(tx, live, "Tim Hidup", dates.registrationNowAt);
        const frozenTeam = await buildShortTeamAt(tx, frozen, "Tim Beku", dates.registrationNowAt);
        const waitingTeam = await buildShortTeamAt(
          tx,
          waiting,
          "Tim Tunggu",
          dates.registrationNowAt,
        );
        await freezeCompetitionOnReport(
          tx,
          staffId,
          frozen,
          new Date(dates.closeAt.getTime() - DAY_MS),
        );
        await makeCompetitionWait(tx, staffId, waiting);
        const checkAt = new Date(dates.closeAt.getTime() + DAY_MS + HOUR_MS);

        await runTeamCloseCheck(checkAt, tx);
        const settledFrozen = await settleTeamsAtRegistrationClose(frozen, checkAt, tx);
        const settledWaiting = await settleTeamsAtRegistrationClose(waiting, checkAt, tx);

        await expectTeamStillRegistered(tx, frozenTeam.teamId);
        await expectTeamStillRegistered(tx, waitingTeam.teamId);
        expect(settledFrozen.cancelledTeams).toEqual([]);
        expect(settledWaiting.cancelledTeams).toEqual([]);
        await expectTeamRevertedAtClose(tx, liveTeam.teamId);
      });
    }, 300_000);

    it("a team that took part is not cancelled after a lift past the event start", async () => {
      await inRollback(async (tx) => {
        const r = Date.now();
        const owner = await buildUntickedOwner(tx);
        const staffId = await seedStaff(tx);
        const competitionId = await buildPublishedTeamCompetition(
          tx,
          owner,
          "Lomba Debat Pelajar",
          {
            timelineFrom: r,
          },
        );
        const dates = await storedDatesOf(tx, competitionId);
        const team = await buildShortTeam(tx, competitionId, "Tim Andi", {
          formedAt: new Date(dates.closeAt.getTime() - 8 * DAY_MS),
          joinedAt: new Date(dates.closeAt.getTime() - 8 * DAY_MS + HOUR_MS),
          submittedAt: new Date(dates.closeAt.getTime() - 7 * DAY_MS),
        });
        await freezeCompetitionOnReport(
          tx,
          staffId,
          competitionId,
          new Date(dates.closeAt.getTime() - 5 * DAY_MS),
        );
        const acceptError = await refusalOf(
          acceptTeamInvitationForUser(
            team.pendingInvitationId,
            team.pendingInviteeId,
            tx,
            new Date(dates.closeAt.getTime() - 4 * DAY_MS),
          ),
        );
        await lift(tx, staffId, competitionId, new Date(dates.eventStartAt.getTime() + 3 * DAY_MS));
        const checkAt = new Date(dates.eventStartAt.getTime() + 3 * DAY_MS + HOUR_MS);

        await runTeamCloseCheck(checkAt, tx);
        const settled = await settleTeamsAtRegistrationClose(competitionId, checkAt, tx);

        await expectTeamStillRegistered(tx, team.teamId);
        expect(cancelledNoticeTeamIds()).not.toContain(team.teamId);
        expect(settled.cancelledTeams).toEqual([]);
        expect(acceptError).toBeInstanceOf(TeamError);
        expect(acceptError).toMatchObject({ code: "competition_frozen", status: 409 });
        expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).toBeNull();
      });
    }, 300_000);

    it("with no participant confirmation moment, a team that took part is not cancelled after a lift past the event start", async () => {
      await inRollback(async (tx) => {
        const r = Date.now();
        const owner = await buildUntickedOwner(tx);
        const staffId = await seedStaff(tx);
        const competitionId = await buildPublishedTeamCompetition(
          tx,
          owner,
          "Lomba Debat Pelajar",
          {
            timelineFrom: r,
            withNoConfirmationMoment: true,
          },
        );
        expect((await competitionRowOf(tx, competitionId)).participantConfirmationAt).toBeNull();
        const dates = await storedDatesOf(tx, competitionId);
        const team = await buildShortTeam(tx, competitionId, "Tim Andi", {
          formedAt: new Date(dates.closeAt.getTime() - 8 * DAY_MS),
          joinedAt: new Date(dates.closeAt.getTime() - 8 * DAY_MS + HOUR_MS),
          submittedAt: new Date(dates.closeAt.getTime() - 7 * DAY_MS),
        });
        await freezeCompetitionOnReport(
          tx,
          staffId,
          competitionId,
          new Date(dates.closeAt.getTime() - 5 * DAY_MS),
        );
        const acceptError = await refusalOf(
          acceptTeamInvitationForUser(
            team.pendingInvitationId,
            team.pendingInviteeId,
            tx,
            new Date(dates.closeAt.getTime() - 4 * DAY_MS),
          ),
        );
        await lift(tx, staffId, competitionId, new Date(dates.eventStartAt.getTime() + 3 * DAY_MS));
        const checkAt = new Date(dates.eventStartAt.getTime() + 3 * DAY_MS + HOUR_MS);

        await runTeamCloseCheck(checkAt, tx);
        const settled = await settleTeamsAtRegistrationClose(competitionId, checkAt, tx);

        await expectTeamStillRegistered(tx, team.teamId);
        expect(cancelledNoticeTeamIds()).not.toContain(team.teamId);
        expect(settled.cancelledTeams).toEqual([]);
        expect(acceptError).toBeInstanceOf(TeamError);
        expect(acceptError).toMatchObject({ code: "competition_frozen", status: 409 });
        expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).toBeNull();
      });
    }, 300_000);

    it("a never frozen competition with no participant confirmation moment keeps today's cancellation after its event start", async () => {
      await inRollback(async (tx) => {
        const r = Date.now();
        const owner = await buildUntickedOwner(tx);
        const competitionId = await buildPublishedTeamCompetition(tx, owner, "Lomba Tanpa Beku", {
          timelineFrom: r,
          withNoConfirmationMoment: true,
        });
        const dates = await storedDatesOf(tx, competitionId);
        const team = await buildShortTeamAt(
          tx,
          competitionId,
          "Tim Biasa",
          new Date(dates.closeAt.getTime() - 7 * DAY_MS),
        );

        await runTeamCloseCheck(new Date(dates.eventStartAt.getTime() + 3 * DAY_MS + HOUR_MS), tx);

        await expectTeamRevertedAtClose(tx, team.teamId);
      });
    }, 300_000);

    it("only the competition's own freeze across its own close holds the check", async () => {
      await inRollback(async (tx) => {
        const r = Date.now();
        const owner = await buildUntickedOwner(tx);
        const staffId = await seedStaff(tx);
        const options = { timelineFrom: r, withNoConfirmationMoment: true };
        const acrossClose = await buildPublishedTeamCompetition(tx, owner, "Lomba Xc", options);
        const neverFrozen = await buildPublishedTeamCompetition(tx, owner, "Lomba Y", options);
        const afterClose = await buildPublishedTeamCompetition(tx, owner, "Lomba Z", options);
        const beforeClose = await buildPublishedTeamCompetition(tx, owner, "Lomba V", options);
        const dates = await storedDatesOf(tx, acrossClose);
        const submittedAt = new Date(dates.closeAt.getTime() - 7 * DAY_MS);
        const teams = {
          acrossClose: await buildShortTeamAt(tx, acrossClose, "Tim Xc", submittedAt),
          neverFrozen: await buildShortTeamAt(tx, neverFrozen, "Tim Y", submittedAt),
          afterClose: await buildShortTeamAt(tx, afterClose, "Tim Z", submittedAt),
          beforeClose: await buildShortTeamAt(tx, beforeClose, "Tim V", submittedAt),
        };
        const liftedAt = new Date(dates.eventStartAt.getTime() + 3 * DAY_MS);
        await freezeCompetitionOnReport(
          tx,
          staffId,
          acrossClose,
          new Date(dates.closeAt.getTime() - 5 * DAY_MS),
        );
        await lift(tx, staffId, acrossClose, liftedAt);
        await freezeCompetitionOnReport(
          tx,
          staffId,
          afterClose,
          new Date(dates.closeAt.getTime() + 2 * HOUR_MS),
        );
        await lift(tx, staffId, afterClose, liftedAt);
        await freezeCompetitionOnReport(
          tx,
          staffId,
          beforeClose,
          new Date(dates.closeAt.getTime() - 5 * DAY_MS),
        );
        await lift(tx, staffId, beforeClose, new Date(dates.closeAt.getTime() - 3 * DAY_MS));

        await runTeamCloseCheck(new Date(liftedAt.getTime() + HOUR_MS), tx);

        await expectTeamRevertedAtClose(tx, teams.neverFrozen.teamId);
        await expectTeamRevertedAtClose(tx, teams.afterClose.teamId);
        await expectTeamRevertedAtClose(tx, teams.beforeClose.teamId);
        await expectTeamStillRegistered(tx, teams.acrossClose.teamId);
      });
    }, 300_000);

    it("the join reminder skips a frozen or waiting competition", async () => {
      await inRollback(async (tx) => {
        const owner = await buildUntickedOwner(tx);
        const staffId = await seedStaff(tx);
        const live = await buildPublishedTeamCompetition(tx, owner, "Lomba Hidup Dua");
        const frozen = await buildPublishedTeamCompetition(tx, owner, "Lomba Beku Dua");
        const waiting = await buildPublishedTeamCompetition(tx, owner, "Lomba Tunggu Dua");
        const dates = await storedDatesOf(tx, live);
        const liveTeam = await buildShortTeamAt(tx, live, "Tim Hidup", dates.registrationNowAt);
        const frozenTeam = await buildShortTeamAt(tx, frozen, "Tim Beku", dates.registrationNowAt);
        const waitingTeam = await buildShortTeamAt(
          tx,
          waiting,
          "Tim Tunggu",
          dates.registrationNowAt,
        );
        await freezeCompetitionOnReport(
          tx,
          staffId,
          frozen,
          new Date(dates.closeAt.getTime() - 2 * DAY_MS),
        );
        await makeCompetitionWait(tx, staffId, waiting);
        await updateCompetitionDraft(
          owner.ownerId,
          waiting,
          { registrationEndAt: new Date(dates.closeAt.getTime() + 3 * DAY_MS) },
          tx,
        );
        const firstWindow = new Date(dates.closeAt.getTime() - 12 * HOUR_MS);
        const movedClose = new Date(dates.closeAt.getTime() + 3 * DAY_MS);
        const secondWindow = new Date(movedClose.getTime() - 12 * HOUR_MS);

        await remindCaptainsBeforeClose(firstWindow, tx);
        await remindCaptainsBeforeClose(secondWindow, tx);
        const markedFrozen = await markJoinReminderForCurrentClose(
          [frozenTeam.teamId],
          firstWindow,
          new Date(dates.closeAt.getTime() + 12 * HOUR_MS),
          tx,
        );
        const markedWaiting = await markJoinReminderForCurrentClose(
          [waitingTeam.teamId],
          secondWindow,
          new Date(movedClose.getTime() + 12 * HOUR_MS),
          tx,
        );

        expect(markedFrozen).toEqual([]);
        expect(markedWaiting).toEqual([]);
        expect((await teamStateOf(tx, frozenTeam.teamId)).joinReminderCloseAt).toBeNull();
        expect((await teamStateOf(tx, waitingTeam.teamId)).joinReminderCloseAt).toBeNull();
        const reminded = reminderTeamIds();
        expect(reminded).toContain(liveTeam.teamId);
        expect(reminded).not.toContain(frozenTeam.teamId);
        expect(reminded).not.toContain(waitingTeam.teamId);
      });
    }, 300_000);
  },
);
