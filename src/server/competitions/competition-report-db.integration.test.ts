// @vitest-environment node

// Competition reports, the staff queue and the staff close, against real rows. Accounts come through
// the real sign-up and host step services, the Email organisasi through its real code services,
// workspaces, invitations and drafts through their services, publishing through the real publish
// route, reports through the real report route handler with the Rule 16 header, and the staff close
// through its service and its route handler. A row is planted directly only where no production path
// reaches it, and each such place says so. Every test runs in a transaction that is rolled back.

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

// This process has no queue, so every enqueue is a no-op. Nothing under test reads one.
vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const noOpEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...noOpEnqueues };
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
  acceptInstitutionInvitationForUser,
  createInstitutionInvitation,
} from "@/server/institution-invitations/invitation-service";
import {
  confirmOrganizationEmailCode,
  issueOrganizationEmailCode,
} from "@/server/host-trust/organization-email-service";
import {
  createCompetitionDraft,
  softDeleteCompetitionDraft,
  unpublishCompetition,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { cancelCompetitionForInsufficientParticipation } from "@/server/competitions/competition-participation-service";
import { suspendInstitution } from "@/server/moderation/moderation-service";
import { tickByOrganizationDomain } from "@/server/institution-verification/tick-service";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { CompetitionReportError } from "./competition-report-core";
import {
  closeCompetitionReports,
  hasViewerReportedCompetition,
  listReportQueue,
  listReportQueueSection,
  type ReportQueue,
} from "./competition-report-service";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { POST as reportRoute } from "@/app/api/v1/competitions/[competitionId]/reports/route";
import { GET as reportQueueRoute } from "@/app/api/platform-ops/reports/route";
import { POST as closeReportsRoute } from "@/app/api/platform-ops/competitions/[competitionId]/reports/close/route";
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
const CLOSE_NOTE = "Tidak ada pelanggaran.";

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
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

beforeEach(() => {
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
      email: `ops_report_${suffix}@example.test`,
      username: `ops_report_${suffix}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No staff row");
  return row.id;
};

// Planted directly: no production path gives a platform_ops account a membership. The staff member is
// tied to the workspace, which is the relationship the operator conflict rule reads.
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

// A Path A tick: the workspace ticked through tickByOrganizationDomain.
const buildPathATick = async (tx: Database): Promise<Owner> => {
  const owner = await buildUntickedOwner(tx);
  await tickByOrganizationDomain(owner.ownerId, owner.slug, tx);
  return owner;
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
  extraDraftInput: { minimumParticipantEntries?: number } = {},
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

const slugOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select({ slug: schema.competitions.slug })
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row.slug;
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
  extraDraftInput: { minimumParticipantEntries?: number } = {},
  owner?: Owner,
): Promise<{ owner: Owner; competitionId: string }> => {
  const competitionOwner = owner ?? (await buildUntickedOwner(tx));
  const competitionId = await createPublishableDraft(tx, competitionOwner, title, extraDraftInput);
  await pressPublish(tx, competitionOwner, competitionId);
  expect(await storedStatusOf(tx, competitionId)).toBe("published");
  return { owner: competitionOwner, competitionId };
};

// A competition its owner cancelled for too few participants, through the owner's own decision with
// `now` one hour after the registration close. The draft input names
// minimumParticipantEntries: 5.
const buildCancelledCompetition = async (
  tx: Database,
  title: string,
): Promise<{ owner: Owner; competitionId: string }> => {
  const built = await buildPublishedCompetition(tx, title, { minimumParticipantEntries: 5 });
  const [row] = await tx
    .select({ registrationEndAt: schema.competitions.registrationEndAt })
    .from(schema.competitions)
    .where(eq(schema.competitions.id, built.competitionId));
  if (!row?.registrationEndAt) throw new Error("No registration close");

  const decisionAt = new Date(row.registrationEndAt.getTime() + HOUR_MS);
  await cancelCompetitionForInsufficientParticipation(
    built.owner.ownerId,
    built.competitionId,
    tx,
    decisionAt,
  );
  return built;
};

// ── Route calls and reads ────────────────────────────────────────────────────────────────────

type ReportAnswer = {
  status: number;
  body: { report?: { id: string }; error?: { code: string } };
};

const reportThroughRoute = async (
  tx: Database,
  reporterId: string,
  competitionId: string,
  body: Record<string, unknown>,
  headerUserId: string = reporterId,
): Promise<ReportAnswer> => {
  routeState.transaction = tx;
  routeState.actorUserId = reporterId;
  const response = await reportRoute(
    new Request(`http://localhost/api/v1/competitions/${competitionId}/reports`, {
      method: "POST",
      headers: { "content-type": "application/json", [SESSION_USER_HEADER]: headerUserId },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return { status: response.status, body: await response.json() };
};

const reportIdOf = (answer: ReportAnswer): string => {
  expect(answer.status).toBe(201);
  return answer.body.report!.id;
};

const readQueueThroughRoute = async (
  tx: Database,
  staffId: string,
  query = "",
): Promise<{ status: number; reportQueue: ReportQueue; total?: number }> => {
  routeState.transaction = tx;
  routeState.actorUserId = staffId;
  const response = await reportQueueRoute(
    new Request(`https://lombakita.test/api/platform-ops/reports${query}`),
  );
  const body = (await response.json()) as { reportQueue: ReportQueue; total?: number };
  return { status: response.status, reportQueue: body.reportQueue, total: body.total };
};

const closeThroughRoute = async (
  tx: Database,
  staffId: string,
  competitionId: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: { error?: { code: string } } }> => {
  routeState.transaction = tx;
  routeState.actorUserId = staffId;
  const response = await closeReportsRoute(
    new Request(`http://localhost/api/platform-ops/competitions/${competitionId}/reports/close`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return { status: response.status, body: await response.json() };
};

const refusalOf = async (promise: Promise<unknown>): Promise<unknown> => {
  const outcome = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  if (outcome === null) throw new Error("Expected a refusal, but the call resolved");
  return outcome;
};

const reportRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionReports)
    .where(eq(schema.competitionReports.competitionId, competitionId))
    .orderBy(asc(schema.competitionReports.createdAt), asc(schema.competitionReports.id));

const reportRowOf = async (tx: Database, reportId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitionReports)
    .where(eq(schema.competitionReports.id, reportId));
  if (!row) throw new Error("No report row");
  return row;
};

const reportRowsOfReporter = (tx: Database, reporterId: string) =>
  tx
    .select({ id: schema.competitionReports.id })
    .from(schema.competitionReports)
    .where(eq(schema.competitionReports.reporterUserId, reporterId));

const closedAuditRowsOf = (tx: Database, institutionId: string) =>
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
        eq(schema.platformOpsAuditLogs.eventType, "platform_ops_competition_reports_closed"),
      ),
    );

const groupOf = (queue: ReportQueue, competitionId: string) => {
  const group = queue.groups.find((entry) => entry.competitionId === competitionId);
  if (!group) throw new Error("No group for the competition");
  return group;
};

const frozenOf = (queue: ReportQueue, competitionId: string) => {
  const entry = queue.frozen.find((candidate) => candidate.competitionId === competitionId);
  if (!entry) throw new Error("No frozen entry for the competition");
  return entry;
};

const sortedIds = (ids: string[]): string[] => [...ids].sort();

describe.skipIf(skipWithoutDatabase)("competition reports (real database)", () => {
  it("a signed-in candidate reports a published competition once", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const candidateId = await signUpCandidate(tx);
      const otherCandidateId = await signUpCandidate(tx);

      const first = await reportThroughRoute(tx, candidateId, competitionId, {
        reason: "penipuan",
        note: "Panitia minta transfer ke rekening pribadi",
      });
      const second = await reportThroughRoute(tx, candidateId, competitionId, {
        reason: "lainnya",
        note: "x",
      });

      expect(first.status).toBe(201);
      const rows = await reportRowsOf(tx, competitionId);
      expect(rows).toHaveLength(1);
      expect(first.body.report?.id).toBe(rows[0]!.id);
      expect(rows[0]).toMatchObject({
        competitionId,
        reporterUserId: candidateId,
        reason: "penipuan",
        note: "Panitia minta transfer ke rekening pribadi",
        status: "open",
        handledAt: null,
      });
      expect(await hasViewerReportedCompetition(candidateId, competitionId, tx)).toBe(true);
      expect(await hasViewerReportedCompetition(otherCandidateId, competitionId, tx)).toBe(false);

      expect(second.status).toBe(409);
      expect(second.body.error?.code).toBe("report_already_sent");
      expect(await reportRowsOf(tx, competitionId)).toHaveLength(1);
    });
  });

  it("Lainnya needs a note", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const candidateId = await signUpCandidate(tx);

      const withoutNote = await reportThroughRoute(tx, candidateId, competitionId, {
        reason: "lainnya",
      });

      expect(withoutNote.status).toBe(400);
      expect(withoutNote.body.error?.code).toBe("report_note_required");
      expect(await reportRowsOfReporter(tx, candidateId)).toHaveLength(0);
    });
  });

  it("a report note over 1000 characters is refused", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const candidateId = await signUpCandidate(tx);

      const withLongNote = await reportThroughRoute(tx, candidateId, competitionId, {
        reason: "penipuan",
        note: "a".repeat(1001),
      });

      expect(await reportRowsOfReporter(tx, candidateId)).toHaveLength(0);
      expect(withLongNote.status).toBe(400);
      expect(withLongNote.body.error?.code).toBe("report_note_too_long");
    });
  });

  it("a host cannot report its own competition", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const staffMemberId = await addMember(tx, owner, "institution_staff");
      const plainMemberId = await addMember(tx, owner, "institution_member");
      const body = { reason: "penipuan", note: "Uji." };

      const byOwner = await reportThroughRoute(tx, owner.ownerId, competitionId, body);
      const byStaff = await reportThroughRoute(tx, staffMemberId, competitionId, body);
      const byMember = await reportThroughRoute(tx, plainMemberId, competitionId, body);

      expect(byOwner.status).toBe(403);
      expect(byOwner.body.error?.code).toBe("report_by_host");
      expect(byStaff.status).toBe(403);
      expect(byStaff.body.error?.code).toBe("report_by_host");
      expect(await reportRowsOfReporter(tx, owner.ownerId)).toHaveLength(0);
      expect(await reportRowsOfReporter(tx, staffMemberId)).toHaveLength(0);

      expect(byMember.status).toBe(201);
      expect(await reportRowsOfReporter(tx, plainMemberId)).toHaveLength(1);
    });
  });

  it("only a visible competition can be reported", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const candidateId = await signUpCandidate(tx);
      const body = { reason: "penipuan", note: "Uji." };

      const draftOwner = await buildUntickedOwner(tx);
      const draftId = await createPublishableDraft(tx, draftOwner, "Lomba Draf");
      expect(await storedStatusOf(tx, draftId)).toBe("draft");

      const deletedDraftId = await createPublishableDraft(tx, draftOwner, "Lomba Draf Dihapus");
      await softDeleteCompetitionDraft(draftOwner.ownerId, deletedDraftId, tx);

      const suspended = await buildPublishedCompetition(tx, "Lomba Ditangguhkan");
      await suspendInstitution(staffId, suspended.owner.institutionId, "Uji penangguhan.", tx);

      const cancelled = await buildCancelledCompetition(tx, "Lomba Dibatalkan");

      for (const hiddenId of [draftId, deletedDraftId, suspended.competitionId]) {
        const answer = await reportThroughRoute(tx, candidateId, hiddenId, body);
        expect(answer.status).toBe(404);
        expect(answer.body.error?.code).toBe("report_competition_not_found");
        expect(await reportRowsOf(tx, hiddenId)).toHaveLength(0);
      }

      const cancelledAnswer = await reportThroughRoute(
        tx,
        candidateId,
        cancelled.competitionId,
        body,
      );
      expect(cancelledAnswer.status).toBe(201);
      expect(await reportRowsOf(tx, cancelled.competitionId)).toHaveLength(1);
    });
  });

  it("the reporter's own session is checked", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const firstCandidateId = await signUpCandidate(tx);
      const secondCandidateId = await signUpCandidate(tx);

      const answer = await reportThroughRoute(
        tx,
        firstCandidateId,
        competitionId,
        { reason: "penipuan", note: "Uji." },
        secondCandidateId,
      );

      expect(answer.status).toBe(409);
      expect(answer.body.error?.code).toBe("session_user_mismatch");
      expect(await reportRowsOfReporter(tx, firstCandidateId)).toHaveLength(0);
      expect(await reportRowsOfReporter(tx, secondCandidateId)).toHaveLength(0);
    });
  });

  it("staff see open reports grouped by competition with the reporter email", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const competitionA = await buildPublishedCompetition(tx, "Lomba A");
      const competitionB = await buildPublishedCompetition(tx, "Lomba B");
      const addressOne = `pelapor.${freshPart()}@pelapor.local`;
      const addressTwo = `pelapor.${freshPart()}@pelapor.local`;
      const candidateOne = await signUpParticipant(tx, addressOne);
      const candidateTwo = await signUpParticipant(tx, addressTwo);

      await reportThroughRoute(tx, candidateOne, competitionA.competitionId, {
        reason: "penipuan",
        note: "Catatan satu pada A",
      });
      await reportThroughRoute(tx, candidateTwo, competitionA.competitionId, {
        reason: "informasi_palsu",
        note: "Catatan dua pada A",
      });
      await reportThroughRoute(tx, candidateOne, competitionB.competitionId, {
        reason: "konten_tidak_pantas",
        note: "Catatan satu pada B",
      });

      const answer = await readQueueThroughRoute(tx, staffId);

      expect(answer.status).toBe(200);
      const groupA = groupOf(answer.reportQueue, competitionA.competitionId);
      const groupB = groupOf(answer.reportQueue, competitionB.competitionId);
      expect(groupA.reports).toHaveLength(2);
      expect(groupB.reports).toHaveLength(1);
      expect(
        groupA.reports.map(({ reason, note, reporterEmail }) => ({ reason, note, reporterEmail })),
      ).toEqual(
        expect.arrayContaining([
          { reason: "penipuan", note: "Catatan satu pada A", reporterEmail: addressOne },
          { reason: "informasi_palsu", note: "Catatan dua pada A", reporterEmail: addressTwo },
        ]),
      );
      expect(groupB.reports[0]).toMatchObject({
        reason: "konten_tidak_pantas",
        note: "Catatan satu pada B",
        reporterEmail: addressOne,
      });
      for (const group of [groupA, groupB]) {
        expect(group).toMatchObject({
          overdue: false,
          competitionState: "live",
          viewerConflicted: false,
        });
      }
    });
  });

  it("a staff member tied to the workspace sees no reporter", async () => {
    await inRollback(async (tx) => {
      const unrelatedStaffId = await seedStaff(tx);
      const competitionA = await buildPublishedCompetition(tx, "Lomba A");
      const competitionB = await buildPublishedCompetition(tx, "Lomba B");
      const tiedStaffId = await seedTiedStaff(tx, competitionA.owner.institutionId);
      const addressOne = `pelapor.${freshPart()}@pelapor.local`;
      const candidateOne = await signUpParticipant(tx, addressOne);
      const candidateTwo = await signUpCandidate(tx);

      await reportThroughRoute(tx, candidateOne, competitionA.competitionId, {
        reason: "penipuan",
        note: "Catatan satu pada A",
      });
      await reportThroughRoute(tx, candidateTwo, competitionA.competitionId, {
        reason: "informasi_palsu",
        note: "Catatan dua pada A",
      });
      await reportThroughRoute(tx, candidateOne, competitionB.competitionId, {
        reason: "konten_tidak_pantas",
        note: "Catatan satu pada B",
      });

      const tiedQueue = await listReportQueue(tiedStaffId, tx);
      const firstPageThroughRoute = await readQueueThroughRoute(
        tx,
        tiedStaffId,
        "?section=groups&page=1",
      );
      expect({
        groups: firstPageThroughRoute.reportQueue.groups,
        frozen: firstPageThroughRoute.reportQueue.frozen,
        total: firstPageThroughRoute.total,
      }).toEqual({
        // The route answers dates as text, so the full list is compared after the same trip.
        groups: JSON.parse(JSON.stringify(tiedQueue.groups.slice(0, 20))),
        frozen: [],
        total: tiedQueue.groups.length,
      });
      const tiedQueueThroughRoute = await readQueueThroughRoute(tx, tiedStaffId);
      const unrelatedQueue = await listReportQueue(unrelatedStaffId, tx);

      expect(tiedQueueThroughRoute.status).toBe(200);
      for (const queue of [tiedQueue, tiedQueueThroughRoute.reportQueue]) {
        const groupA = groupOf(queue, competitionA.competitionId);
        expect(groupA.viewerConflicted).toBe(true);
        expect(groupA.reports.map((report) => report.reason).sort()).toEqual([
          "informasi_palsu",
          "penipuan",
        ]);
        for (const report of groupA.reports) {
          expect(report.reporterEmail).toBeNull();
          expect(report.note).toBeNull();
        }

        const groupB = groupOf(queue, competitionB.competitionId);
        expect(groupB.viewerConflicted).toBe(false);
        expect(groupB.reports[0]).toMatchObject({
          reporterEmail: addressOne,
          note: "Catatan satu pada B",
        });
      }

      const unrelatedGroupA = groupOf(unrelatedQueue, competitionA.competitionId);
      expect(unrelatedGroupA.viewerConflicted).toBe(false);
      for (const report of unrelatedGroupA.reports) {
        expect(report.reporterEmail).not.toBeNull();
        expect(report.note).not.toBeNull();
      }
    });
  });

  it("a group of a cancelled or unpublished competition is marked", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const candidateId = await signUpCandidate(tx);
      const body = { reason: "penipuan", note: "Uji." };

      const live = await buildPublishedCompetition(tx, "Lomba Tayang");
      const cancelled = await buildCancelledCompetition(tx, "Lomba Dibatalkan");
      const unpublished = await buildPublishedCompetition(tx, "Lomba Ditarik");

      reportIdOf(await reportThroughRoute(tx, candidateId, live.competitionId, body));
      reportIdOf(await reportThroughRoute(tx, candidateId, cancelled.competitionId, body));
      reportIdOf(await reportThroughRoute(tx, candidateId, unpublished.competitionId, body));
      await unpublishCompetition(unpublished.owner.ownerId, unpublished.competitionId, tx);

      const queue = await listReportQueue(staffId, tx);

      expect(groupOf(queue, live.competitionId).competitionState).toBe("live");
      expect(groupOf(queue, cancelled.competitionId).competitionState).toBe("cancelled");
      expect(groupOf(queue, unpublished.competitionId).competitionState).toBe("unavailable");
    });
  });

  it("tells which reported lomba have a public page", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const candidateId = await signUpCandidate(tx);
      const body = { reason: "penipuan", note: "Uji." };

      const live = await buildPublishedCompetition(tx, "Lomba Tayang");
      const unpublished = await buildPublishedCompetition(tx, "Lomba Ditarik");
      const suspended = await buildPublishedCompetition(tx, "Lomba Institusi Ditangguhkan");
      for (const built of [live, unpublished, suspended]) {
        reportIdOf(await reportThroughRoute(tx, candidateId, built.competitionId, body));
      }
      await unpublishCompetition(unpublished.owner.ownerId, unpublished.competitionId, tx);
      await tx
        .update(schema.institutions)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.institutions.id, suspended.owner.institutionId));

      const queue = await listReportQueue(staffId, tx);

      const liveGroup = groupOf(queue, live.competitionId);
      expect(liveGroup.isPubliclyVisible).toBe(true);
      expect(liveGroup.competitionSlug).toBe(await slugOf(tx, live.competitionId));
      expect(groupOf(queue, unpublished.competitionId).isPubliclyVisible).toBe(false);
      expect(groupOf(queue, suspended.competitionId).isPubliclyVisible).toBe(false);
    });
  });

  it("frozen competitions are listed with their decision date, their reports and their flags", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const frozenAt = new Date("2026-12-01T00:00:00.000Z");
      const frozenNote = "Diminta transfer di luar rekening yang tertulis.";

      const workspaceOne = await buildPathATick(tx);
      const competitionOne = await buildPublishedCompetition(
        tx,
        "Lomba Beku Satu",
        {},
        workspaceOne,
      );
      const competitionTwo = await buildPublishedCompetition(tx, "Lomba Beku Dua");
      await suspendInstitution(staffId, competitionTwo.owner.institutionId, "Uji penangguhan.", tx);

      const addressOne = `pelapor.${freshPart()}@pelapor.local`;
      const candidateOne = await signUpParticipant(tx, addressOne);
      const candidateTwo = await signUpCandidate(tx);
      const candidateThree = await signUpCandidate(tx);
      const reportOne = reportIdOf(
        await reportThroughRoute(tx, candidateOne, competitionOne.competitionId, {
          reason: "penipuan",
          note: "Catatan satu",
        }),
      );
      const reportTwo = reportIdOf(
        await reportThroughRoute(tx, candidateTwo, competitionOne.competitionId, {
          reason: "informasi_palsu",
          note: "Catatan dua",
        }),
      );
      const reportThree = reportIdOf(
        await reportThroughRoute(tx, candidateThree, competitionOne.competitionId, {
          reason: "konten_tidak_pantas",
          note: "Catatan tiga",
        }),
      );
      await closeCompetitionReports(
        staffId,
        competitionOne.competitionId,
        { reportIds: [reportTwo], note: CLOSE_NOTE },
        tx,
      );

      // Planted directly: no action path exists yet that moves a report to actioned, so the third
      // report is set to the status the freeze gives it.
      await tx
        .update(schema.competitionReports)
        .set({ status: "actioned", handledAt: frozenAt, handledByUserId: staffId })
        .where(eq(schema.competitionReports.id, reportThree));

      // Planted directly: no freeze path exists yet. The competitions get the columns a freeze
      // writes, and two freeze audit rows for the first one, the newer carrying the fraud
      // competition the freeze came with.
      for (const competitionId of [competitionOne.competitionId, competitionTwo.competitionId]) {
        await tx
          .update(schema.competitions)
          .set({ frozenAt, frozenReason: frozenNote, frozenByUserId: staffId })
          .where(eq(schema.competitions.id, competitionId));
      }
      await tx.insert(schema.platformOpsAuditLogs).values([
        {
          actorUserId: staffId,
          targetInstitutionId: workspaceOne.institutionId,
          eventType: "platform_ops_competition_frozen",
          reason: frozenNote,
          metadata: {
            competitionId: competitionOne.competitionId,
            guidelineItem: "tanpa-kata-sandi",
            reportIds: [],
          },
          createdAt: new Date(frozenAt.getTime() - 2 * HOUR_MS),
        },
        {
          actorUserId: staffId,
          targetInstitutionId: workspaceOne.institutionId,
          eventType: "platform_ops_competition_frozen",
          reason: frozenNote,
          metadata: {
            competitionId: competitionOne.competitionId,
            guidelineItem: "tanpa-kata-sandi",
            reportIds: [],
            fraudCompetitionId: competitionTwo.competitionId,
          },
          createdAt: new Date(frozenAt.getTime() - HOUR_MS),
        },
      ]);
      const tiedStaffId = await seedTiedStaff(tx, workspaceOne.institutionId);

      const beforeDue = new Date(frozenAt.getTime() + 6 * DAY_MS + 23 * HOUR_MS);
      const atDue = new Date(frozenAt.getTime() + 7 * DAY_MS);

      const firstRead = await listReportQueue(staffId, tx, beforeDue);
      const secondRead = await listReportQueue(staffId, tx, atDue);
      const tiedRead = await listReportQueue(tiedStaffId, tx, beforeDue);

      const entryOne = frozenOf(firstRead, competitionOne.competitionId);
      expect(entryOne).toMatchObject({
        frozenAt,
        decisionDueAt: new Date(frozenAt.getTime() + 7 * DAY_MS),
        overdue: false,
        frozenReason: frozenNote,
        // hasCompetitionPaymentInFlight answers transferInFlight, and its own tests cover true.
        transferInFlight: false,
        nameCheckPending: true,
        workspaceSuspended: false,
        frozenWithFraudOf: {
          competitionId: competitionTwo.competitionId,
          title: "Lomba Beku Dua",
        },
        frozenWithSuspension: false,
        frozenAutomatically: true,
        viewerConflicted: false,
      });
      expect(sortedIds(entryOne.reports.map((report) => report.id))).toEqual(
        sortedIds([reportOne, reportThree]),
      );
      expect(entryOne.reports.find((report) => report.id === reportOne)).toMatchObject({
        reporterEmail: addressOne,
        note: "Catatan satu",
      });

      const entryTwo = frozenOf(firstRead, competitionTwo.competitionId);
      expect(entryTwo).toMatchObject({
        nameCheckPending: false,
        workspaceSuspended: true,
        frozenWithFraudOf: null,
        frozenAutomatically: true,
      });
      expect(groupOf(firstRead, competitionOne.competitionId).competitionState).toBe("frozen");

      expect(frozenOf(secondRead, competitionOne.competitionId).overdue).toBe(true);

      const tiedEntryOne = frozenOf(tiedRead, competitionOne.competitionId);
      expect(tiedEntryOne.viewerConflicted).toBe(true);
      expect(tiedEntryOne.reports).toHaveLength(2);
      for (const report of tiedEntryOne.reports) {
        expect(report.reporterEmail).toBeNull();
        expect(report.note).toBeNull();
      }
      expect(frozenOf(tiedRead, competitionTwo.competitionId).viewerConflicted).toBe(false);
    });
  });

  it("a group 7 days old is overdue", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const { competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const candidateId = await signUpCandidate(tx);
      const reportId = reportIdOf(
        await reportThroughRoute(tx, candidateId, competitionId, { reason: "penipuan" }),
      );
      const { createdAt } = await reportRowOf(tx, reportId);

      const atSevenDays = await listReportQueue(
        staffId,
        tx,
        new Date(createdAt.getTime() + 7 * DAY_MS),
      );
      const justBefore = await listReportQueue(
        staffId,
        tx,
        new Date(createdAt.getTime() + 6 * DAY_MS + 23 * HOUR_MS),
      );

      expect(groupOf(atSevenDays, competitionId).overdue).toBe(true);
      expect(groupOf(justBefore, competitionId).overdue).toBe(false);
    });
  });

  it("staff close the reports they saw and leave a newer one open", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const competitionA = await buildPublishedCompetition(tx, "Lomba A");
      const competitionB = await buildPublishedCompetition(tx, "Lomba B");
      const candidateOne = await signUpCandidate(tx);
      const candidateTwo = await signUpCandidate(tx);
      const candidateThree = await signUpCandidate(tx);
      const body = { reason: "penipuan", note: "Uji." };

      const reportOneOnA = reportIdOf(
        await reportThroughRoute(tx, candidateOne, competitionA.competitionId, body),
      );
      const reportTwoOnA = reportIdOf(
        await reportThroughRoute(tx, candidateTwo, competitionA.competitionId, body),
      );
      const seen = groupOf(await listReportQueue(staffId, tx), competitionA.competitionId);
      expect(sortedIds(seen.reports.map((report) => report.id))).toEqual(
        sortedIds([reportOneOnA, reportTwoOnA]),
      );
      const reportThreeOnA = reportIdOf(
        await reportThroughRoute(tx, candidateThree, competitionA.competitionId, body),
      );
      const reportOnB = reportIdOf(
        await reportThroughRoute(tx, candidateOne, competitionB.competitionId, body),
      );

      const closed = await closeCompetitionReports(
        staffId,
        competitionA.competitionId,
        { reportIds: [reportOneOnA, reportTwoOnA], note: CLOSE_NOTE },
        tx,
      );

      expect(sortedIds(closed.closedReportIds)).toEqual(sortedIds([reportOneOnA, reportTwoOnA]));
      for (const reportId of [reportOneOnA, reportTwoOnA]) {
        const row = await reportRowOf(tx, reportId);
        expect(row).toMatchObject({
          status: "closed",
          handledByUserId: staffId,
          handlingNote: CLOSE_NOTE,
        });
        expect(row.handledAt).not.toBeNull();
      }
      expect((await reportRowOf(tx, reportThreeOnA)).status).toBe("open");

      const auditRows = await closedAuditRowsOf(tx, competitionA.owner.institutionId);
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]).toMatchObject({
        targetInstitutionId: competitionA.owner.institutionId,
        reason: CLOSE_NOTE,
      });
      const auditedIds = (auditRows[0]!.metadata as { reportIds: string[] }).reportIds;
      expect(sortedIds(auditedIds)).toEqual(sortedIds([reportOneOnA, reportTwoOnA]));

      const againOnClosedIds = await refusalOf(
        closeCompetitionReports(
          staffId,
          competitionA.competitionId,
          { reportIds: [reportOneOnA, reportTwoOnA], note: CLOSE_NOTE },
          tx,
        ),
      );
      expect(againOnClosedIds).toBeInstanceOf(CompetitionReportError);
      expect(againOnClosedIds).toMatchObject({ code: "report_nothing_open", status: 409 });

      const namingAnotherCompetitionsReport = await refusalOf(
        closeCompetitionReports(
          staffId,
          competitionA.competitionId,
          { reportIds: [reportOnB], note: CLOSE_NOTE },
          tx,
        ),
      );
      expect(namingAnotherCompetitionsReport).toBeInstanceOf(CompetitionReportError);
      expect(namingAnotherCompetitionsReport).toMatchObject({
        code: "report_nothing_open",
        status: 409,
      });
      const reportOnBRow = await reportRowOf(tx, reportOnB);
      expect(reportOnBRow.status).toBe("open");
      expect(reportOnBRow.handledAt).toBeNull();
      expect(await closedAuditRowsOf(tx, competitionA.owner.institutionId)).toHaveLength(1);
      expect(await closedAuditRowsOf(tx, competitionB.owner.institutionId)).toHaveLength(0);

      const withoutNote = await refusalOf(
        closeCompetitionReports(
          staffId,
          competitionA.competitionId,
          { reportIds: [reportThreeOnA], note: "" },
          tx,
        ),
      );
      expect(withoutNote).toBeInstanceOf(CompetitionReportError);
      expect(withoutNote).toMatchObject({ code: "report_decision_note_required", status: 400 });
      expect((await reportRowOf(tx, reportThreeOnA)).status).toBe("open");
    });
  });

  it("staff tied to the workspace cannot close its reports", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
      const candidateId = await signUpCandidate(tx);
      const reportId = reportIdOf(
        await reportThroughRoute(tx, candidateId, competitionId, {
          reason: "penipuan",
          note: "Uji.",
        }),
      );
      const tiedStaffId = await seedTiedStaff(tx, owner.institutionId);
      const closeBody = { reportIds: [reportId], note: CLOSE_NOTE };

      const refusal = await refusalOf(
        closeCompetitionReports(tiedStaffId, competitionId, closeBody, tx),
      );
      const throughRoute = await closeThroughRoute(tx, tiedStaffId, competitionId, closeBody);

      expect(refusal).toBeInstanceOf(OperatorActorError);
      expect(refusal).toMatchObject({ code: "operator_actor_conflicted", status: 403 });
      expect(throughRoute.status).toBe(403);
      expect(throughRoute.body.error?.code).toBe("operator_actor_conflicted");
      const row = await reportRowOf(tx, reportId);
      expect(row.status).toBe("open");
      expect(row.handledAt).toBeNull();
      expect(await closedAuditRowsOf(tx, owner.institutionId)).toHaveLength(0);
    });
  });
});

describe.skipIf(skipWithoutDatabase)(
  "one page of one list of the report queue (real database)",
  () => {
    it("holds one entry of each list on a page of 1, the next entry on page 2, and counts the whole list", async () => {
      await inRollback(async (tx) => {
        const staffId = await seedStaff(tx);
        const now = new Date();
        const competitionOne = await buildPublishedCompetition(tx, "Lomba Halaman Satu");
        const competitionTwo = await buildPublishedCompetition(tx, "Lomba Halaman Dua");
        const candidate = await signUpCandidate(tx);
        for (const { competitionId } of [competitionOne, competitionTwo]) {
          reportIdOf(
            await reportThroughRoute(tx, candidate, competitionId, {
              reason: "penipuan",
              note: "Catatan halaman",
            }),
          );
        }
        // Planted directly: no freeze path exists yet.
        for (const { competitionId } of [competitionOne, competitionTwo]) {
          await tx
            .update(schema.competitions)
            .set({
              frozenAt: new Date("2026-12-01T00:00:00.000Z"),
              frozenReason: "Uji halaman.",
              frozenByUserId: staffId,
            })
            .where(eq(schema.competitions.id, competitionId));
        }
        const whole = await listReportQueue(staffId, tx, now);

        const readPage = (section: "groups" | "frozen", page: number) =>
          listReportQueueSection(staffId, section, page, tx, now, 1);
        const groupsFirst = await readPage("groups", 1);
        const groupsSecond = await readPage("groups", 2);
        const frozenFirst = await readPage("frozen", 1);
        const frozenSecond = await readPage("frozen", 2);

        const plantedIds = [competitionOne.competitionId, competitionTwo.competitionId];
        expect(whole.groups.map((entry) => entry.competitionId)).toEqual(
          expect.arrayContaining(plantedIds),
        );
        expect(whole.frozen.map((entry) => entry.competitionId)).toEqual(
          expect.arrayContaining(plantedIds),
        );
        expect({
          groups: [groupsFirst, groupsSecond].map((answer) =>
            answer.reportQueue.groups.map((entry) => entry.competitionId),
          ),
          frozen: [frozenFirst, frozenSecond].map((answer) =>
            answer.reportQueue.frozen.map((entry) => entry.competitionId),
          ),
        }).toEqual({
          groups: [[whole.groups[0]?.competitionId], [whole.groups[1]?.competitionId]],
          frozen: [[whole.frozen[0]?.competitionId], [whole.frozen[1]?.competitionId]],
        });
        expect([groupsFirst.total, frozenFirst.total]).toEqual([
          whole.groups.length,
          whole.frozen.length,
        ]);
      });
    });

    it("narrows the frozen list to one institution before it cuts the page and counts", async () => {
      await inRollback(async (tx) => {
        const staffId = await seedStaff(tx);
        const other = await buildPublishedCompetition(tx, "Lomba Institusi Lain");
        const asked = await buildPublishedCompetition(tx, "Lomba Institusi Dicari");
        await suspendInstitution(staffId, other.owner.institutionId, "Uji saring.", tx);
        await suspendInstitution(staffId, asked.owner.institutionId, "Uji saring.", tx);

        const narrowedQuery = `?section=frozen&page=1&institution=${asked.owner.slug}`;
        const narrowed = await readQueueThroughRoute(tx, staffId, narrowedQuery);
        const firstOfOne = await listReportQueueSection(
          staffId,
          "frozen",
          1,
          tx,
          new Date(),
          1,
          asked.owner.slug,
        );
        const unknown = await readQueueThroughRoute(
          tx,
          staffId,
          "?section=frozen&page=1&institution=tidak-ada-institusi-ini",
        );

        const idsOf = (queue: ReportQueue) => queue.frozen.map((entry) => entry.competitionId);
        expect({
          narrowed: [idsOf(narrowed.reportQueue), narrowed.total],
          firstOfOne: [idsOf(firstOfOne.reportQueue), firstOfOne.total],
          unknown: [idsOf(unknown.reportQueue), unknown.total],
        }).toEqual({
          narrowed: [[asked.competitionId], 1],
          firstOfOne: [[asked.competitionId], 1],
          unknown: [[], 0],
        });
      });
    });
  },
);
