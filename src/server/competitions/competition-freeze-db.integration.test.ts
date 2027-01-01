// @vitest-environment node

// The staff freeze and lift of a reported competition, what a frozen or waiting competition leaves,
// and the notices, against real rows. Accounts come through the real sign-up and host step services,
// the Email organisasi through its real code services, workspaces, invitations and drafts through
// their services, publishing through the real publish route, registrations and teams through their
// services, reports through the report service, and the freeze and the lift through their services
// and route handlers. A row is planted directly only where no production path reaches it, and each
// such place says so. Every test runs in a transaction that is rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, asc, eq } from "drizzle-orm";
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

// The search engine stub: whether it is configured, the hits a query returns, and the two writes the
// sync job makes.
const searchState = vi.hoisted(() => ({
  available: false,
  hits: [] as Array<{ id: string }>,
  addDocuments: vi.fn(async (..._args: unknown[]) => ({})),
  deleteDocument: vi.fn(async (..._args: unknown[]) => ({})),
}));

const emailSpy = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));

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
// freeze and the lift make.
vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues };
});

vi.mock("@/server/notifications/notification-email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/notifications/notification-email")>();
  return { ...actual, sendCompetitionFreezeNoticeEmail: emailSpy };
});

vi.mock("@/server/search/availability", () => ({
  isMeilisearchAvailable: () => searchState.available,
}));

vi.mock("@/server/search/client", () => ({
  getMeilisearchClient: () => ({
    index: () => ({
      search: async () => ({
        hits: searchState.hits,
        estimatedTotalHits: searchState.hits.length,
      }),
      addDocuments: searchState.addDocuments,
      deleteDocument: searchState.deleteDocument,
    }),
  }),
}));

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
  acceptInstitutionInvitationForUser,
  createInstitutionInvitation,
} from "@/server/institution-invitations/invitation-service";
import { removeMember } from "@/server/institution-members/member-service";
import {
  confirmOrganizationEmailCode,
  issueOrganizationEmailCode,
} from "@/server/host-trust/organization-email-service";
import {
  createCompetitionDraft,
  unpublishCompetition,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import { dateAndTimeOf } from "@/server/reposts/repost-category-store";
import { assertCompetitionAccess } from "@/server/competitions/competition-access";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { cancelCompetitionForInsufficientParticipation } from "@/server/competitions/competition-participation-service";
import {
  getPublicCompetitionDetail,
  listFeaturedCompetitions,
  listPublicCompetitions,
  listSitemapCompetitions,
} from "@/server/competitions/competition-public-service";
import { CompetitionFreezeError } from "@/server/competitions/competition-freeze-core";
import {
  freezeCompetition,
  liftCompetitionFreeze,
} from "@/server/competitions/competition-freeze-service";
import { CompetitionReportError } from "@/server/competitions/competition-report-core";
import {
  closeCompetitionReports,
  createCompetitionReport,
  listReportQueue,
} from "@/server/competitions/competition-report-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import {
  acceptTeamInvitationForUser,
  createTeam,
  disbandTeam,
  inviteTeamMember,
  removeTeamMember,
} from "@/server/teams/team-service";
import {
  cancelTeamRegistration,
  submitTeamRegistration,
} from "@/server/teams/team-registration-service";
import { setFeaturedPlacement } from "@/server/featured/featured-placement-service";
import { suspendInstitution } from "@/server/moderation/moderation-service";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import {
  processCompetitionSearchSyncJob,
  type CompetitionSearchSyncJob,
} from "@/server/async/jobs/competition-search-sync";
import {
  processCompetitionFreezeNoticeJob,
  type CompetitionFreezeNoticeJob,
} from "@/server/async/jobs/competition-freeze-notice";
import {
  enqueueCompetitionFreezeNotice,
  enqueueCompetitionSearchSync,
} from "@/server/async/enqueue";
import type { CompetitionFreezeNoticePayload } from "@/server/async/contracts";
import { COMPETITION_GUIDELINE_WORDS } from "@/lib/language/words/competition-guideline-words";
import { formatWib } from "@/lib/dates/date-format";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { POST as freezeRoute } from "@/app/api/platform-ops/competitions/[competitionId]/freeze/route";
import { POST as unfreezeRoute } from "@/app/api/platform-ops/competitions/[competitionId]/unfreeze/route";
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
const FROZEN_EVENT = "platform_ops_competition_frozen";
const LIFTED_EVENT = "platform_ops_competition_freeze_lifted";
const NOTICE_TYPE = "competition_freeze_notice";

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
  searchState.available = false;
  searchState.hits = [];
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

const emailOf = async (tx: Database, userId: string): Promise<string> => {
  const [row] = await tx
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  if (!row) throw new Error("No user row");
  return row.email;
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

// Planted directly: no production path gives a platform_ops account a membership. The staff member
// is tied to the workspace, which is the relationship the operator conflict rule reads.
const seedTiedStaff = async (tx: Database, institutionId: string): Promise<string> => {
  const staffId = await seedStaff(tx);
  await tx.insert(schema.institutionMemberships).values({
    institutionId,
    userId: staffId,
    membershipRole: "institution_staff",
    status: "active",
  });
  return staffId;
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

const addMember = async (
  tx: Database,
  owner: Owner,
  invitedRole: "institution_staff" | "institution_member",
): Promise<string> => {
  const userId = await signUpHost(tx, "rekan");
  const invitation = await createInstitutionInvitation(
    owner.ownerId,
    owner.slug,
    { invitedIdentifier: await usernameOf(tx, userId), invitedRole },
    tx,
  );
  await acceptInstitutionInvitationForUser(invitation.id, userId, ["candidate", "recruiter"], tx);
  return userId;
};

// ── Drafts and publishing ────────────────────────────────────────────────────────────────────

const validTimeline = () => {
  const now = Date.now();
  return {
    registrationStartAt: new Date(now + 7 * DAY_MS),
    registrationEndAt: new Date(now + 14 * DAY_MS),
    eventStartAt: new Date(now + 30 * DAY_MS),
    eventEndAt: new Date(now + 31 * DAY_MS),
    resultAnnouncementAt: new Date(now + 40 * DAY_MS),
  };
};

type ExtraDraftInput = {
  minimumParticipantEntries?: number;
  mode?: "team";
  minTeamSize?: number;
  maxTeamSize?: number;
};

// The first cabang of a draft carries the draft's own dates, mode and topics. The publish checklist
// reads the audience from the cabang, so it takes one here.
const completeFirstCabang = async (
  tx: Database,
  ownerId: string,
  competitionId: string,
): Promise<void> => {
  const [first] = await loadHostedCategories(tx, competitionId);
  await setHostedCategoriesForEditor(
    ownerId,
    competitionId,
    { categories: [{ ...first!, audience: ["umum"] }] },
    tx,
  );
};

const createPublishableDraft = async (
  tx: Database,
  owner: Owner,
  title: string,
  extraDraftInput: ExtraDraftInput = {},
): Promise<string> => {
  const draft = await createCompetitionDraft(
    owner.ownerId,
    {
      institutionSlug: owner.slug,
      title,
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["hackathon"],
      mode: "individual",
      ...validTimeline(),
      ...extraDraftInput,
    },
    tx,
  );
  await updateCompetitionDraft(owner.ownerId, draft.id, { location: "online" }, tx);
  await setCompetitionEligibilityForEditor(owner.ownerId, draft.id, { audience: ["umum"] }, tx);
  await completeFirstCabang(tx, owner.ownerId, draft.id);
  await replaceCompetitionContactsForEditor(
    owner.ownerId,
    draft.id,
    { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
    tx,
  );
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

// A published competition: the draft is published through the publish route, and the stored status
// is the precondition every test reads.
const buildPublishedCompetition = async (
  tx: Database,
  title: string,
  extraDraftInput: ExtraDraftInput = {},
  owner?: Owner,
): Promise<{ owner: Owner; competitionId: string }> => {
  const competitionOwner = owner ?? (await buildUntickedOwner(tx));
  const competitionId = await createPublishableDraft(tx, competitionOwner, title, extraDraftInput);
  await pressPublish(tx, competitionOwner, competitionId);
  expect(await storedStatusOf(tx, competitionId)).toBe("published");
  return { owner: competitionOwner, competitionId };
};

const competitionRowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

// The registration close and the event start, as the draft stored them.
const storedDatesOf = async (tx: Database, competitionId: string) => {
  const row = await competitionRowOf(tx, competitionId);
  if (!row.registrationEndAt || !row.eventStartAt) throw new Error("A date is missing");
  return {
    closeAt: row.registrationEndAt,
    eventStartAt: row.eventStartAt,
  };
};

const slugOf = async (tx: Database, competitionId: string): Promise<string> =>
  (await competitionRowOf(tx, competitionId)).slug;

// ── Reports, freezes and lifts ───────────────────────────────────────────────────────────────

const fileReport = async (tx: Database, competitionId: string): Promise<string> => {
  const reporterId = await signUpCandidate(tx);
  const report = await createCompetitionReport(reporterId, competitionId, REPORT_INPUT, tx);
  return report.id;
};

const freeze = (
  tx: Database,
  staffId: string,
  competitionId: string,
  reportIds: string[],
  now?: Date,
) =>
  freezeCompetition(
    staffId,
    competitionId,
    { reportIds, guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
    tx,
    now,
  );

const lift = (tx: Database, staffId: string, competitionId: string, now?: Date) =>
  liftCompetitionFreeze(staffId, competitionId, { note: LIFT_NOTE }, tx, now);

const refusalOf = async (promise: Promise<unknown>): Promise<unknown> => {
  const outcome = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  if (outcome === null) throw new Error("Expected a refusal, but the call resolved");
  return outcome;
};

const expectFreezeRefusal = (error: unknown, code: string, status: number) => {
  expect(error).toBeInstanceOf(CompetitionFreezeError);
  expect(error).toMatchObject({ code, status });
};

const expectReportRefusal = (error: unknown, code: string, status: number) => {
  expect(error).toBeInstanceOf(CompetitionReportError);
  expect(error).toMatchObject({ code, status });
};

const callRoute = async (
  handler: typeof freezeRoute,
  tx: Database,
  staffId: string,
  competitionId: string,
  action: "freeze" | "unfreeze",
  body: Record<string, unknown>,
): Promise<{ status: number; body: { error?: { code: string } } }> => {
  routeState.transaction = tx;
  routeState.actorUserId = staffId;
  const response = await handler(
    new Request(`http://localhost/api/platform-ops/competitions/${competitionId}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json", [SESSION_USER_HEADER]: staffId },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return { status: response.status, body: await response.json() };
};

const reportRowOf = async (tx: Database, reportId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitionReports)
    .where(eq(schema.competitionReports.id, reportId));
  if (!row) throw new Error("No report row");
  return row;
};

const auditRowsOf = async (tx: Database, institutionId: string, eventType: string) =>
  tx
    .select({
      reason: schema.platformOpsAuditLogs.reason,
      metadata: schema.platformOpsAuditLogs.metadata,
      targetInstitutionId: schema.platformOpsAuditLogs.targetInstitutionId,
    })
    .from(schema.platformOpsAuditLogs)
    .where(
      and(
        eq(schema.platformOpsAuditLogs.targetInstitutionId, institutionId),
        eq(schema.platformOpsAuditLogs.eventType, eventType),
      ),
    );

// The audit rows of one event whose metadata names the competition.
const auditRowsForCompetition = async (
  tx: Database,
  institutionId: string,
  eventType: string,
  competitionId: string,
) => {
  const rows = await auditRowsOf(tx, institutionId, eventType);
  return rows.filter(
    (row) => (row.metadata as { competitionId?: string } | null)?.competitionId === competitionId,
  );
};

const freezeNoticeCalls = (): CompetitionFreezeNoticePayload[] =>
  vi.mocked(enqueueCompetitionFreezeNotice).mock.calls.map((call) => call[0]);

const listedIdsOf = (data: Array<{ id: string }>, among: string[]): string[] =>
  data.map((item) => item.id).filter((id) => among.includes(id));

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("competition freeze (real database)", () => {
  it("staff freeze a reported competition", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const second = await buildPublishedCompetition(tx, "Lomba Lain");
      const staffId = await seedStaff(tx);
      const registrantId = await signUpCandidate(tx);
      const dates = await storedDatesOf(tx, competitionId);
      const registration = await createIndividualRegistration(
        registrantId,
        competitionId,
        tx,
        new Date(dates.closeAt.getTime() - DAY_MS),
      );
      const firstReportId = await fileReport(tx, competitionId);
      const secondReportId = await fileReport(tx, competitionId);
      const frozenAt = new Date(Date.now() + HOUR_MS);

      vi.mocked(enqueueCompetitionSearchSync).mockClear();
      vi.mocked(enqueueCompetitionFreezeNotice).mockClear();
      const result = await freeze(tx, staffId, competitionId, [firstReportId], frozenAt);
      const lateReportId = await fileReport(tx, competitionId);
      const queue = await listReportQueue(staffId, tx, frozenAt);

      expect(result).toEqual({
        competitionId,
        frozenAt,
        actionedReportIds: [firstReportId],
      });

      const frozenRow = await competitionRowOf(tx, competitionId);
      expect(frozenRow).toMatchObject({
        frozenAt,
        frozenReason: FREEZE_NOTE,
        frozenByUserId: staffId,
        updatedAt: frozenAt,
        status: "published",
        dateCheckRequiredAt: null,
      });
      expect((await competitionRowOf(tx, second.competitionId)).frozenAt).toBeNull();

      expect(await reportRowOf(tx, firstReportId)).toMatchObject({
        status: "actioned",
        guidelineItem: GUIDELINE_ITEM,
        handlingNote: FREEZE_NOTE,
        handledByUserId: staffId,
        handledAt: frozenAt,
      });
      expect(await reportRowOf(tx, secondReportId)).toMatchObject({
        status: "open",
        handledAt: null,
      });

      const [registrationRow] = await tx
        .select({ status: schema.competitionRegistrations.status })
        .from(schema.competitionRegistrations)
        .where(eq(schema.competitionRegistrations.id, registration.id));
      expect(registrationRow?.status).toBe("confirmed");

      const auditRows = await auditRowsOf(tx, owner.institutionId, FROZEN_EVENT);
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]).toEqual({
        reason: FREEZE_NOTE,
        targetInstitutionId: owner.institutionId,
        metadata: { competitionId, guidelineItem: GUIDELINE_ITEM, reportIds: [firstReportId] },
      });

      expect(enqueueCompetitionSearchSync).toHaveBeenCalledTimes(1);
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "upsert",
      });
      expect(freezeNoticeCalls()).toHaveLength(2);
      expect(freezeNoticeCalls()).toEqual(
        expect.arrayContaining([
          {
            competitionId,
            kind: "frozen",
            audience: "organizer",
            guidelineItem: GUIDELINE_ITEM,
            note: FREEZE_NOTE,
            epoch: frozenAt.getTime(),
          },
          { competitionId, kind: "frozen", audience: "participants", epoch: frozenAt.getTime() },
        ]),
      );

      expect(await reportRowOf(tx, lateReportId)).toMatchObject({ status: "open" });
      const group = queue.groups.find((entry) => entry.competitionId === competitionId);
      expect(group?.competitionState).toBe("frozen");
    });
  }, 120_000);

  it("a failed enqueue leaves the freeze committed", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const staffId = await seedStaff(tx);
      const reportId = await fileReport(tx, competitionId);

      vi.mocked(enqueueCompetitionSearchSync).mockRejectedValueOnce(new Error("redis down"));
      vi.mocked(enqueueCompetitionFreezeNotice)
        .mockRejectedValueOnce(new Error("redis down"))
        .mockRejectedValueOnce(new Error("redis down"));

      await expect(freeze(tx, staffId, competitionId, [reportId])).resolves.toMatchObject({
        competitionId,
      });
      expect((await competitionRowOf(tx, competitionId)).frozenAt).not.toBeNull();
    });
  }, 60_000);

  it("a freeze needs an open report of the competition, a known guideline and a note", async () => {
    const attempts: Array<{
      name: string;
      run: (
        tx: Database,
        staffId: string,
        competitionId: string,
        reportId: string,
        owner: Owner,
      ) => Promise<unknown>;
      expectRefusal: (error: unknown) => void;
      reportStatusAfter: "open" | "closed";
      otherReportStays?: boolean;
    }> = [
      {
        name: "a closed report",
        run: async (tx, staffId, competitionId, reportId) => {
          await closeCompetitionReports(
            staffId,
            competitionId,
            { reportIds: [reportId], note: "Tidak ada pelanggaran." },
            tx,
          );
          return refusalOf(freeze(tx, staffId, competitionId, [reportId]));
        },
        expectRefusal: (error) => expectReportRefusal(error, "report_nothing_open", 409),
        reportStatusAfter: "closed",
      },
      {
        name: "a report of another competition",
        run: async (tx, staffId, competitionId) => {
          const other = await buildPublishedCompetition(tx, "Lomba Lain");
          const otherReportId = await fileReport(tx, other.competitionId);
          const refusal = await refusalOf(freeze(tx, staffId, competitionId, [otherReportId]));
          expect(await reportRowOf(tx, otherReportId)).toMatchObject({
            status: "open",
            guidelineItem: null,
          });
          return refusal;
        },
        expectRefusal: (error) => expectReportRefusal(error, "report_nothing_open", 409),
        reportStatusAfter: "open",
      },
      {
        name: "an unknown guideline",
        run: (tx, staffId, competitionId, reportId) =>
          refusalOf(
            freezeCompetition(
              staffId,
              competitionId,
              { reportIds: [reportId], guidelineItem: "lain", note: FREEZE_NOTE },
              tx,
            ),
          ),
        expectRefusal: (error) => expectFreezeRefusal(error, "report_guideline_unknown", 400),
        reportStatusAfter: "open",
      },
      {
        name: "no guideline",
        run: (tx, staffId, competitionId, reportId) =>
          refusalOf(
            freezeCompetition(
              staffId,
              competitionId,
              { reportIds: [reportId], guidelineItem: undefined, note: FREEZE_NOTE },
              tx,
            ),
          ),
        expectRefusal: (error) => expectFreezeRefusal(error, "report_guideline_required", 400),
        reportStatusAfter: "open",
      },
      {
        name: "an empty note",
        run: (tx, staffId, competitionId, reportId) =>
          refusalOf(
            freezeCompetition(
              staffId,
              competitionId,
              { reportIds: [reportId], guidelineItem: GUIDELINE_ITEM, note: "" },
              tx,
            ),
          ),
        expectRefusal: (error) => expectReportRefusal(error, "report_decision_note_required", 400),
        reportStatusAfter: "open",
      },
    ];

    for (const attempt of attempts) {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
        const staffId = await seedStaff(tx);
        const reportId = await fileReport(tx, competitionId);

        const error = await attempt.run(tx, staffId, competitionId, reportId, owner);

        attempt.expectRefusal(error);
        const row = await competitionRowOf(tx, competitionId);
        expect(row.frozenAt, attempt.name).toBeNull();
        expect(row.frozenReason, attempt.name).toBeNull();
        expect(
          await auditRowsForCompetition(tx, owner.institutionId, FROZEN_EVENT, competitionId),
          attempt.name,
        ).toHaveLength(0);
        const report = await reportRowOf(tx, reportId);
        expect(report.status, attempt.name).toBe(attempt.reportStatusAfter);
        expect(report.guidelineItem, attempt.name).toBeNull();
      });
    }
  }, 240_000);

  it("a competition is frozen once, and only while published, not cancelled and not deleted", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const staffId = await seedStaff(tx);
      const firstReportId = await fileReport(tx, competitionId);
      const secondReportId = await fileReport(tx, competitionId);

      await freeze(tx, staffId, competitionId, [firstReportId]);
      const error = await refusalOf(
        freezeCompetition(
          staffId,
          competitionId,
          { reportIds: [secondReportId], guidelineItem: GUIDELINE_ITEM, note: "Catatan kedua." },
          tx,
        ),
      );

      expectFreezeRefusal(error, "competition_already_frozen", 409);
      expect((await competitionRowOf(tx, competitionId)).frozenReason).toBe(FREEZE_NOTE);
      expect((await reportRowOf(tx, secondReportId)).status).toBe("open");
      expect(
        await auditRowsForCompetition(tx, owner.institutionId, FROZEN_EVENT, competitionId),
      ).toHaveLength(1);
    });

    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const staffId = await seedStaff(tx);
      const reportId = await fileReport(tx, competitionId);
      await unpublishCompetition(owner.ownerId, competitionId, tx);

      const error = await refusalOf(freeze(tx, staffId, competitionId, [reportId]));

      expectFreezeRefusal(error, "competition_not_freezable", 409);
      expect((await competitionRowOf(tx, competitionId)).frozenAt).toBeNull();
      expect((await reportRowOf(tx, reportId)).status).toBe("open");
      expect(
        await auditRowsForCompetition(tx, owner.institutionId, FROZEN_EVENT, competitionId),
      ).toHaveLength(0);
    });

    await inRollback(async (tx) => {
      // The draft input names minimumParticipantEntries: 5, so the owner can cancel for too few
      // participants one hour after the registration close.
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai", {
        minimumParticipantEntries: 5,
      });
      const staffId = await seedStaff(tx);
      const reportId = await fileReport(tx, competitionId);
      const dates = await storedDatesOf(tx, competitionId);
      await cancelCompetitionForInsufficientParticipation(
        owner.ownerId,
        competitionId,
        tx,
        new Date(dates.closeAt.getTime() + HOUR_MS),
      );

      const error = await refusalOf(freeze(tx, staffId, competitionId, [reportId]));

      expectFreezeRefusal(error, "competition_not_freezable", 409);
      expect((await competitionRowOf(tx, competitionId)).frozenAt).toBeNull();
      expect((await reportRowOf(tx, reportId)).status).toBe("open");
      expect(
        await auditRowsForCompetition(tx, owner.institutionId, FROZEN_EVENT, competitionId),
      ).toHaveLength(0);
    });

    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const staffId = await seedStaff(tx);
      const reportId = await fileReport(tx, competitionId);
      // Planted directly: no production path deletes a published competition.
      await tx
        .update(schema.competitions)
        .set({ deletedAt: new Date() })
        .where(eq(schema.competitions.id, competitionId));

      const error = await refusalOf(freeze(tx, staffId, competitionId, [reportId]));

      expectFreezeRefusal(error, "competition_not_freezable", 409);
      expect((await competitionRowOf(tx, competitionId)).frozenAt).toBeNull();
      expect((await reportRowOf(tx, reportId)).status).toBe("open");
      expect(
        await auditRowsForCompetition(tx, owner.institutionId, FROZEN_EVENT, competitionId),
      ).toHaveLength(0);
    });
  }, 240_000);

  it("a freeze or a lift of a competition id that does not exist is refused", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const missingId = randomUUID();

      const freezeError = await refusalOf(freeze(tx, staffId, missingId, ["r1"]));
      const liftError = await refusalOf(lift(tx, staffId, missingId));

      expectFreezeRefusal(freezeError, "competition_not_found", 404);
      expectFreezeRefusal(liftError, "competition_not_found", 404);
    });
  }, 60_000);

  it("a frozen or waiting competition leaves the list, the search hydration, featured and the sitemap but keeps its page", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const token = `frz${freshPart()}`;
      const owner = await buildUntickedOwner(tx);
      const liveId = (await buildPublishedCompetition(tx, `Lomba ${token} Hidup`, {}, owner))
        .competitionId;
      const frozenId = (await buildPublishedCompetition(tx, `Lomba ${token} Beku`, {}, owner))
        .competitionId;
      const waitingId = (await buildPublishedCompetition(tx, `Lomba ${token} Tunggu`, {}, owner))
        .competitionId;
      const all = [liveId, frozenId, waitingId];
      for (const id of all) {
        // featuredOrder 1 keeps these rows ahead of any featured row already in the database.
        await setFeaturedPlacement(staffId, id, { isFeatured: true, featuredOrder: 1 }, tx);
      }
      const frozenReportId = await fileReport(tx, frozenId);
      const waitingReportId = await fileReport(tx, waitingId);
      const slugs = {
        live: await slugOf(tx, liveId),
        frozen: await slugOf(tx, frozenId),
        waiting: await slugOf(tx, waitingId),
      };

      const readEverySurface = async () => {
        searchState.available = false;
        const byWorkspace = await listPublicCompetitions({ institutionSlug: owner.slug }, tx);
        const byToken = await listPublicCompetitions({ q: token }, tx);
        searchState.available = true;
        searchState.hits = [frozenId, waitingId, liveId].map((id) => ({ id }));
        const hydrated = await listPublicCompetitions({ q: token }, tx);
        searchState.available = false;
        const featured = await listFeaturedCompetitions(1000, tx);
        const sitemap = await listSitemapCompetitions(tx);
        return {
          byWorkspace: listedIdsOf(byWorkspace.data, all),
          byToken: listedIdsOf(byToken.data, all),
          hydrated,
          hydratedIds: hydrated.data.map((item) => item.id),
          featured: listedIdsOf(featured, all),
          sitemap: sitemap
            .filter((entry) => entry.institutionSlug === owner.slug)
            .map((entry) => entry.slug)
            .sort(),
        };
      };

      const before = await readEverySurface();
      const frozenDetailBefore = await getPublicCompetitionDetail(owner.slug, slugs.frozen, tx);

      expect([...before.byWorkspace].sort()).toEqual([...all].sort());
      expect([...before.byToken].sort()).toEqual([...all].sort());
      expect(before.hydratedIds).toEqual([frozenId, waitingId, liveId]);
      expect([...before.featured].sort()).toEqual([...all].sort());
      expect(before.sitemap).toEqual(Object.values(slugs).sort());
      expect(frozenDetailBefore).toMatchObject({
        underReview: false,
        registrationPaused: false,
        ctaState: "not_yet_open",
      });

      await freeze(tx, staffId, frozenId, [frozenReportId]);
      const waitingDates = await storedDatesOf(tx, waitingId);
      await freeze(
        tx,
        staffId,
        waitingId,
        [waitingReportId],
        new Date(waitingDates.closeAt.getTime() - DAY_MS),
      );
      await lift(tx, staffId, waitingId, new Date(waitingDates.closeAt.getTime() + DAY_MS));
      const after = await readEverySurface();

      expect(after.byWorkspace).toEqual([liveId]);
      expect(after.byToken).toEqual([liveId]);
      expect(after.hydrated.meta.searchEngine).toBe("meilisearch");
      expect(after.hydratedIds).toEqual([liveId]);
      expect(after.featured).toEqual([liveId]);
      expect(after.sitemap).toEqual([slugs.live]);

      const frozenDetail = await getPublicCompetitionDetail(owner.slug, slugs.frozen, tx);
      expect(frozenDetail).toMatchObject({
        underReview: true,
        registrationPaused: false,
        ctaState: "closed",
      });
      expect(JSON.stringify(frozenDetail)).not.toContain(FREEZE_NOTE);
      expect(await getPublicCompetitionDetail(owner.slug, slugs.waiting, tx)).toMatchObject({
        underReview: false,
        registrationPaused: true,
        ctaState: "closed",
      });
      expect(await getPublicCompetitionDetail(owner.slug, slugs.live, tx)).toMatchObject({
        underReview: false,
        registrationPaused: false,
        ctaState: "not_yet_open",
      });
    });
  }, 240_000);

  it("the search sync drops a frozen or waiting competition and indexes it again after a lift", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const owner = await buildUntickedOwner(tx);
      const frozenId = (await buildPublishedCompetition(tx, "Lomba Beku", {}, owner)).competitionId;
      const waitingId = (await buildPublishedCompetition(tx, "Lomba Tunggu", {}, owner))
        .competitionId;
      const frozenReportId = await fileReport(tx, frozenId);
      const waitingReportId = await fileReport(tx, waitingId);
      searchState.available = true;

      const syncJobFor = (competitionId: string) =>
        ({ data: { competitionId, action: "upsert" } }) as unknown as CompetitionSearchSyncJob;
      const syncFor = (competitionId: string) =>
        processCompetitionSearchSyncJob(syncJobFor(competitionId));

      await syncFor(frozenId);
      expect(searchState.addDocuments).toHaveBeenCalledTimes(1);
      expect(searchState.addDocuments).toHaveBeenCalledWith(
        [expect.objectContaining({ id: frozenId })],
        { primaryKey: "id" },
      );
      expect(searchState.deleteDocument).not.toHaveBeenCalled();

      vi.clearAllMocks();
      await freeze(tx, staffId, frozenId, [frozenReportId]);
      await syncFor(frozenId);
      expect(searchState.deleteDocument).toHaveBeenCalledWith(frozenId);
      expect(searchState.addDocuments).not.toHaveBeenCalled();

      vi.clearAllMocks();
      await lift(tx, staffId, frozenId);
      await syncFor(frozenId);
      expect(searchState.addDocuments).toHaveBeenCalledWith(
        [expect.objectContaining({ id: frozenId })],
        { primaryKey: "id" },
      );

      vi.clearAllMocks();
      const waitingDates = await storedDatesOf(tx, waitingId);
      await freeze(
        tx,
        staffId,
        waitingId,
        [waitingReportId],
        new Date(waitingDates.closeAt.getTime() - DAY_MS),
      );
      await lift(tx, staffId, waitingId, new Date(waitingDates.closeAt.getTime() + DAY_MS));
      await syncFor(waitingId);
      expect(searchState.deleteDocument).toHaveBeenCalledWith(waitingId);
      expect(searchState.addDocuments).not.toHaveBeenCalled();
    });
  }, 120_000);

  it("lifting with no passed date returns the competition at once", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const sibling = await buildPublishedCompetition(tx, "Lomba Dua", {}, owner);
      const staffId = await seedStaff(tx);
      const reportId = await fileReport(tx, competitionId);
      const siblingReportId = await fileReport(tx, sibling.competitionId);
      const frozenAt = new Date(Date.now() + HOUR_MS);
      const liftedAt = new Date(frozenAt.getTime() + HOUR_MS);
      await freeze(tx, staffId, competitionId, [reportId], frozenAt);
      await freeze(tx, staffId, sibling.competitionId, [siblingReportId], frozenAt);

      vi.mocked(enqueueCompetitionSearchSync).mockClear();
      vi.mocked(enqueueCompetitionFreezeNotice).mockClear();
      const result = await lift(tx, staffId, competitionId, liftedAt);

      expect(result).toEqual({ competitionId, dateCheckRequired: false });
      expect(await competitionRowOf(tx, competitionId)).toMatchObject({
        frozenAt: null,
        frozenReason: null,
        frozenByUserId: null,
        dateCheckRequiredAt: null,
        updatedAt: liftedAt,
      });
      expect((await competitionRowOf(tx, sibling.competitionId)).frozenAt).toEqual(frozenAt);

      const auditRows = await auditRowsForCompetition(
        tx,
        owner.institutionId,
        LIFTED_EVENT,
        competitionId,
      );
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]).toEqual({
        reason: LIFT_NOTE,
        targetInstitutionId: owner.institutionId,
        metadata: {
          competitionId,
          frozenAt: frozenAt.toISOString(),
          liftedAt: liftedAt.toISOString(),
          dateCheckRequired: false,
          paymentsExtended: 0,
          paymentIdsExtended: [],
        },
      });

      const listed = await listPublicCompetitions({ institutionSlug: owner.slug }, tx);
      expect(listedIdsOf(listed.data, [competitionId])).toEqual([competitionId]);
      expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId,
        action: "upsert",
      });
      expect(freezeNoticeCalls()).toHaveLength(2);
      expect(freezeNoticeCalls()).toEqual(
        expect.arrayContaining([
          {
            competitionId,
            kind: "lifted",
            audience: "organizer",
            note: LIFT_NOTE,
            dateCheckRequired: false,
            epoch: liftedAt.getTime(),
          },
          {
            competitionId,
            kind: "lifted",
            audience: "participants",
            dateCheckRequired: false,
            epoch: liftedAt.getTime(),
          },
        ]),
      );
    });
  }, 120_000);

  it("lifting after the close passed leaves the competition off the list until its dates are moved", async () => {
    type LiftCase = {
      name: string;
      freezeAt: (dates: Awaited<ReturnType<typeof storedDatesOf>>) => Date;
      liftAt: (dates: Awaited<ReturnType<typeof storedDatesOf>>) => Date;
      dateCheckRequired: boolean;
    };
    const cases: LiftCase[] = [
      {
        name: "the close fell inside the freeze",
        freezeAt: (dates) => new Date(dates.closeAt.getTime() - DAY_MS),
        liftAt: (dates) => new Date(dates.closeAt.getTime() + DAY_MS),
        dateCheckRequired: true,
      },
      {
        name: "the close passed before the freeze",
        freezeAt: (dates) => new Date(dates.closeAt.getTime() + DAY_MS),
        liftAt: (dates) => new Date(dates.closeAt.getTime() + 2 * DAY_MS),
        dateCheckRequired: false,
      },
      {
        name: "the close and the event start passed during the freeze",
        freezeAt: (dates) => new Date(dates.closeAt.getTime() - DAY_MS),
        liftAt: (dates) => new Date(dates.eventStartAt.getTime() + DAY_MS),
        dateCheckRequired: false,
      },
    ];

    for (const liftCase of cases) {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
        const staffId = await seedStaff(tx);
        const reportId = await fileReport(tx, competitionId);
        const dates = await storedDatesOf(tx, competitionId);
        const liftAt = liftCase.liftAt(dates);
        await freeze(tx, staffId, competitionId, [reportId], liftCase.freezeAt(dates));

        const result = await lift(tx, staffId, competitionId, liftAt);

        expect(result.dateCheckRequired, liftCase.name).toBe(liftCase.dateCheckRequired);
        const row = await competitionRowOf(tx, competitionId);
        expect(row.frozenAt, liftCase.name).toBeNull();
        expect(row.dateCheckRequiredAt, liftCase.name).toEqual(
          liftCase.dateCheckRequired ? liftAt : null,
        );
        const [auditRow] = await auditRowsForCompetition(
          tx,
          owner.institutionId,
          LIFTED_EVENT,
          competitionId,
        );
        expect(auditRow?.metadata, liftCase.name).toMatchObject({
          dateCheckRequired: liftCase.dateCheckRequired,
        });
        const listed = await listPublicCompetitions({ institutionSlug: owner.slug }, tx);
        expect(listedIdsOf(listed.data, [competitionId]), liftCase.name).toEqual(
          liftCase.dateCheckRequired ? [] : [competitionId],
        );
        if (liftCase.dateCheckRequired) {
          const detail = await getPublicCompetitionDetail(
            owner.slug,
            await slugOf(tx, competitionId),
            tx,
          );
          expect(detail?.registrationPaused).toBe(true);
        }
      });
    }

    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const staffId = await seedStaff(tx);
      const firstReportId = await fileReport(tx, competitionId);
      const dates = await storedDatesOf(tx, competitionId);
      const firstLiftAt = new Date(dates.closeAt.getTime() + DAY_MS);
      await freeze(
        tx,
        staffId,
        competitionId,
        [firstReportId],
        new Date(dates.closeAt.getTime() - DAY_MS),
      );
      await lift(tx, staffId, competitionId, firstLiftAt);
      // The owner moves the registration close after publish, which is the edit the waiting state
      // asks for.
      const [firstCabang] = await loadHostedCategories(tx, competitionId);
      await setHostedCategoriesForEditor(
        owner.ownerId,
        competitionId,
        {
          categories: [
            {
              ...firstCabang!,
              registrationEnd: dateAndTimeOf(new Date(dates.closeAt.getTime() + 3 * DAY_MS), true),
            },
          ],
        },
        tx,
      );
      const secondReportId = await fileReport(tx, competitionId);
      await freeze(
        tx,
        staffId,
        competitionId,
        [secondReportId],
        new Date(dates.closeAt.getTime() + 36 * HOUR_MS),
      );

      const result = await lift(
        tx,
        staffId,
        competitionId,
        new Date(dates.closeAt.getTime() + 2 * DAY_MS),
      );

      expect(result.dateCheckRequired).toBe(false);
      const row = await competitionRowOf(tx, competitionId);
      expect(row.frozenAt).toBeNull();
      expect(row.dateCheckRequiredAt).toEqual(firstLiftAt);
    });
  }, 360_000);

  it("lifting needs the date check when an earlier cabang close fell inside the freeze, though the later close is still ahead", async () => {
    await inRollback(async (tx) => {
      const owner = await buildUntickedOwner(tx);
      const competitionId = await createPublishableDraft(tx, owner, "Lomba Dua Cabang");
      const dates = await storedDatesOf(tx, competitionId);
      const [firstCabang] = await loadHostedCategories(tx, competitionId);
      const laterClose = new Date(dates.closeAt.getTime() + 3 * DAY_MS);
      await setHostedCategoriesForEditor(
        owner.ownerId,
        competitionId,
        {
          categories: [
            firstCabang!,
            {
              ...firstCabang!,
              id: null,
              title: "Cabang Dua",
              registrationEnd: dateAndTimeOf(laterClose, true),
            },
          ],
        },
        tx,
      );
      await pressPublish(tx, owner, competitionId);
      expect(await storedStatusOf(tx, competitionId)).toBe("published");
      const staffId = await seedStaff(tx);
      const reportId = await fileReport(tx, competitionId);
      const liftAt = new Date(dates.closeAt.getTime() + DAY_MS);
      await freeze(
        tx,
        staffId,
        competitionId,
        [reportId],
        new Date(dates.closeAt.getTime() - DAY_MS),
      );

      const result = await lift(tx, staffId, competitionId, liftAt);

      const row = await competitionRowOf(tx, competitionId);
      expect(row.registrationEndAt!.getTime()).toBeGreaterThan(liftAt.getTime());
      expect(result).toEqual({ competitionId, dateCheckRequired: true });
      expect(row.dateCheckRequiredAt).toEqual(liftAt);
    });
  }, 240_000);

  it("a lift needs a frozen competition, a workspace that is not suspended, and a note", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const staffId = await seedStaff(tx);

      const error = await refusalOf(lift(tx, staffId, competitionId));

      expectFreezeRefusal(error, "competition_not_frozen", 409);
      expect(
        await auditRowsForCompetition(tx, owner.institutionId, LIFTED_EVENT, competitionId),
      ).toHaveLength(0);
    });

    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const staffId = await seedStaff(tx);
      await suspendInstitution(staffId, owner.institutionId, "Uji penangguhan", tx);
      // Planted: the suspension freezes the competition, and this case is a lift of a competition of
      // a suspended workspace that holds no freeze.
      await tx
        .update(schema.competitions)
        .set({ frozenAt: null, frozenReason: null, frozenByUserId: null })
        .where(eq(schema.competitions.id, competitionId));

      const error = await refusalOf(lift(tx, staffId, competitionId));

      expectFreezeRefusal(error, "competition_not_frozen", 409);
      expect(
        await auditRowsForCompetition(tx, owner.institutionId, LIFTED_EVENT, competitionId),
      ).toHaveLength(0);
    });

    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const staffId = await seedStaff(tx);
      const reportId = await fileReport(tx, competitionId);
      const frozenAt = new Date(Date.now() + HOUR_MS);
      await freeze(tx, staffId, competitionId, [reportId], frozenAt);
      await suspendInstitution(staffId, owner.institutionId, "Uji penangguhan", tx);

      vi.mocked(enqueueCompetitionFreezeNotice).mockClear();
      const error = await refusalOf(lift(tx, staffId, competitionId));

      expectFreezeRefusal(error, "freeze_lift_workspace_suspended", 409);
      expect((await competitionRowOf(tx, competitionId)).frozenAt).toEqual(frozenAt);
      expect(
        await auditRowsForCompetition(tx, owner.institutionId, LIFTED_EVENT, competitionId),
      ).toHaveLength(0);
      expect(enqueueCompetitionFreezeNotice).not.toHaveBeenCalled();
    });

    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const staffId = await seedStaff(tx);
      const reportId = await fileReport(tx, competitionId);
      const frozenAt = new Date(Date.now() + HOUR_MS);
      await freeze(tx, staffId, competitionId, [reportId], frozenAt);

      const error = await refusalOf(
        liftCompetitionFreeze(staffId, competitionId, { note: "" }, tx),
      );

      expectReportRefusal(error, "report_decision_note_required", 400);
      expect((await competitionRowOf(tx, competitionId)).frozenAt).toEqual(frozenAt);
      expect(
        await auditRowsForCompetition(tx, owner.institutionId, LIFTED_EVENT, competitionId),
      ).toHaveLength(0);
    });
  }, 240_000);

  it("staff tied to the workspace can neither freeze nor lift", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const tiedStaffId = await seedTiedStaff(tx, owner.institutionId);
      const staffId = await seedStaff(tx);
      const reportId = await fileReport(tx, competitionId);
      const frozenAt = new Date(Date.now() + HOUR_MS);
      const freezeBody = {
        reportIds: [reportId],
        guidelineItem: GUIDELINE_ITEM,
        note: FREEZE_NOTE,
      };

      const tiedFreezeError = await refusalOf(freeze(tx, tiedStaffId, competitionId, [reportId]));
      const tiedFreezeAnswer = await callRoute(
        freezeRoute,
        tx,
        tiedStaffId,
        competitionId,
        "freeze",
        freezeBody,
      );

      expect(tiedFreezeError).toBeInstanceOf(OperatorActorError);
      expect(tiedFreezeError).toMatchObject({ code: "operator_actor_conflicted", status: 403 });
      expect(tiedFreezeAnswer.status).toBe(403);
      expect(tiedFreezeAnswer.body.error?.code).toBe("operator_actor_conflicted");
      expect((await competitionRowOf(tx, competitionId)).frozenAt).toBeNull();
      expect((await reportRowOf(tx, reportId)).status).toBe("open");
      expect(
        await auditRowsForCompetition(tx, owner.institutionId, FROZEN_EVENT, competitionId),
      ).toHaveLength(0);

      await freeze(tx, staffId, competitionId, [reportId], frozenAt);

      const tiedLiftError = await refusalOf(lift(tx, tiedStaffId, competitionId));
      const tiedLiftAnswer = await callRoute(
        unfreezeRoute,
        tx,
        tiedStaffId,
        competitionId,
        "unfreeze",
        { note: LIFT_NOTE },
      );

      expect(tiedLiftError).toBeInstanceOf(OperatorActorError);
      expect(tiedLiftError).toMatchObject({ code: "operator_actor_conflicted", status: 403 });
      expect(tiedLiftAnswer.status).toBe(403);
      expect(tiedLiftAnswer.body.error?.code).toBe("operator_actor_conflicted");
      expect((await competitionRowOf(tx, competitionId)).frozenAt).toEqual(frozenAt);
      expect(
        await auditRowsForCompetition(tx, owner.institutionId, LIFTED_EVENT, competitionId),
      ).toHaveLength(0);
    });
  }, 120_000);

  it("the freeze and lift notices reach the organizer and the participants, and nobody else", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const owner = await buildUntickedOwner(tx);
      const staffMemberId = await addMember(tx, owner, "institution_staff");
      const plainMemberId = await addMember(tx, owner, "institution_member");
      const removedStaffId = await addMember(tx, owner, "institution_staff");
      const [removedMembership] = await tx
        .select({ id: schema.institutionMemberships.id })
        .from(schema.institutionMemberships)
        .where(
          and(
            eq(schema.institutionMemberships.institutionId, owner.institutionId),
            eq(schema.institutionMemberships.userId, removedStaffId),
          ),
        );
      if (!removedMembership) throw new Error("No membership row");
      await removeMember(owner.ownerId, owner.slug, removedMembership.id, tx);
      const otherOwner = await buildUntickedOwner(tx);

      // Both competitions are team mode with teams of 2 to 4. The draft input names mode: "team",
      // minTeamSize: 2 and maxTeamSize: 4, and the cancellation policy is set through
      // updateCompetitionDraft with allowCancellation: true and cancellationCutoffDays: 3.
      const teamDraftInput = { mode: "team", minTeamSize: 2, maxTeamSize: 4 } as const;
      const competitionId = await createPublishableDraft(tx, owner, "Lomba Tim", teamDraftInput);
      await updateCompetitionDraft(
        owner.ownerId,
        competitionId,
        { allowCancellation: true, cancellationCutoffDays: 3 },
        tx,
      );
      await pressPublish(tx, owner, competitionId);
      expect(await storedStatusOf(tx, competitionId)).toBe("published");
      const otherCompetitionId = (
        await buildPublishedCompetition(tx, "Lomba Tim Dua", teamDraftInput, owner)
      ).competitionId;

      const dates = await storedDatesOf(tx, competitionId);
      const teamAt = new Date(dates.closeAt.getTime() - DAY_MS);
      const joinTeam = async (captainId: string, teamId: string, memberId: string) => {
        const invitation = await inviteTeamMember(
          captainId,
          teamId,
          { invitedIdentifier: await usernameOf(tx, memberId) },
          tx,
          teamAt,
        );
        await acceptTeamInvitationForUser(invitation.id, memberId, tx, teamAt);
      };
      const formTeam = async (competition: string, name: string, captainId: string) =>
        (await createTeam(captainId, competition, { name }, tx, teamAt)).id;

      const teamAMembers = {
        captain: await signUpCandidate(tx),
        member: await signUpCandidate(tx),
      };
      const teamA = await formTeam(competitionId, "Tim A", teamAMembers.captain);
      await joinTeam(teamAMembers.captain, teamA, teamAMembers.member);
      await submitTeamRegistration(teamAMembers.captain, competitionId, teamA, tx, teamAt);
      // Planted directly: only a race between submitTeamRegistration and an accept leaves an active
      // member of a submitted team with no registration row of their own.
      const andiId = await signUpCandidate(tx);
      await tx
        .insert(schema.teamMemberships)
        .values({ teamId: teamA, userId: andiId, role: "member", status: "active" });

      const formingCaptainId = await signUpCandidate(tx);
      const formingMemberId = await signUpCandidate(tx);
      const leavingMemberId = await signUpCandidate(tx);
      const teamF = await formTeam(competitionId, "Tim F", formingCaptainId);
      await joinTeam(formingCaptainId, teamF, formingMemberId);
      await joinTeam(formingCaptainId, teamF, leavingMemberId);
      const [leavingMembership] = await tx
        .select({ id: schema.teamMemberships.id })
        .from(schema.teamMemberships)
        .where(
          and(
            eq(schema.teamMemberships.teamId, teamF),
            eq(schema.teamMemberships.userId, leavingMemberId),
          ),
        );
      if (!leavingMembership) throw new Error("No team membership row");
      await removeTeamMember(formingCaptainId, teamF, leavingMembership.id, tx);

      const droppedCaptainId = await signUpCandidate(tx);
      const droppedMemberId = await signUpCandidate(tx);
      const teamD = await formTeam(competitionId, "Tim D", droppedCaptainId);
      await joinTeam(droppedCaptainId, teamD, droppedMemberId);
      await submitTeamRegistration(droppedCaptainId, competitionId, teamD, tx, teamAt);
      await cancelTeamRegistration(
        droppedCaptainId,
        competitionId,
        teamD,
        "Tim mengundurkan diri.",
        tx,
        teamAt,
      );
      await disbandTeam(droppedCaptainId, teamD, tx, teamAt);
      // Planted directly: disbandTeam removes every membership when it cancels a team, so no
      // production path leaves one active, and the team status arm of the recipient read has no
      // other detector.
      await tx
        .update(schema.teamMemberships)
        .set({ status: "active" })
        .where(
          and(
            eq(schema.teamMemberships.teamId, teamD),
            eq(schema.teamMemberships.userId, droppedMemberId),
          ),
        );

      const otherCaptainId = await signUpCandidate(tx);
      const otherMemberId = await signUpCandidate(tx);
      const otherTeam = await formTeam(otherCompetitionId, "Tim X", otherCaptainId);
      await joinTeam(otherCaptainId, otherTeam, otherMemberId);
      await submitTeamRegistration(otherCaptainId, otherCompetitionId, otherTeam, tx, teamAt);

      const reportId = await fileReport(tx, competitionId);
      const nobodyElse = [
        plainMemberId,
        removedStaffId,
        otherOwner.ownerId,
        leavingMemberId,
        droppedCaptainId,
        droppedMemberId,
        otherCaptainId,
        otherMemberId,
      ];

      const noticeRowsOf = async () =>
        tx
          .select()
          .from(schema.notifications)
          .where(eq(schema.notifications.type, NOTICE_TYPE))
          .orderBy(asc(schema.notifications.createdAt));

      const runNotice = async (payload: CompetitionFreezeNoticePayload) => {
        const before = new Set((await noticeRowsOf()).map((row) => row.id));
        emailSpy.mockClear();
        await processCompetitionFreezeNoticeJob({
          id: "job_freeze",
          data: payload,
        } as unknown as CompetitionFreezeNoticeJob);
        const added = (await noticeRowsOf()).filter((row) => !before.has(row.id));
        return { added, emails: emailSpy.mock.calls.map((call) => call[0]) };
      };

      const expectReached = async (
        payload: CompetitionFreezeNoticePayload,
        reached: string[],
      ): Promise<Map<string, { title: string; body: string }>> => {
        const { added, emails } = await runNotice(payload);
        expect(added.map((row) => row.userId).sort()).toEqual([...reached].sort());
        for (const stranger of nobodyElse) {
          expect(added.map((row) => row.userId)).not.toContain(stranger);
        }
        expect(emails).toHaveLength(reached.length);
        const rowByUser = new Map(added.map((row) => [row.userId, row]));
        for (const email of emails as Array<{
          toEmail: string;
          recipientId: string;
          title: string;
          body: string;
        }>) {
          const row = rowByUser.get(email.recipientId);
          expect(row).toBeDefined();
          expect(email.toEmail).toBe(await emailOf(tx, email.recipientId));
          expect(email.title).toBe(row!.title);
          expect(email.body).toBe(row!.body);
        }
        return new Map(added.map((row) => [row.userId, { title: row.title, body: row.body }]));
      };

      const organizerIds = [owner.ownerId, staffMemberId];
      const participantIds = [
        teamAMembers.captain,
        teamAMembers.member,
        andiId,
        formingCaptainId,
        formingMemberId,
      ];

      vi.mocked(enqueueCompetitionFreezeNotice).mockClear();
      const freezeResult = await freeze(tx, staffId, competitionId, [reportId]);
      const [frozenOrganizer, frozenParticipants] = ["organizer", "participants"].map(
        (audience) => {
          const payload = freezeNoticeCalls().find((call) => call.audience === audience);
          if (!payload) throw new Error(`No ${audience} freeze notice was enqueued`);
          return payload;
        },
      ) as [CompetitionFreezeNoticePayload, CompetitionFreezeNoticePayload];

      const decisionDate = formatWib(
        new Date(freezeResult.frozenAt.getTime() + 7 * DAY_MS),
        "longDate",
      );
      const frozenOrganizerRows = await expectReached(frozenOrganizer, organizerIds);
      expect(frozenOrganizerRows.get(owner.ownerId)).toEqual({
        title: "Lomba Anda sedang diperiksa",
        body: `"Lomba Tim" dibekukan untuk diperiksa. Pedoman: ${COMPETITION_GUIDELINE_WORDS.id.texts[GUIDELINE_ITEM]} Catatan staf: ${FREEZE_NOTE} Staf memutuskan paling lambat ${decisionDate}. Selama pemeriksaan Anda tetap dapat memverifikasi atau menolak bukti transfer.`,
      });
      const frozenParticipantRows = await expectReached(frozenParticipants, participantIds);
      expect(frozenParticipantRows.get(teamAMembers.captain)).toEqual({
        title: "Lomba sedang diperiksa",
        body: `"Lomba Tim" sedang diperiksa staf Lombakita. Disarankan untuk tidak transfer terlebih dahulu. Pendaftaran Anda tetap tersimpan.`,
      });

      vi.mocked(enqueueCompetitionFreezeNotice).mockClear();
      await lift(tx, staffId, competitionId);
      const liftPayloads = freezeNoticeCalls();
      const liftedOrganizer = liftPayloads.find((call) => call.audience === "organizer");
      const liftedParticipants = liftPayloads.find((call) => call.audience === "participants");
      if (!liftedOrganizer || !liftedParticipants) throw new Error("A lift notice is missing");

      const liftedOrganizerRows = await expectReached(liftedOrganizer, organizerIds);
      expect(liftedOrganizerRows.get(owner.ownerId)).toEqual({
        title: "Pemeriksaan selesai",
        body: `"Lomba Tim" tidak lagi dibekukan. Catatan staf: ${LIFT_NOTE}`,
      });
      const liftedParticipantRows = await expectReached(liftedParticipants, participantIds);
      expect(liftedParticipantRows.get(teamAMembers.captain)).toEqual({
        title: "Pemeriksaan selesai",
        body: `"Lomba Tim" selesai diperiksa. Pendaftaran Anda tetap tersimpan.`,
      });
    });
  }, 600_000);

  it("every service row carries the freeze fields", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const staffId = await seedStaff(tx);
      const reportId = await fileReport(tx, competitionId);
      const frozenAt = new Date(Date.now() + HOUR_MS);
      await freeze(tx, staffId, competitionId, [reportId], frozenAt);

      const { competition } = await assertCompetitionAccess(
        owner.ownerId,
        competitionId,
        "member",
        tx,
      );

      expect(competition.frozenAt).toEqual(frozenAt);
      expect(competition.dateCheckRequiredAt).toBeNull();
    });
  }, 60_000);

  it("a freeze with report ids that are not a list is refused before anything is written", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const staffId = await seedStaff(tx);
      const reportId = await fileReport(tx, competitionId);

      const refusals: unknown[] = [];
      for (const reportIds of [reportId, 5, [reportId, 5]]) {
        const input = { reportIds, guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE };
        refusals.push(await refusalOf(freezeCompetition(staffId, competitionId, input, tx)));
      }
      const routeAnswer = await callRoute(freezeRoute, tx, staffId, competitionId, "freeze", {
        reportIds: reportId,
        guidelineItem: GUIDELINE_ITEM,
        note: FREEZE_NOTE,
      });

      expect((await competitionRowOf(tx, competitionId)).frozenAt).toBeNull();
      expect((await reportRowOf(tx, reportId)).status).toBe("open");
      const auditRows = await auditRowsForCompetition(
        tx,
        owner.institutionId,
        FROZEN_EVENT,
        competitionId,
      );
      expect(auditRows).toHaveLength(0);

      for (const refusal of refusals) {
        expectFreezeRefusal(refusal, "report_ids_invalid", 400);
      }
      expect(routeAnswer.status).toBe(400);
      expect(routeAnswer.body.error?.code).toBe("report_ids_invalid");

      await freeze(tx, staffId, competitionId, [reportId]);
      expect((await competitionRowOf(tx, competitionId)).frozenAt).not.toBeNull();
    });
  }, 60_000);
});
