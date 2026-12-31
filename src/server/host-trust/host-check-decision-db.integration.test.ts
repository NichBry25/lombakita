// @vitest-environment node

// The staff decision on a host check, the staff queue and the staff raise, against real rows in a
// rolled-back transaction. Hosts come through the real sign-up and host step services, drafts
// through the real competition services, host checks through the real publish route, decisions
// through the real decision route and raises through the real tier route. A row is planted directly
// only where this file does not drive its writer, and each such helper says so.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, asc, eq, sql } from "drizzle-orm";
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
  enqueueApproved: vi.fn(async (_input: unknown) => ({})),
  enqueueRejected: vi.fn(async (_input: unknown) => ({})),
  sendApprovedEmail: vi.fn(async (_options: unknown) => undefined),
  sendRejectedEmail: vi.fn(async (_options: unknown) => undefined),
  sweepForAccount: vi.fn(async () => undefined),
}));

// The routes read the pooled connection and the session cookie, and this process has neither. Both
// are staged per request and reset before each test.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
}));

const hostKeys = vi.hoisted(() => ({ one: Buffer.alloc(32, 11).toString("base64") }));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    serverEnv: {
      ...actual.serverEnv,
      authSecret: "test-registration-code-secret",
      hostIdentityHashKey: hostKeys.one,
    },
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

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return {
    ...actual,
    enqueueCompetitionSearchSync: vi.fn(async () => ({})),
    enqueueCompetitionCancelled: vi.fn(async () => ({})),
    enqueueRecruiterVerificationApproved: mocks.enqueueApproved,
    enqueueRecruiterVerificationRejected: mocks.enqueueRejected,
    enqueueHostTrustRemoved: vi.fn(async () => ({})),
  };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/notifications/notification-email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/notifications/notification-email")>();
  return {
    ...actual,
    sendRecruiterVerificationApprovedEmail: mocks.sendApprovedEmail,
    sendRecruiterVerificationRejectedEmail: mocks.sendRejectedEmail,
  };
});

vi.mock(
  "@/server/recruiter-verification/recruiter-verification-service",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@/server/recruiter-verification/recruiter-verification-service")
      >();
    return { ...actual, sweepOrphanedObjectsForAccount: mocks.sweepForAccount };
  },
);

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => {
    if (!routeState.actorUserId) throw new Error("the publish route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "recruiter" },
    } as unknown as AuthenticatedSession;
  },
  requireSessionRole: async () => {
    if (!routeState.actorUserId) throw new Error("the staff route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "platform_ops" },
    } as unknown as AuthenticatedSession;
  },
}));

import {
  registerUserWithCredentials,
  verifyEmailCodeAndSetPassword,
} from "@/server/auth/credentials-auth";
import { markRoleAsVerified } from "@/server/auth/role-verification";
import { createInstitutionWorkspaceForUser } from "@/server/institution-workspace/institution-service";
import { changeMemberRole, removeMember } from "@/server/institution-members/member-service";
import {
  createCompetitionDraft,
  softDeleteCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { readCompetitionLastEditedAt } from "@/server/competitions/competition-part-edits";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import { setCompetitionPrizesForEditor } from "@/server/competitions/competition-prizes-service";
import { setCompetitionRequiredDocumentsForEditor } from "@/server/competitions/competition-required-documents-service";
import { setCompetitionRoundsForEditor } from "@/server/competitions/competition-rounds-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { resolveCompetitionPublishReadiness } from "@/server/competitions/competition-publish-readiness";
import {
  decideHostCheck,
  listHostChecks,
  listHostChecksPage,
  publishApprovedDraftAsHost,
} from "./host-check-decision-service";
import {
  confirmOrganizationEmailCode,
  issueOrganizationEmailCode,
} from "./organization-email-service";
import { readHostStatusForAccount } from "./host-check-service";
import { removeHostTrust } from "./host-trust-removal-service";
import { findRemovedHostMatch } from "./removed-host-identity";
import { suspendInstitution } from "@/server/moderation/moderation-service";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { POST as decideRoute } from "@/app/api/platform-ops/host-checks/[checkId]/route";
import { PATCH as raiseRoute } from "@/app/api/platform-ops/accounts/[accountId]/recruiter-tier/route";
import {
  processRecruiterVerificationApprovedJob,
  type RecruiterVerificationApprovedJob,
} from "@/server/async/jobs/recruiter-verification-approved";
import {
  processRecruiterVerificationRejectedJob,
  type RecruiterVerificationRejectedJob,
} from "@/server/async/jobs/recruiter-verification-rejected";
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
  mocks.enqueueApproved.mockClear();
  mocks.enqueueRejected.mockClear();
  mocks.sendApprovedEmail.mockClear();
  mocks.sendRejectedEmail.mockClear();
});

const latestCode = (): string => {
  const sent = mocks.sentCodes.at(-1);
  if (!sent) throw new Error("No code was sent");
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

const signUpHost = async (tx: Database, address: string): Promise<string> => {
  const userId = await signUpParticipant(tx, address);
  await markRoleAsVerified(userId, "recruiter", null, tx);
  return userId;
};

type Workspace = { institutionId: string; slug: string };

// A name per owner gives each owner its own slug, so test files running at once never wait on one
// another's uncommitted slug.
const personalWorkspaceDetails = (ownerId: string) => ({
  displayName: `Ruang Kerja ${ownerId.slice(0, 8)}`,
  institutionType: "personal",
});

const ownWorkspace = async (tx: Database, ownerId: string): Promise<Workspace> => {
  const workspace = await createInstitutionWorkspaceForUser(
    ownerId,
    personalWorkspaceDetails(ownerId),
    tx,
  );
  return { institutionId: workspace.institutionId, slug: workspace.slug };
};

const DAY = 24 * 60 * 60 * 1000;

// A checklist-valid timeline whose registration end is still ahead.
const validTimeline = () => {
  const now = Date.now();
  return {
    registrationStartAt: new Date(now + 7 * DAY),
    registrationEndAt: new Date(now + 14 * DAY),
    eventStartAt: new Date(now + 30 * DAY),
    eventEndAt: new Date(now + 31 * DAY),
    resultAnnouncementAt: new Date(now + 40 * DAY),
  };
};

// The first cabang of a draft carries the draft's own dates, mode and topics. The publish checklist
// reads the audience from the cabang, so it takes one here.
const completeFirstCabang = async (
  tx: Database,
  authorId: string,
  competitionId: string,
): Promise<void> => {
  const [first] = await loadHostedCategories(tx, competitionId);
  await setHostedCategoriesForEditor(
    authorId,
    competitionId,
    { categories: [{ ...first!, audience: ["umum"] }] },
    tx,
  );
};

const createPublishableDraft = async (
  tx: Database,
  authorId: string,
  institutionSlug: string,
  title: string,
): Promise<string> => {
  const draft = await createCompetitionDraft(
    authorId,
    {
      institutionSlug,
      title,
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["hackathon"],
      mode: "individual",
      ...validTimeline(),
    },
    tx,
  );
  await updateCompetitionDraft(authorId, draft.id, { location: "online" }, tx);
  await setCompetitionEligibilityForEditor(authorId, draft.id, { audience: ["umum"] }, tx);
  await completeFirstCabang(tx, authorId, draft.id);
  await replaceCompetitionContactsForEditor(
    authorId,
    draft.id,
    { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
    tx,
  );
  return draft.id;
};

// Planted directly: a stand-in for a staff trust removal, which this file does not drive. It takes
// the transaction-scoped opt-in that a removal needs to lower a trusted tier.
const plantTrustRemoval = async (tx: Database, userId: string): Promise<void> => {
  await tx.execute(sql`select set_config('lombakita.trust_removal', txid_current()::text, true)`);
  await tx
    .update(schema.users)
    .set({ recruiterVerificationTier: "minimal", hostTrustRemovedAt: new Date() })
    .where(eq(schema.users.id, userId));
};

// Planted directly: every writer that clears a removal also trusts the host, so none leaves an open check behind.
const plantTrustRemovalCleared = async (tx: Database, userId: string): Promise<void> => {
  await tx
    .update(schema.users)
    .set({ hostTrustRemovedAt: null })
    .where(eq(schema.users.id, userId));
};

// Planted directly: an open host request without a draft, as the old request flow wrote it.
const plantOpenRequestWithoutDraft = async (tx: Database, userId: string): Promise<string> => {
  const [row] = await tx
    .insert(schema.recruiterVerificationSubmissions)
    .values({
      userId,
      fullName: "Rina Pratama",
      mobileNumber: "0812345678",
      status: "pending_review",
    })
    .returning({ id: schema.recruiterVerificationSubmissions.id });
  if (!row) throw new Error("No host request row");
  return row.id;
};

const competitionStatusOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select({ status: schema.competitions.status })
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row.status;
};

const tierOf = async (tx: Database, userId: string) => {
  const [row] = await tx
    .select({ tier: schema.users.recruiterVerificationTier })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  if (!row) throw new Error("No user row");
  return row.tier;
};

type PressBody = {
  competition?: { id: string; status: string };
  hostCheck?: { id: string; status: string; submittedAt: string };
  consentCarried?: boolean;
  error?: { code: string; details?: { pendingCompetitionTitle?: string } };
};

const pressPublishThroughRoute = async (
  tx: Database,
  actorUserId: string,
  institutionSlug: string,
  competitionId: string,
  requestBody?: Record<string, unknown>,
): Promise<{ status: number; body: PressBody }> => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
  const request = new Request(
    `http://localhost/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/publish`,
    {
      method: "POST",
      headers: { "content-type": "application/json", [SESSION_USER_HEADER]: actorUserId },
      ...(requestBody === undefined ? {} : { body: JSON.stringify(requestBody) }),
    },
  );
  const response = await publishRoute(request, {
    params: Promise.resolve({ institutionSlug, competitionId }),
  });
  const body = (await response.json()) as PressBody;
  return { status: response.status, body };
};

const pressOn = (tx: Database, actorUserId: string, workspace: Workspace, competitionId: string) =>
  pressPublishThroughRoute(tx, actorUserId, workspace.slug, competitionId);

type ShownWave = {
  categoryId: string;
  wavePosition: number;
  amount: number;
  endsOn: string | null;
};

// The body of an owner who ticked the consent for the rule and the waves given.
const paidPressBody = (feeRuleId: string, shownWaves: ShownWave[]) => ({
  feeDisclosureAcknowledged: true,
  feeRuleId,
  shownWaves,
});

// Planted directly: what the gates of a paid publish and of a wave save read, which this file does
// not drive. Returns the fee rule in force.
const plantPaidPublishGates = async (tx: Database, institutionId: string): Promise<string> => {
  await tx
    .update(schema.institutions)
    .set({ verificationStatus: "verified", tickPath: "domain", nameCheckedAt: new Date() })
    .where(eq(schema.institutions.id, institutionId));
  await tx.insert(schema.institutionPaymentInstructions).values({
    institutionId,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
  const [rule] = await tx
    .insert(schema.financeFeeRules)
    .values({
      institutionId,
      currency: "IDR",
      basisPoints: 250,
      flatAmount: 0,
      effectiveFrom: new Date(Date.now() - 30 * DAY),
    })
    .returning({ id: schema.financeFeeRules.id });
  return rule!.id;
};

// Two paid cabang through the cabang save path: waves of 50000 and 75000, then one wave of 100000.
const savePaidCabangWaves = async (
  tx: Database,
  authorId: string,
  competitionId: string,
): Promise<ShownWave[]> => {
  const [first] = await loadHostedCategories(tx, competitionId);
  const firstWaveEnd = new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10);
  const saved = await setHostedCategoriesForEditor(
    authorId,
    competitionId,
    {
      categories: [
        {
          ...first!,
          feeState: "stated",
          feeWaves: [
            { amount: 50_000, endsOn: firstWaveEnd },
            { amount: 75_000, endsOn: null },
          ],
        },
        {
          ...first!,
          id: null,
          title: "Kimia",
          feeState: "stated",
          feeWaves: [{ amount: 100_000, endsOn: null }],
        },
      ],
    },
    tx,
  );
  const [fisika, kimia] = saved.categories;
  return [
    { categoryId: fisika!.id, wavePosition: 0, amount: 50_000, endsOn: firstWaveEnd },
    { categoryId: fisika!.id, wavePosition: 1, amount: 75_000, endsOn: null },
    { categoryId: kimia!.id, wavePosition: 0, amount: 100_000, endsOn: null },
  ];
};

const feeConsentRowsOf = (tx: Database, checkId: string) =>
  tx
    .select()
    .from(schema.hostCheckFeeConsents)
    .where(eq(schema.hostCheckFeeConsents.checkId, checkId))
    .orderBy(asc(schema.hostCheckFeeConsents.feeAmount));

const acknowledgementRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.financeFeeDisclosureAcknowledgements)
    .where(eq(schema.financeFeeDisclosureAcknowledgements.competitionId, competitionId))
    .orderBy(asc(schema.financeFeeDisclosureAcknowledgements.feeAmount));

const plantOwnerMembership = async (
  tx: Database,
  institutionId: string,
  userId: string,
): Promise<void> => {
  await tx.insert(schema.institutionMemberships).values({
    institutionId,
    userId,
    membershipRole: "institution_owner",
    status: "active",
  });
};

type PaidPress = {
  owner: string;
  workspace: Workspace;
  draft: string;
  checkId: string;
  feeRuleId: string;
  waves: ShownWave[];
};

// An untrusted owner whose first press of a paid draft opened a host check that holds the consent.
const openPaidCheckWithConsent = async (
  tx: Database,
  shownLanguage?: string,
): Promise<PaidPress> => {
  const owner = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
  const workspace = await ownWorkspace(tx, owner);
  const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
  const feeRuleId = await plantPaidPublishGates(tx, workspace.institutionId);
  const waves = await savePaidCabangWaves(tx, owner, draft);
  const pressed = await pressPublishThroughRoute(tx, owner, workspace.slug, draft, {
    ...paidPressBody(feeRuleId, waves),
    shownLanguage,
  });
  if (pressed.status !== 202 || pressed.body.consentCarried !== true) {
    throw new Error("the paid press stored no consent with its host check");
  }
  return { owner, workspace, draft, checkId: pressed.body.hostCheck!.id, feeRuleId, waves };
};

const FIRST_TITLE = "Lomba Esai Nasional";
const SECOND_TITLE = "Lomba Poster Digital";

// Planted directly: a stand-in for the operator promotion, which this file does not drive.
const plantOperator = async (tx: Database, address: string): Promise<string> => {
  const userId = await signUpParticipant(tx, address);
  await tx.update(schema.users).set({ role: "platform_ops" }).where(eq(schema.users.id, userId));
  return userId;
};

// Planted directly: another account's open host check, which only that account's press writes.
const plantOpenCheck = async (
  tx: Database,
  userId: string,
  competitionId: string,
): Promise<string> => {
  const [row] = await tx
    .insert(schema.recruiterVerificationSubmissions)
    .values({
      userId,
      competitionId,
      fullName: "Dina Lestari",
      mobileNumber: "0819876543",
      status: "pending_review",
    })
    .returning({ id: schema.recruiterVerificationSubmissions.id });
  if (!row) throw new Error("No host check row");
  return row.id;
};

// Planted directly: an account whose email is unconfirmed, which no signed-in path can hold.
const plantEmailUnconfirmed = async (tx: Database, userId: string): Promise<void> => {
  await tx.update(schema.users).set({ emailVerified: null }).where(eq(schema.users.id, userId));
};

// Planted directly: a stand-in for a staff suspension of the workspace, which this file does not drive.
const plantInstitutionSuspended = async (tx: Database, institutionId: string): Promise<void> => {
  await tx
    .update(schema.institutions)
    .set({ suspendedAt: new Date() })
    .where(eq(schema.institutions.id, institutionId));
};

// Planted directly: a stand-in for a staff suspension of the account, which this file does not drive.
const plantAccountSuspended = async (tx: Database, userId: string): Promise<void> => {
  await tx.update(schema.users).set({ suspendedAt: new Date() }).where(eq(schema.users.id, userId));
};

// Planted directly: a stand-in for a trust the account gained after its press, such as a confirmed Email organisasi.
const plantTrusted = async (tx: Database, userId: string): Promise<void> => {
  await tx
    .update(schema.users)
    .set({ recruiterVerificationTier: "elevated" })
    .where(eq(schema.users.id, userId));
};

// Planted directly: audit rows that an earlier and a later transaction write. Every row one rolled
// back test writes carries the same now(), so only planted times can order the removal read.
const plantAuditRow = async (
  tx: Database,
  actorUserId: string,
  targetUserId: string,
  eventType: string,
  reason: string,
  createdAt: Date,
): Promise<void> => {
  await tx
    .insert(schema.platformOpsAuditLogs)
    .values({ actorUserId, targetUserId, eventType, reason, createdAt });
};

// Planted directly: a host check sent days ago, which no path back-dates.
const plantSubmittedDaysAgo = async (
  tx: Database,
  checkId: string,
  days: number,
): Promise<void> => {
  await tx
    .update(schema.recruiterVerificationSubmissions)
    .set({ submittedAt: new Date(Date.now() - days * DAY) })
    .where(eq(schema.recruiterVerificationSubmissions.id, checkId));
};

const hostCheckRowOf = async (tx: Database, id: string) => {
  const [row] = await tx
    .select({
      status: schema.recruiterVerificationSubmissions.status,
      rejectionReason: schema.recruiterVerificationSubmissions.rejectionReason,
      guidelineItem: schema.recruiterVerificationSubmissions.guidelineItem,
      resubmissionAllowed: schema.recruiterVerificationSubmissions.resubmissionAllowed,
      reviewedAt: schema.recruiterVerificationSubmissions.reviewedAt,
      reviewerUserId: schema.recruiterVerificationSubmissions.reviewerUserId,
    })
    .from(schema.recruiterVerificationSubmissions)
    .where(eq(schema.recruiterVerificationSubmissions.id, id));
  if (!row) throw new Error("No host check row");
  return row;
};

const trustRemovedAtOf = async (tx: Database, userId: string) => {
  const [row] = await tx
    .select({ hostTrustRemovedAt: schema.users.hostTrustRemovedAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  if (!row) throw new Error("No user row");
  return row.hostTrustRemovedAt;
};

// Planted directly: the committed records of the local database, written under another key or by a
// hand test, are removed inside the rolled-back transaction so they cannot change an answer.
const clearRecordsInsideRollback = async (tx: Database): Promise<void> => {
  await tx.delete(schema.hostTrustRemovals);
};

const recordsOf = (tx: Database, userId: string) =>
  tx.select().from(schema.hostTrustRemovals).where(eq(schema.hostTrustRemovals.userId, userId));

const competitionSlugOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select({ slug: schema.competitions.slug })
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row.slug;
};

const institutionNameOf = async (tx: Database, institutionId: string) => {
  const [row] = await tx
    .select({ displayName: schema.institutions.displayName })
    .from(schema.institutions)
    .where(eq(schema.institutions.id, institutionId));
  if (!row) throw new Error("No institution row");
  return row.displayName;
};

const auditRowsOf = (tx: Database, userId: string) =>
  tx
    .select({
      actorUserId: schema.platformOpsAuditLogs.actorUserId,
      eventType: schema.platformOpsAuditLogs.eventType,
      reason: schema.platformOpsAuditLogs.reason,
      metadata: schema.platformOpsAuditLogs.metadata,
    })
    .from(schema.platformOpsAuditLogs)
    .where(eq(schema.platformOpsAuditLogs.targetUserId, userId));

const inboxOf = (tx: Database, userId: string) =>
  tx
    .select({ title: schema.notifications.title, body: schema.notifications.body })
    .from(schema.notifications)
    .where(eq(schema.notifications.userId, userId));

const createIncompleteDraft = async (
  tx: Database,
  authorId: string,
  institutionSlug: string,
  title: string,
): Promise<string> => {
  const draft = await createCompetitionDraft(
    authorId,
    {
      institutionSlug,
      title,
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["hackathon"],
    },
    tx,
  );
  return draft.id;
};

// Planted directly: a stand-in for an invitation the person took up, which this file does not drive.
const plantMembership = async (
  tx: Database,
  institutionId: string,
  userId: string,
  membershipRole: "institution_staff" | "institution_member",
): Promise<void> => {
  await tx.insert(schema.institutionMemberships).values({
    institutionId,
    userId,
    membershipRole,
    status: "active",
  });
};

const membershipIdOf = async (
  tx: Database,
  institutionId: string,
  userId: string,
): Promise<string> => {
  const [row] = await tx
    .select({ id: schema.institutionMemberships.id })
    .from(schema.institutionMemberships)
    .where(
      and(
        eq(schema.institutionMemberships.institutionId, institutionId),
        eq(schema.institutionMemberships.userId, userId),
      ),
    );
  if (!row) throw new Error("No membership row");
  return row.id;
};

// Planted directly: a stand-in for an account de-identification, which this file does not drive.
const plantAccountDeactivated = async (tx: Database, userId: string): Promise<void> => {
  await tx.update(schema.users).set({ status: "deactivated" }).where(eq(schema.users.id, userId));
};

const openCheckIn = async (
  tx: Database,
  host: string,
  workspace: Workspace,
  title: string,
): Promise<{ workspace: Workspace; draft: string; checkId: string }> => {
  const draft = await createPublishableDraft(tx, host, workspace.slug, title);
  const pressed = await pressOn(tx, host, workspace, draft);
  if (pressed.status !== 202 || pressed.body.hostCheck === undefined) {
    throw new Error("the press opened no host check");
  }
  return { workspace, draft, checkId: pressed.body.hostCheck.id };
};

const openCheckBy = async (
  tx: Database,
  host: string,
  title: string,
): Promise<{ workspace: Workspace; draft: string; checkId: string }> => {
  const workspace = await ownWorkspace(tx, host);
  return openCheckIn(tx, host, workspace, title);
};

type DecisionBody = {
  hostCheck?: { id: string; userId: string; status: string; published: boolean };
  error?: { code: string };
};

const decideThroughRoute = async (
  tx: Database,
  staffUserId: string,
  checkId: string,
  body: unknown,
): Promise<{ status: number; body: DecisionBody }> => {
  routeState.transaction = tx;
  routeState.actorUserId = staffUserId;
  const request = new Request(`http://localhost/api/platform-ops/host-checks/${checkId}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  const response = await decideRoute(request, { params: Promise.resolve({ checkId }) });
  const parsed = (await response.json()) as DecisionBody;
  return { status: response.status, body: parsed };
};

const raiseThroughRoute = async (
  tx: Database,
  staffUserId: string,
  accountId: string,
): Promise<{ status: number; body: unknown }> => {
  routeState.transaction = tx;
  routeState.actorUserId = staffUserId;
  const request = new Request(
    `http://localhost/api/platform-ops/accounts/${accountId}/recruiter-tier`,
    {
      method: "PATCH",
      body: JSON.stringify({ tier: "elevated" }),
    },
  );
  const response = await raiseRoute(request, { params: Promise.resolve({ accountId }) });
  const parsed: unknown = await response.json();
  return { status: response.status, body: parsed };
};

const runApprovalJob = (payload: unknown) =>
  processRecruiterVerificationApprovedJob({
    id: "job_approval",
    data: payload,
  } as unknown as RecruiterVerificationApprovedJob);

const runTurnDownJob = (payload: unknown) =>
  processRecruiterVerificationRejectedJob({
    id: "job_turn_down",
    data: payload,
  } as unknown as RecruiterVerificationRejectedJob);

// A database that runs `save` once its first transaction has ended, as a save from another request
// would between a decision and the publish that follows it.
const withSaveAfterFirstTransaction = (tx: Database, save: () => Promise<void>): Database => {
  let hasSaved = false;
  return new Proxy(tx, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      if (property !== "transaction") return value.bind(target);
      return async (...args: unknown[]) => {
        const result: unknown = await Reflect.apply(value, target, args);
        if (hasSaved) return result;
        hasSaved = true;
        await save();
        return result;
      };
    },
  });
};

const UNTRUSTED_HOST_ADDRESS = "rina.free@gmail.com";
const SECOND_UNTRUSTED_HOST_ADDRESS = "sari.free@gmail.com";
const OPERATOR_ADDRESS = "ops.staf@acme.example";
const OTHER_ADDRESS = "dina@example.test";
const OWNER_ADDRESS = "budi.host@acme.example";
const NOTE = "Nomor kontak tidak aktif.";
const TURN_DOWN = { decision: "turn_down", guidelineItem: "kontak-nyata", note: NOTE };
const APPROVE = { decision: "approve" };
const KONTAK_TEXT = "Penyelenggara mencantumkan kontak yang benar-benar bisa dihubungi peserta.";
const FALLBACK_BODY = "Akun Anda kini tepercaya. Lomba yang Anda terbitkan langsung tayang.";
const RAISE_FALLBACK_BODY = "Anda sekarang dapat menerbitkan lomba dari dasbor penyelenggara.";

describe.skipIf(skipWithoutDatabase)("the staff decision on a host check (rolled back)", () => {
  it("approves a host check the press opened, publishes its draft as the host and trusts the host", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const { workspace, draft, checkId } = await openCheckBy(tx, host, FIRST_TITLE);
      const owner = await signUpHost(tx, OWNER_ADDRESS);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const ownerDraft = await createPublishableDraft(tx, owner, ownerWorkspace.slug, SECOND_TITLE);
      const other = await signUpParticipant(tx, OTHER_ADDRESS);
      const otherCheck = await plantOpenCheck(tx, other, ownerDraft);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const answered = await decideThroughRoute(tx, operator, checkId, APPROVE);

      expect(answered.status).toBe(200);
      expect(answered.body).toEqual({
        hostCheck: { id: checkId, userId: host, status: "approved", published: true },
      });
      expect(await competitionStatusOf(tx, draft)).toBe("published");
      expect(await tierOf(tx, host)).toBe("elevated");
      expect(await hostCheckRowOf(tx, checkId)).toEqual({
        status: "approved",
        rejectionReason: null,
        guidelineItem: null,
        resubmissionAllowed: true,
        reviewedAt: expect.any(Date),
        reviewerUserId: operator,
      });
      expect((await hostCheckRowOf(tx, otherCheck)).status).toBe("pending_review");
      expect(
        (await auditRowsOf(tx, host)).filter((row) => row.eventType === "host_check.approved"),
      ).toEqual([
        {
          actorUserId: operator,
          eventType: "host_check.approved",
          reason: null,
          metadata: { checkId, competitionId: draft, clearedTrustRemoval: false },
        },
      ]);
      expect(
        (await auditRowsOf(tx, host)).filter(
          (row) => row.eventType === "host_check.approval_publish",
        ),
      ).toEqual([
        {
          actorUserId: operator,
          eventType: "host_check.approval_publish",
          reason: null,
          metadata: {
            checkId,
            competitionId: draft,
            targetInstitutionId: workspace.institutionId,
            published: true,
            consentCarried: false,
          },
        },
      ]);
      expect(mocks.enqueueApproved).toHaveBeenCalledWith({
        userId: host,
        competitionId: draft,
        epoch: expect.any(Number),
      });

      await runApprovalJob(mocks.enqueueApproved.mock.calls[0]![0]);

      expect(await inboxOf(tx, host)).toEqual([
        {
          title: "Lomba Anda lolos pemeriksaan",
          body: 'Akun Anda kini tepercaya dan "Lomba Esai Nasional" sudah tayang.',
        },
      ]);
      expect(mocks.sendApprovedEmail).toHaveBeenCalledWith({
        toEmail: UNTRUSTED_HOST_ADDRESS,
        recipientId: host,
        title: "Lomba Anda lolos pemeriksaan",
        body: 'Akun Anda kini tepercaya dan "Lomba Esai Nasional" sudah tayang.',
        path: `/competitions/${workspace.slug}/${await competitionSlugOf(tx, draft)}`,
        language: "id",
      });
    });
  });

  it("turns a host check down with a guideline item and a note, and leaves the draft and the tier", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const { draft, checkId } = await openCheckBy(tx, host, FIRST_TITLE);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const answered = await decideThroughRoute(tx, operator, checkId, {
        decision: "turn_down",
        guidelineItem: "kontak-nyata",
        note: "  Nomor kontak tidak aktif.  ",
      });

      expect(answered.status).toBe(200);
      expect(answered.body).toEqual({
        hostCheck: { id: checkId, userId: host, status: "rejected", published: false },
      });
      expect(await hostCheckRowOf(tx, checkId)).toEqual({
        status: "rejected",
        rejectionReason: NOTE,
        guidelineItem: "kontak-nyata",
        resubmissionAllowed: false,
        reviewedAt: expect.any(Date),
        reviewerUserId: operator,
      });
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await tierOf(tx, host)).toBe("minimal");
      expect(await auditRowsOf(tx, host)).toEqual([
        {
          actorUserId: operator,
          eventType: "host_check.turned_down",
          reason: NOTE,
          metadata: { checkId, competitionId: draft, guidelineItem: "kontak-nyata" },
        },
      ]);
      expect(mocks.enqueueRejected).toHaveBeenCalledWith({
        submissionId: checkId,
        userId: host,
        rejectionReason: NOTE,
        resubmissionAllowed: false,
        guidelineItem: "kontak-nyata",
        epoch: expect.any(Number),
      });
      expect(await resolveCompetitionPublishReadiness(host, draft, tx)).toEqual({
        canPublish: true,
        blockers: [],
        hostCheck: { state: "turned_down", guidelineItem: "kontak-nyata", note: NOTE },
      });

      await runTurnDownJob(mocks.enqueueRejected.mock.calls[0]![0]);

      expect(await inboxOf(tx, host)).toEqual([
        {
          title: "Lomba Anda belum dapat tayang",
          body: `Pedoman: ${KONTAK_TEXT} Catatan staf: ${NOTE} Perbaiki draf, lalu kirim lagi di langkah Tinjau dan terbitkan.`,
        },
      ]);
      expect(mocks.sendRejectedEmail).toHaveBeenCalledWith({
        toEmail: UNTRUSTED_HOST_ADDRESS,
        recipientId: host,
        rejectionReason: NOTE,
        resubmissionAllowed: false,
        hostCheckTurnDown: {
          title: "Lomba Anda belum dapat tayang",
          body: `Pedoman: ${KONTAK_TEXT} Catatan staf: ${NOTE} Perbaiki draf, lalu kirim lagi di langkah Tinjau dan terbitkan.`,
        },
        language: "id",
      });
    });
  });

  it("refuses a turn-down without a known guideline item or a note and changes nothing", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const { checkId } = await openCheckBy(tx, host, FIRST_TITLE);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);
      const refusedBodies = [
        { body: { decision: "turn_down", note: NOTE }, code: "host_check_guideline_required" },
        {
          body: { decision: "turn_down", guidelineItem: "bukan-pedoman", note: NOTE },
          code: "host_check_guideline_unknown",
        },
        {
          body: { decision: "turn_down", guidelineItem: "kontak-nyata", note: "   " },
          code: "host_check_note_required",
        },
        {
          body: { decision: "turn_down", guidelineItem: "kontak-nyata", note: "a".repeat(1001) },
          code: "host_check_note_required",
        },
      ];

      for (const { body, code } of refusedBodies) {
        const refused = await decideThroughRoute(tx, operator, checkId, body);
        expect(refused.status).toBe(400);
        expect(refused.body.error?.code).toBe(code);
      }

      expect((await hostCheckRowOf(tx, checkId)).status).toBe("pending_review");
      expect(await auditRowsOf(tx, host)).toEqual([]);
      expect(mocks.enqueueRejected).not.toHaveBeenCalled();
    });
  });

  it("refuses a decision by an account that is not platform_ops and by the host's own operator account, and changes nothing", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const { draft, checkId } = await openCheckBy(tx, host, FIRST_TITLE);
      const other = await signUpParticipant(tx, OTHER_ADDRESS);

      const byParticipant = await decideThroughRoute(tx, other, checkId, APPROVE);

      expect(byParticipant.status).toBe(403);
      expect(byParticipant.body.error?.code).toBe("operator_actor_not_platform_ops");

      // Planted directly: a stand-in for the operator promotion of the host itself.
      await tx.update(schema.users).set({ role: "platform_ops" }).where(eq(schema.users.id, host));

      const bySelf = await decideThroughRoute(tx, host, checkId, APPROVE);

      expect(bySelf.status).toBe(403);
      expect(bySelf.body.error?.code).toBe("operator_actor_is_target");
      expect((await hostCheckRowOf(tx, checkId)).status).toBe("pending_review");
      expect(await tierOf(tx, host)).toBe("minimal");
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await auditRowsOf(tx, host)).toEqual([]);
      expect(mocks.enqueueApproved).not.toHaveBeenCalled();
    });
  });

  it("refuses a second decision on a host check that staff already closed, and keeps the first", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const { checkId } = await openCheckBy(tx, host, FIRST_TITLE);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const first = await decideThroughRoute(tx, operator, checkId, APPROVE);
      expect(first.status).toBe(200);

      const second = await decideThroughRoute(tx, operator, checkId, TURN_DOWN);

      expect(second.status).toBe(409);
      expect(second.body.error?.code).toBe("host_check_already_decided");
      expect((await hostCheckRowOf(tx, checkId)).status).toBe("approved");
      expect(await tierOf(tx, host)).toBe("elevated");
      expect((await auditRowsOf(tx, host)).map((row) => row.eventType).sort()).toEqual([
        "host_check.approval_publish",
        "host_check.approved",
      ]);
      expect(mocks.enqueueRejected).not.toHaveBeenCalled();
    });
  });

  it("answers not found for an open host request without a draft and for an unknown id", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const legacyId = await plantOpenRequestWithoutDraft(tx, host);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const byLegacy = await decideThroughRoute(tx, operator, legacyId, APPROVE);

      expect(byLegacy.status).toBe(404);
      expect(byLegacy.body.error?.code).toBe("host_check_not_found");
      expect((await hostCheckRowOf(tx, legacyId)).status).toBe("pending_review");
      expect(await tierOf(tx, host)).toBe("minimal");

      const owner = await signUpHost(tx, OWNER_ADDRESS);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const ownerDraft = await createPublishableDraft(tx, owner, ownerWorkspace.slug, SECOND_TITLE);
      const other = await signUpParticipant(tx, OTHER_ADDRESS);
      await plantOpenCheck(tx, other, ownerDraft);

      const byUnknown = await decideThroughRoute(tx, operator, randomUUID(), APPROVE);

      expect(byUnknown.status).toBe(404);

      const byMalformed = await decideThroughRoute(tx, operator, "not-a-uuid", APPROVE);

      expect(byMalformed.status).toBe(404);
      expect(byMalformed.body.error?.code).toBe("host_check_not_found");
    });
  });

  it("answers not found for the host check of an account whose email is unconfirmed, and leaves it out of the queue", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const { checkId } = await openCheckBy(tx, host, FIRST_TITLE);
      await plantEmailUnconfirmed(tx, host);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const answered = await decideThroughRoute(tx, operator, checkId, APPROVE);

      expect(answered.status).toBe(404);
      expect(answered.body.error?.code).toBe("host_check_not_found");
      expect((await hostCheckRowOf(tx, checkId)).status).toBe("pending_review");
      expect((await listHostChecks(tx)).filter((entry) => entry.host.userId === host)).toEqual([]);
    });
  });

  it("keeps the account trusted and the draft a draft when the approval's publish is refused, and the notice says to publish", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const { workspace, draft, checkId } = await openCheckBy(tx, host, FIRST_TITLE);
      await plantInstitutionSuspended(tx, workspace.institutionId);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const answered = await decideThroughRoute(tx, operator, checkId, APPROVE);

      expect(answered.status).toBe(200);
      expect(answered.body).toEqual({
        hostCheck: { id: checkId, userId: host, status: "approved", published: false },
      });
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await tierOf(tx, host)).toBe("elevated");
      expect(
        (await auditRowsOf(tx, host)).filter(
          (row) => row.eventType === "host_check.approval_publish",
        ),
      ).toEqual([
        {
          actorUserId: operator,
          eventType: "host_check.approval_publish",
          reason: null,
          metadata: {
            checkId,
            competitionId: draft,
            targetInstitutionId: workspace.institutionId,
            published: false,
            consentCarried: false,
          },
        },
      ]);

      await runApprovalJob(mocks.enqueueApproved.mock.calls[0]![0]);

      expect(await inboxOf(tx, host)).toEqual([
        {
          title: "Lomba Anda lolos pemeriksaan",
          body: 'Akun Anda kini tepercaya. Buka draf "Lomba Esai Nasional" lalu tekan Terbitkan.',
        },
      ]);
    });
  });

  it("a save between the approval and its publish leaves the draft a draft", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const { workspace, draft, checkId } = await openCheckBy(tx, host, FIRST_TITLE);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);
      const saves: number[] = [];
      const savingTx = withSaveAfterFirstTransaction(tx, async () => {
        saves.push(1);
        await updateCompetitionDraft(host, draft, { description: "Diubah setelah lolos." }, tx);
      });

      const decided = await decideHostCheck(operator, checkId, { decision: "approve" }, savingTx);

      expect(saves).toHaveLength(1);
      expect(decided).toEqual({ id: checkId, userId: host, status: "approved", published: false });
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(
        (await auditRowsOf(tx, host)).filter(
          (row) => row.eventType === "host_check.approval_publish",
        ),
      ).toEqual([
        {
          actorUserId: operator,
          eventType: "host_check.approval_publish",
          reason: null,
          metadata: {
            checkId,
            competitionId: draft,
            targetInstitutionId: workspace.institutionId,
            published: false,
            consentCarried: false,
          },
        },
      ]);
      expect(mocks.enqueueApproved).toHaveBeenCalledTimes(1);

      await runApprovalJob(mocks.enqueueApproved.mock.calls[0]![0]);

      expect(await inboxOf(tx, host)).toEqual([
        {
          title: "Lomba Anda lolos pemeriksaan",
          body: 'Akun Anda kini tepercaya. Buka draf "Lomba Esai Nasional" lalu tekan Terbitkan.',
        },
      ]);
    });
  });

  it("publishes nothing for a host suspended while the check was open, and leaves the account trusted", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const { draft, checkId } = await openCheckBy(tx, host, FIRST_TITLE);
      await plantAccountSuspended(tx, host);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const answered = await decideThroughRoute(tx, operator, checkId, APPROVE);

      expect(answered.status).toBe(200);
      expect(answered.body.hostCheck?.published).toBe(false);
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await tierOf(tx, host)).toBe("elevated");
    });
  });

  it("clears a trust removal and closes the open host check as approved when staff raise the host, without publishing", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const hostWorkspace = await ownWorkspace(tx, host);
      await plantTrustRemoval(tx, host);
      const {
        workspace,
        draft,
        checkId: firstCheck,
      } = await openCheckIn(tx, host, hostWorkspace, FIRST_TITLE);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);
      const turnedDown = await decideThroughRoute(tx, operator, firstCheck, TURN_DOWN);
      expect(turnedDown.status).toBe(200);
      const pressedAgain = await pressOn(tx, host, workspace, draft);
      expect(pressedAgain.status).toBe(202);
      const secondCheck = pressedAgain.body.hostCheck!.id;
      const owner = await signUpHost(tx, OWNER_ADDRESS);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const ownerDraft = await createPublishableDraft(tx, owner, ownerWorkspace.slug, SECOND_TITLE);
      const other = await signUpParticipant(tx, OTHER_ADDRESS);
      const otherCheck = await plantOpenCheck(tx, other, ownerDraft);

      const raised = await raiseThroughRoute(tx, operator, host);

      expect(raised.status).toBe(200);
      expect(raised.body).toEqual({ accountId: host, tier: "elevated", changed: true });
      expect(await tierOf(tx, host)).toBe("elevated");
      expect(await trustRemovedAtOf(tx, host)).toBeNull();
      expect(await hostCheckRowOf(tx, secondCheck)).toEqual({
        status: "approved",
        rejectionReason: null,
        guidelineItem: null,
        resubmissionAllowed: true,
        reviewedAt: expect.any(Date),
        reviewerUserId: operator,
      });
      expect((await hostCheckRowOf(tx, firstCheck)).status).toBe("rejected");
      expect((await hostCheckRowOf(tx, otherCheck)).status).toBe("pending_review");
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(
        (await auditRowsOf(tx, host)).filter((row) => row.eventType === "recruiter_tier.elevated"),
      ).toEqual([
        {
          actorUserId: operator,
          eventType: "recruiter_tier.elevated",
          reason: null,
          metadata: {
            from: "minimal",
            to: "elevated",
            clearedTrustRemoval: true,
            closedHostCheckId: secondCheck,
          },
        },
      ]);
      expect(mocks.enqueueApproved).toHaveBeenCalledWith({
        userId: host,
        epoch: expect.any(Number),
      });
    });
  });

  it("leaves the open host check of a host that is already trusted open when staff raise it", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const { checkId } = await openCheckBy(tx, host, FIRST_TITLE);
      await plantTrusted(tx, host);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const raised = await raiseThroughRoute(tx, operator, host);

      expect(raised.status).toBe(200);
      expect(raised.body).toEqual({ accountId: host, tier: "elevated", changed: false });
      expect((await hostCheckRowOf(tx, checkId)).status).toBe("pending_review");
    });
  });

  it("leaves an open host request without a draft to the next press when staff raise the account", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const legacyId = await plantOpenRequestWithoutDraft(tx, host);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const raised = await raiseThroughRoute(tx, operator, host);

      expect(raised.status).toBe(200);
      expect((await hostCheckRowOf(tx, legacyId)).status).toBe("pending_review");
      expect(await tierOf(tx, host)).toBe("elevated");
    });
  });

  it("clears a trust removal when staff approve the host check of a removed host", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const hostWorkspace = await ownWorkspace(tx, host);
      await plantTrustRemoval(tx, host);
      const { draft, checkId } = await openCheckIn(tx, host, hostWorkspace, FIRST_TITLE);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const answered = await decideThroughRoute(tx, operator, checkId, APPROVE);

      expect(answered.body.hostCheck?.published).toBe(true);
      expect(await competitionStatusOf(tx, draft)).toBe("published");
      expect(await tierOf(tx, host)).toBe("elevated");
      expect(await trustRemovedAtOf(tx, host)).toBeNull();
    });
  });

  it("deletes the trust removal record when staff raise a removed host, so an account with its sign-up phone no longer matches", async () => {
    await inRollback(async (tx) => {
      await clearRecordsInsideRollback(tx);
      const removedHost = await signUpHost(tx, OWNER_ADDRESS);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);
      await removeHostTrust(operator, removedHost, "Hadiah tidak sesuai.", tx);
      const newcomer = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const removedAt = await trustRemovedAtOf(tx, removedHost);
      expect(await recordsOf(tx, removedHost)).toHaveLength(1);
      expect(await findRemovedHostMatch(tx, newcomer)).toEqual({ matchedBy: ["phone"], removedAt });

      const raised = await raiseThroughRoute(tx, operator, removedHost);

      expect(raised.status).toBe(200);
      expect(raised.body).toEqual({ accountId: removedHost, tier: "elevated", changed: true });
      expect(await recordsOf(tx, removedHost)).toEqual([]);
      expect(await findRemovedHostMatch(tx, newcomer)).toBeNull();
    });
  });

  it("deletes the trust removal record when staff approve the host check of a removed host, so an account with its sign-up phone no longer matches", async () => {
    await inRollback(async (tx) => {
      await clearRecordsInsideRollback(tx);
      const removedHost = await signUpHost(tx, OWNER_ADDRESS);
      const removedHostWorkspace = await ownWorkspace(tx, removedHost);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);
      await removeHostTrust(operator, removedHost, "Hadiah tidak sesuai.", tx);
      const newcomer = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const removedAt = await trustRemovedAtOf(tx, removedHost);
      const { checkId } = await openCheckIn(tx, removedHost, removedHostWorkspace, FIRST_TITLE);
      expect(await recordsOf(tx, removedHost)).toHaveLength(1);
      expect(await findRemovedHostMatch(tx, newcomer)).toEqual({ matchedBy: ["phone"], removedAt });

      const answered = await decideThroughRoute(tx, operator, checkId, APPROVE);

      expect(answered.status).toBe(200);
      expect(answered.body.hostCheck?.status).toBe("approved");
      expect(await tierOf(tx, removedHost)).toBe("elevated");
      expect(await recordsOf(tx, removedHost)).toEqual([]);
      expect(await findRemovedHostMatch(tx, newcomer)).toBeNull();
    });
  });

  it("keeps the trust removal record when staff turn down the host check of a removed host", async () => {
    await inRollback(async (tx) => {
      await clearRecordsInsideRollback(tx);
      const removedHost = await signUpHost(tx, OWNER_ADDRESS);
      const removedHostWorkspace = await ownWorkspace(tx, removedHost);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);
      await removeHostTrust(operator, removedHost, "Hadiah tidak sesuai.", tx);
      const newcomer = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const removedAt = await trustRemovedAtOf(tx, removedHost);
      const { checkId } = await openCheckIn(tx, removedHost, removedHostWorkspace, FIRST_TITLE);
      expect(await recordsOf(tx, removedHost)).toHaveLength(1);
      expect(await findRemovedHostMatch(tx, newcomer)).toEqual({ matchedBy: ["phone"], removedAt });

      const answered = await decideThroughRoute(tx, operator, checkId, TURN_DOWN);

      expect(answered.status).toBe(200);
      expect(answered.body.hostCheck?.status).toBe("rejected");
      expect(await tierOf(tx, removedHost)).toBe("minimal");
      expect(await recordsOf(tx, removedHost)).toHaveLength(1);
      expect(await findRemovedHostMatch(tx, newcomer)).toEqual({ matchedBy: ["phone"], removedAt });
    });
  });

  it("records in the approval's audit row that it cleared the host's trust removal and deleted its record", async () => {
    await inRollback(async (tx) => {
      await clearRecordsInsideRollback(tx);
      const removedHost = await signUpHost(tx, OWNER_ADDRESS);
      const removedHostWorkspace = await ownWorkspace(tx, removedHost);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);
      await removeHostTrust(operator, removedHost, "Hadiah tidak sesuai.", tx);
      const { draft, checkId } = await openCheckIn(
        tx,
        removedHost,
        removedHostWorkspace,
        FIRST_TITLE,
      );
      expect(await recordsOf(tx, removedHost)).toHaveLength(1);

      const answered = await decideThroughRoute(tx, operator, checkId, APPROVE);

      expect(answered.status).toBe(200);
      expect(
        (await auditRowsOf(tx, removedHost)).filter(
          (row) => row.eventType === "host_check.approved",
        ),
      ).toEqual([
        {
          actorUserId: operator,
          eventType: "host_check.approved",
          reason: null,
          metadata: { checkId, competitionId: draft, clearedTrustRemoval: true },
        },
      ]);
      expect(await recordsOf(tx, removedHost)).toEqual([]);
      expect(await trustRemovedAtOf(tx, removedHost)).toBeNull();
    });
  });

  it("lists open host checks on live drafts oldest first, with the host, the draft and only the staff turn-downs before", async () => {
    await inRollback(async (tx) => {
      const hostA = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspaceA = await ownWorkspace(tx, hostA);
      const goneDraft = await createPublishableDraft(
        tx,
        hostA,
        workspaceA.slug,
        "Lomba Fotografi Alam",
      );
      const goneSent = await pressOn(tx, hostA, workspaceA, goneDraft);
      expect(goneSent.status).toBe(202);
      await softDeleteCompetitionDraft(hostA, goneDraft, tx);
      const draftA = await createPublishableDraft(tx, hostA, workspaceA.slug, FIRST_TITLE);
      const firstSent = await pressOn(tx, hostA, workspaceA, draftA);
      expect(firstSent.status).toBe(202);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);
      const turnedDown = await decideThroughRoute(
        tx,
        operator,
        firstSent.body.hostCheck!.id,
        TURN_DOWN,
      );
      expect(turnedDown.status).toBe(200);
      const secondSent = await pressOn(tx, hostA, workspaceA, draftA);
      expect(secondSent.status).toBe(202);
      const checkA = secondSent.body.hostCheck!.id;
      await plantSubmittedDaysAgo(tx, checkA, 8);
      const hostB = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const { draft: draftB, checkId: checkB } = await openCheckBy(tx, hostB, SECOND_TITLE);
      const legacy = await signUpParticipant(tx, OTHER_ADDRESS);
      await plantOpenRequestWithoutDraft(tx, legacy);

      const mine = (await listHostChecks(tx)).filter((entry) =>
        [hostA, hostB, legacy].includes(entry.host.userId),
      );

      expect(mine.map((entry) => entry.id)).toEqual([checkA, checkB]);
      expect(mine[0]).toEqual({
        id: checkA,
        submittedAt: expect.any(Date),
        overdue: true,
        host: {
          userId: hostA,
          fullName: "Rina Pratama",
          mobileNumber: "0812345678",
          email: UNTRUSTED_HOST_ADDRESS,
          trustRemovedAt: null,
          trustRemovalReason: null,
        },
        draft: {
          competitionId: draftA,
          title: FIRST_TITLE,
          slug: await competitionSlugOf(tx, draftA),
          description: "Deskripsi lomba untuk pengujian.",
          cabang: [
            {
              title: FIRST_TITLE,
              mode: "individual",
              topics: ["hackathon"],
              description: null,
              feeWaves: [],
            },
          ],
          images: [],
          contacts: [
            {
              id: expect.any(String),
              name: "Panitia Uji",
              phone: "6281234567890",
              roleLabel: "Panitia",
            },
          ],
          prizes: [],
          requiredDocuments: [],
          stages: [],
          location: "online",
          locationCity: null,
          eligibilityNote: null,
          guidebookUrl: null,
          registrationStartAt: expect.any(Date),
          registrationEndAt: expect.any(Date),
          eventStartAt: expect.any(Date),
          eventEndAt: expect.any(Date),
          resultAnnouncementAt: expect.any(Date),
          institutionName: await institutionNameOf(tx, workspaceA.institutionId),
        },
        earlierTurnDowns: [
          { reviewedAt: expect.any(Date), guidelineItem: "kontak-nyata", note: NOTE },
        ],
        removedHostMatch: null,
      });
      expect(mine[1]?.overdue).toBe(false);
      expect(mine[1]?.earlierTurnDowns).toEqual([]);

      await softDeleteCompetitionDraft(hostB, draftB, tx);

      expect(
        (await listHostChecks(tx))
          .filter((entry) => [hostA, hostB].includes(entry.host.userId))
          .map((entry) => entry.id),
      ).toEqual([checkA]);
    });
  });

  it("reads one page of the queue in the order of the whole queue, with the count of open checks", async () => {
    await inRollback(async (tx) => {
      const hostA = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await openCheckBy(tx, hostA, FIRST_TITLE);
      const hostB = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      await openCheckBy(tx, hostB, SECOND_TITLE);

      const whole = (await listHostChecks(tx)).map((entry) => entry.id);
      const firstPage = await listHostChecksPage(1, tx);
      const pageAfterLast = await listHostChecksPage(Math.ceil(whole.length / 20) + 1, tx);

      expect({
        firstPage: firstPage.hostChecks.map((entry) => entry.id),
        total: firstPage.total,
        pageAfterLast: pageAfterLast.hostChecks,
      }).toEqual({ firstPage: whole.slice(0, 20), total: whole.length, pageAfterLast: [] });
    });
  });

  it("reads one page of the queue with the number of rows asked for, and the count of open checks is unchanged", async () => {
    await inRollback(async (tx) => {
      const hostA = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await openCheckBy(tx, hostA, FIRST_TITLE);
      const hostB = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      await openCheckBy(tx, hostB, SECOND_TITLE);

      const whole = (await listHostChecks(tx)).map((entry) => entry.id);
      const firstPage = await listHostChecksPage(1, tx, 1);
      const secondPage = await listHostChecksPage(2, tx, 1);

      expect(whole.length).toBeGreaterThanOrEqual(2);
      expect({
        firstPage: firstPage.hostChecks.map((entry) => entry.id),
        secondPage: secondPage.hostChecks.map((entry) => entry.id),
        totals: [firstPage.total, secondPage.total],
      }).toEqual({
        firstPage: whole.slice(0, 1),
        secondPage: whole.slice(1, 2),
        totals: [whole.length, whole.length],
      });
    });
  });

  it("shows staff the prizes and the documents the draft asks, as the editor saved them", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);
      const [cabang] = await loadHostedCategories(tx, draft);
      await setCompetitionPrizesForEditor(
        host,
        draft,
        {
          categoryId: cabang!.id,
          prizes: [
            {
              rankLabel: "Juara 1",
              title: "Uang pembinaan",
              cashAmount: 1500000,
              isCertificate: true,
            },
          ],
        },
        tx,
      );
      await setCompetitionRequiredDocumentsForEditor(
        host,
        draft,
        { documents: [{ title: "Kartu pelajar", note: "Masih berlaku", scope: "each_member" }] },
        tx,
      );
      const pressed = await pressOn(tx, host, workspace, draft);
      expect(pressed.status).toBe(202);

      const entry = (await listHostChecks(tx)).find((check) => check.host.userId === host);

      expect({
        prizes: entry?.draft.prizes,
        requiredDocuments: entry?.draft.requiredDocuments,
      }).toEqual({
        prizes: [
          {
            cabangTitle: FIRST_TITLE,
            rankLabel: "Juara 1",
            title: "Uang pembinaan",
            cashAmount: 1500000,
            isCertificate: true,
            description: null,
          },
        ],
        requiredDocuments: [
          { title: "Kartu pelajar", note: "Masih berlaku", scope: "each_member" },
        ],
      });
    });
  });

  it("shows staff every value of the draft that goes public", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);
      const [first] = await loadHostedCategories(tx, draft);
      await setHostedCategoriesForEditor(
        host,
        draft,
        { categories: [{ ...first!, description: "Babak umum.\nTerbuka untuk semua." }] },
        tx,
      );
      await setCompetitionEligibilityForEditor(
        host,
        draft,
        { audience: ["umum"], eligibilityNote: "Warga Indonesia.\nUsia bebas." },
        tx,
      );
      await updateCompetitionDraft(
        host,
        draft,
        {
          location: "offline",
          locationCity: "Bandung",
          guidebookUrl: "https://files.example.test/panduan.pdf",
        },
        tx,
      );
      // A stage date must fall between the registration close and the event end of the draft.
      const stageStart = new Date(Date.now() + 20 * DAY);
      const stageEnd = new Date(Date.now() + 21 * DAY);
      await setCompetitionRoundsForEditor(
        host,
        draft,
        {
          seenEditedAt: null,
          rounds: [
            {
              title: "Penyisihan",
              description: "Kirim esai.",
              startsAt: stageStart.toISOString(),
              endsAt: stageEnd.toISOString(),
              platformLabel: "Daring",
            },
            {
              title: "Final",
              description: null,
              startsAt: null,
              endsAt: null,
              platformLabel: null,
            },
          ],
        },
        tx,
      );
      const pressed = await pressOn(tx, host, workspace, draft);
      expect(pressed.status).toBe(202);
      const [cabang] = await loadHostedCategories(tx, draft);
      // Planted directly: a paid wave needs a verified workspace with payment instructions and a fee rule in force, and a paid press a name check; the queue reads only the cabang rows.
      await tx.insert(schema.competitionCategoryFeeWaves).values([
        { categoryId: cabang!.id, position: 0, amount: 50000, endsOn: "2027-03-01" },
        { categoryId: cabang!.id, position: 1, amount: 75000, endsOn: null },
      ]);
      await tx
        .update(schema.competitionCategories)
        .set({ feeState: "stated" })
        .where(eq(schema.competitionCategories.id, cabang!.id));

      const entry = (await listHostChecks(tx)).find((check) => check.host.userId === host);

      expect({
        slug: entry?.draft.slug,
        locationCity: entry?.draft.locationCity,
        eligibilityNote: entry?.draft.eligibilityNote,
        guidebookUrl: entry?.draft.guidebookUrl,
        description: entry?.draft.cabang[0]?.description,
        feeWaves: entry?.draft.cabang[0]?.feeWaves,
        stages: entry?.draft.stages,
      }).toEqual({
        slug: await competitionSlugOf(tx, draft),
        locationCity: "Bandung",
        eligibilityNote: "Warga Indonesia.\nUsia bebas.",
        guidebookUrl: "https://files.example.test/panduan.pdf",
        description: "Babak umum.\nTerbuka untuk semua.",
        feeWaves: [
          { amount: 50000, endsOn: "2027-03-01" },
          { amount: 75000, endsOn: null },
        ],
        stages: [
          {
            title: "Penyisihan",
            description: "Kirim esai.",
            startsAt: stageStart,
            endsAt: stageEnd,
            platformLabel: "Daring",
          },
          { title: "Final", description: null, startsAt: null, endsAt: null, platformLabel: null },
        ],
      });
    });
  });

  it("lists the stages of a draft in the staff queue by their sort order", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);
      // Planted directly: the editor service inserts the stages in their sort order, and only rows
      // inserted against that order show that the queue sorts them.
      await tx
        .insert(schema.competitionRounds)
        .values({ competitionId: draft, title: "Final", sortOrder: 1 });
      await tx
        .insert(schema.competitionRounds)
        .values({ competitionId: draft, title: "Penyisihan", sortOrder: 0 });
      const pressed = await pressOn(tx, host, workspace, draft);
      expect(pressed.status).toBe(202);

      const entry = (await listHostChecks(tx)).find((check) => check.host.userId === host);

      expect(entry?.draft.stages.map((stage) => stage.title)).toEqual(["Penyisihan", "Final"]);
    });
  });

  it("gives each draft in the staff queue only its own stages", async () => {
    await inRollback(async (tx) => {
      const stageNamed = (title: string) => ({
        title,
        description: null,
        startsAt: null,
        endsAt: null,
        platformLabel: null,
      });
      const openCheckWithStage = async (address: string, title: string, stage: string) => {
        const host = await signUpHost(tx, address);
        const workspace = await ownWorkspace(tx, host);
        const draft = await createPublishableDraft(tx, host, workspace.slug, title);
        await setCompetitionRoundsForEditor(
          host,
          draft,
          { seenEditedAt: null, rounds: [stageNamed(stage)] },
          tx,
        );
        const pressed = await pressOn(tx, host, workspace, draft);
        expect(pressed.status).toBe(202);
        return pressed.body.hostCheck?.id;
      };
      const firstCheck = await openCheckWithStage(
        UNTRUSTED_HOST_ADDRESS,
        FIRST_TITLE,
        "Penyisihan",
      );
      const secondCheck = await openCheckWithStage(
        SECOND_UNTRUSTED_HOST_ADDRESS,
        SECOND_TITLE,
        "Pameran",
      );

      const queue = await listHostChecks(tx);

      const stagesOf = (checkId: string | undefined) =>
        queue.find((queued) => queued.id === checkId)?.draft.stages;
      expect({ first: stagesOf(firstCheck), second: stagesOf(secondCheck) }).toEqual({
        first: [stageNamed("Penyisihan")],
        second: [stageNamed("Pameran")],
      });
    });
  });

  it("names no draft in the approval notice of a host whose staff membership ended while the check was open", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, ownerWorkspace.slug, FIRST_TITLE);
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await ownWorkspace(tx, host);
      await plantMembership(tx, ownerWorkspace.institutionId, host, "institution_staff");
      const pressed = await pressOn(tx, host, ownerWorkspace, draft);
      expect(pressed.status).toBe(202);
      const checkId = pressed.body.hostCheck!.id;
      const membershipId = await membershipIdOf(tx, ownerWorkspace.institutionId, host);
      await removeMember(owner, ownerWorkspace.slug, membershipId, tx);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const answered = await decideThroughRoute(tx, operator, checkId, APPROVE);

      expect(answered.body).toEqual({
        hostCheck: { id: checkId, userId: host, status: "approved", published: false },
      });
      expect(await competitionStatusOf(tx, draft)).toBe("draft");

      await runApprovalJob(mocks.enqueueApproved.mock.calls[0]![0]);

      expect(await inboxOf(tx, host)).toEqual([
        { title: "Lomba Anda lolos pemeriksaan", body: FALLBACK_BODY },
      ]);
      expect(mocks.sendApprovedEmail).toHaveBeenCalledWith({
        toEmail: UNTRUSTED_HOST_ADDRESS,
        recipientId: host,
        title: "Lomba Anda lolos pemeriksaan",
        body: FALLBACK_BODY,
        path: "/recruiter-dashboard",
        language: "id",
      });
    });
  });

  it("names no draft in the approval notice of a host moved down to institution_member while the check was open", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, ownerWorkspace.slug, FIRST_TITLE);
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, ownerWorkspace.institutionId, host, "institution_staff");
      const pressed = await pressOn(tx, host, ownerWorkspace, draft);
      expect(pressed.status).toBe(202);
      const checkId = pressed.body.hostCheck!.id;
      const membershipId = await membershipIdOf(tx, ownerWorkspace.institutionId, host);
      await changeMemberRole(owner, ownerWorkspace.slug, membershipId, "institution_member", tx);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const answered = await decideThroughRoute(tx, operator, checkId, APPROVE);

      expect(answered.body).toEqual({
        hostCheck: { id: checkId, userId: host, status: "approved", published: false },
      });
      expect(await competitionStatusOf(tx, draft)).toBe("draft");

      await runApprovalJob(mocks.enqueueApproved.mock.calls[0]![0]);

      expect(await inboxOf(tx, host)).toEqual([
        { title: "Lomba Anda lolos pemeriksaan", body: FALLBACK_BODY },
      ]);
      expect(mocks.sendApprovedEmail).toHaveBeenCalledWith({
        toEmail: UNTRUSTED_HOST_ADDRESS,
        recipientId: host,
        title: "Lomba Anda lolos pemeriksaan",
        body: FALLBACK_BODY,
        path: "/recruiter-dashboard",
        language: "id",
      });
    });
  });

  it("names no draft in the raise notice of a host whose staff membership ended", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await ownWorkspace(tx, host);
      await plantMembership(tx, ownerWorkspace.institutionId, host, "institution_staff");
      await createIncompleteDraft(tx, host, ownerWorkspace.slug, FIRST_TITLE);
      const membershipId = await membershipIdOf(tx, ownerWorkspace.institutionId, host);
      await removeMember(owner, ownerWorkspace.slug, membershipId, tx);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const raised = await raiseThroughRoute(tx, operator, host);

      expect(raised.status).toBe(200);

      await runApprovalJob(mocks.enqueueApproved.mock.calls[0]![0]);

      expect(await inboxOf(tx, host)).toEqual([
        { title: "Akun Anda kini penyelenggara tepercaya", body: RAISE_FALLBACK_BODY },
      ]);
      expect(mocks.sendApprovedEmail).toHaveBeenCalledWith({
        toEmail: UNTRUSTED_HOST_ADDRESS,
        recipientId: host,
        title: "Akun Anda kini penyelenggara tepercaya",
        body: RAISE_FALLBACK_BODY,
        path: "/recruiter-dashboard",
        language: "id",
      });
    });
  });

  it("names no draft in the raise notice of a host moved down to institution_member", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, ownerWorkspace.institutionId, host, "institution_staff");
      await createIncompleteDraft(tx, host, ownerWorkspace.slug, FIRST_TITLE);
      const membershipId = await membershipIdOf(tx, ownerWorkspace.institutionId, host);
      await changeMemberRole(owner, ownerWorkspace.slug, membershipId, "institution_member", tx);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const raised = await raiseThroughRoute(tx, operator, host);

      expect(raised.status).toBe(200);

      await runApprovalJob(mocks.enqueueApproved.mock.calls[0]![0]);

      expect(await inboxOf(tx, host)).toEqual([
        { title: "Akun Anda kini penyelenggara tepercaya", body: RAISE_FALLBACK_BODY },
      ]);
      expect(mocks.sendApprovedEmail).toHaveBeenCalledWith({
        toEmail: UNTRUSTED_HOST_ADDRESS,
        recipientId: host,
        title: "Akun Anda kini penyelenggara tepercaya",
        body: RAISE_FALLBACK_BODY,
        path: "/recruiter-dashboard",
        language: "id",
      });
    });
  });

  it("closes a host check whose draft was deleted when staff approve it, with no trust, no publish and no notice", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const { draft, checkId } = await openCheckBy(tx, host, FIRST_TITLE);
      await softDeleteCompetitionDraft(host, draft, tx);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const answered = await decideThroughRoute(tx, operator, checkId, APPROVE);

      expect(answered.status).toBe(200);
      expect(answered.body).toEqual({
        hostCheck: { id: checkId, userId: host, status: "rejected", published: false },
      });
      expect(await hostCheckRowOf(tx, checkId)).toEqual({
        status: "rejected",
        rejectionReason: "Ditutup karena draf tidak lagi tersedia.",
        guidelineItem: null,
        resubmissionAllowed: false,
        reviewedAt: expect.any(Date),
        reviewerUserId: operator,
      });
      expect(await tierOf(tx, host)).toBe("minimal");
      expect(await auditRowsOf(tx, host)).toEqual([
        {
          actorUserId: operator,
          eventType: "host_check.closed_without_draft",
          reason: null,
          metadata: { checkId, competitionId: draft },
        },
      ]);
      expect(mocks.enqueueApproved).not.toHaveBeenCalled();
      expect(mocks.enqueueRejected).not.toHaveBeenCalled();
    });
  });

  it("closes a host check whose draft was deleted when staff turn it down, with no turn-down notice and no earlier turn-down", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const { workspace, draft, checkId } = await openCheckBy(tx, host, FIRST_TITLE);
      await softDeleteCompetitionDraft(host, draft, tx);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const answered = await decideThroughRoute(tx, operator, checkId, TURN_DOWN);

      expect(answered.status).toBe(200);
      expect(answered.body).toEqual({
        hostCheck: { id: checkId, userId: host, status: "rejected", published: false },
      });
      expect(await hostCheckRowOf(tx, checkId)).toEqual({
        status: "rejected",
        rejectionReason: "Ditutup karena draf tidak lagi tersedia.",
        guidelineItem: null,
        resubmissionAllowed: false,
        reviewedAt: expect.any(Date),
        reviewerUserId: operator,
      });
      expect(await auditRowsOf(tx, host)).toEqual([
        {
          actorUserId: operator,
          eventType: "host_check.closed_without_draft",
          reason: null,
          metadata: { checkId, competitionId: draft },
        },
      ]);
      expect(mocks.enqueueRejected).not.toHaveBeenCalled();
      expect(mocks.enqueueApproved).not.toHaveBeenCalled();

      const nextDraft = await createPublishableDraft(tx, host, workspace.slug, SECOND_TITLE);
      const nextSent = await pressOn(tx, host, workspace, nextDraft);
      expect(nextSent.status).toBe(202);
      const queued = (await listHostChecks(tx)).filter((entry) => entry.host.userId === host);
      expect(queued.map((entry) => entry.id)).toEqual([nextSent.body.hostCheck!.id]);
      expect(queued[0]?.earlierTurnDowns).toEqual([]);
    });
  });

  it("gives the queue the reason of a host's newest trust removal, and no reason for a host whose trust staff never removed", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const hostWorkspace = await ownWorkspace(tx, host);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);
      const raised = await raiseThroughRoute(tx, operator, host);
      expect(raised.status).toBe(200);
      await plantAuditRow(
        tx,
        operator,
        host,
        "host_trust.removed",
        "Kontak palsu.",
        new Date(Date.now() - DAY),
      );
      await removeHostTrust(operator, host, "Hadiah tidak sesuai.", tx);
      await plantAuditRow(
        tx,
        operator,
        host,
        "user.suspended",
        "Penangguhan sementara.",
        new Date(Date.now() + DAY),
      );
      const { checkId } = await openCheckIn(tx, host, hostWorkspace, FIRST_TITLE);
      const other = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const { checkId: otherCheckId } = await openCheckBy(tx, other, SECOND_TITLE);

      const mine = (await listHostChecks(tx)).filter((entry) =>
        [host, other].includes(entry.host.userId),
      );

      expect(
        Object.fromEntries(mine.map((entry) => [entry.id, entry.host.trustRemovalReason])),
      ).toEqual({ [checkId]: "Hadiah tidak sesuai.", [otherCheckId]: null });
      expect(mine.find((entry) => entry.id === checkId)?.host.trustRemovedAt).toEqual(
        expect.any(Date),
      );
    });
  });

  it("refuses a decision on the host check of a de-identified account and changes nothing", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const { draft, checkId } = await openCheckBy(tx, host, FIRST_TITLE);
      await plantAccountDeactivated(tx, host);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const answered = await decideThroughRoute(tx, operator, checkId, APPROVE);

      expect(answered.status).toBe(409);
      expect(answered.body.error?.code).toBe("account_deactivated");
      expect((await hostCheckRowOf(tx, checkId)).status).toBe("pending_review");
      expect(await tierOf(tx, host)).toBe("minimal");
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await auditRowsOf(tx, host)).toEqual([]);
    });
  });

  it("refuses to approve the host check of an account without the host role and changes nothing", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, ownerWorkspace.slug, FIRST_TITLE);
      const candidate = await signUpParticipant(tx, OTHER_ADDRESS);
      await plantMembership(tx, ownerWorkspace.institutionId, candidate, "institution_staff");
      const pressed = await pressOn(tx, candidate, ownerWorkspace, draft);
      expect(pressed.status).toBe(202);
      const checkId = pressed.body.hostCheck!.id;
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const answered = await decideThroughRoute(tx, operator, checkId, APPROVE);

      expect(answered.status).toBe(422);
      expect(answered.body.error?.code).toBe("host_check_target_not_host");
      expect((await hostCheckRowOf(tx, checkId)).status).toBe("pending_review");
      expect(await tierOf(tx, candidate)).toBe("unverified");
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await auditRowsOf(tx, candidate)).toEqual([]);
    });
  });

  it("reads the host status of the asking account only", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, OWNER_ADDRESS);
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const other = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      await openCheckBy(tx, other, SECOND_TITLE);

      const ownerStatus = await readHostStatusForAccount(owner, tx);
      const hostStatus = await readHostStatusForAccount(host, tx);

      expect(ownerStatus).toEqual({ state: "trusted" });
      expect(hostStatus).toEqual({ state: "not_trusted" });
    });
  });

  // Planted directly: no code is sent to an address on a free provider.
  const plantConfirmedOrganizationEmail = async (
    tx: Database,
    userId: string,
    address: string,
  ): Promise<void> => {
    await tx.insert(schema.hostOrganizationEmails).values({
      userId,
      email: address,
      domain: address.split("@")[1]!,
      confirmedAt: new Date(),
    });
  };

  it("reads no confirmed Email organisasi for an address on a free provider", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantConfirmedOrganizationEmail(tx, host, SECOND_UNTRUSTED_HOST_ADDRESS);

      const status = await readHostStatusForAccount(host, tx);

      expect(status).toEqual({ state: "not_trusted" });
    });
  });

  it("still counts a confirmed Email organisasi on an organization domain", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantConfirmedOrganizationEmail(tx, host, MATCHED_ORGANIZATION_ADDRESS);

      const status = await readHostStatusForAccount(host, tx);

      expect(status).toEqual({ state: "not_trusted", organizationEmailConfirmed: true });
    });
  });

  it("reads a waiting host as pending with the title of the draft it sent", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await openCheckBy(tx, host, FIRST_TITLE);

      const status = await readHostStatusForAccount(host, tx);

      expect(status).toEqual({ state: "pending", competitionTitle: FIRST_TITLE });
    });
  });

  it("names no draft in the host status once the host left the workspace of the waiting draft", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, ownerWorkspace.slug, FIRST_TITLE);
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await ownWorkspace(tx, host);
      await plantMembership(tx, ownerWorkspace.institutionId, host, "institution_staff");
      const pressed = await pressOn(tx, host, ownerWorkspace, draft);
      expect(pressed.status).toBe(202);
      const membershipId = await membershipIdOf(tx, ownerWorkspace.institutionId, host);
      await removeMember(owner, ownerWorkspace.slug, membershipId, tx);

      const status = await readHostStatusForAccount(host, tx);

      expect(status).toEqual({ state: "pending" });
    });
  });

  it("reads a removed host as removed, a removed host who waits as pending, and a raised host as trusted", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, OWNER_ADDRESS);
      const hostWorkspace = await ownWorkspace(tx, host);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);
      await removeHostTrust(operator, host, "Hadiah tidak sesuai.", tx);

      expect(await readHostStatusForAccount(host, tx)).toEqual({ state: "trust_removed" });

      await openCheckIn(tx, host, hostWorkspace, FIRST_TITLE);

      expect(await readHostStatusForAccount(host, tx)).toEqual({
        state: "pending",
        competitionTitle: FIRST_TITLE,
      });

      const raised = await raiseThroughRoute(tx, operator, host);
      expect(raised.status).toBe(200);

      expect(await readHostStatusForAccount(host, tx)).toEqual({ state: "trusted" });
    });
  });

  it("gives the queue no removal reason once the host's removal no longer stands", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const hostWorkspace = await ownWorkspace(tx, host);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);
      const raised = await raiseThroughRoute(tx, operator, host);
      expect(raised.status).toBe(200);
      await removeHostTrust(operator, host, "Hadiah tidak sesuai.", tx);
      const { checkId } = await openCheckIn(tx, host, hostWorkspace, FIRST_TITLE);
      await plantTrustRemovalCleared(tx, host);

      const entry = (await listHostChecks(tx)).find((queued) => queued.id === checkId);

      expect(entry?.host.trustRemovedAt).toBe(null);
      expect(entry?.host.trustRemovalReason).toBe(null);
    });
  });

  it("lists each cabang of the draft on its own line in the staff queue, with the first wave amount of a paid cabang", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);
      const [first] = await loadHostedCategories(tx, draft);
      await setHostedCategoriesForEditor(
        host,
        draft,
        {
          categories: [
            first!,
            {
              ...first!,
              id: null,
              title: "Fisika",
              mode: "team",
              minTeamSize: 2,
              maxTeamSize: 3,
              topics: ["essay", "law"],
            },
          ],
        },
        tx,
      );
      const pressed = await pressOn(tx, host, workspace, draft);
      expect(pressed.status).toBe(202);
      const checkId = pressed.body.hostCheck!.id;
      const fisika = (await loadHostedCategories(tx, draft)).find(
        (category) => category.title === "Fisika",
      );
      // Planted directly: a paid wave needs a verified workspace with payment instructions and a fee rule in force, and a paid press a name check; the queue reads only the cabang rows.
      await tx
        .insert(schema.competitionCategoryFeeWaves)
        .values({ categoryId: fisika!.id, position: 0, amount: 75000, endsOn: null });
      await tx
        .update(schema.competitionCategories)
        .set({ feeState: "stated" })
        .where(eq(schema.competitionCategories.id, fisika!.id));

      const entry = (await listHostChecks(tx)).find((queued) => queued.id === checkId);

      expect(entry?.draft.cabang).toEqual([
        {
          title: FIRST_TITLE,
          mode: "individual",
          topics: ["hackathon"],
          description: null,
          feeWaves: [],
        },
        {
          title: "Fisika",
          mode: "team",
          topics: ["essay", "law"],
          description: null,
          feeWaves: [{ amount: 75000, endsOn: null }],
        },
      ]);
    });
  });

  it("lists the cabang of two drafts in the staff queue, each under its own draft", async () => {
    await inRollback(async (tx) => {
      const firstHost = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const firstWorkspace = await ownWorkspace(tx, firstHost);
      const firstDraft = await createPublishableDraft(
        tx,
        firstHost,
        firstWorkspace.slug,
        FIRST_TITLE,
      );
      const [first] = await loadHostedCategories(tx, firstDraft);
      await setHostedCategoriesForEditor(
        firstHost,
        firstDraft,
        { categories: [first!, { ...first!, id: null, title: "Fisika" }] },
        tx,
      );
      const secondHost = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const secondWorkspace = await ownWorkspace(tx, secondHost);
      const secondDraft = await createPublishableDraft(
        tx,
        secondHost,
        secondWorkspace.slug,
        "Lomba Kedua",
      );
      const firstPressed = await pressOn(tx, firstHost, firstWorkspace, firstDraft);
      const secondPressed = await pressOn(tx, secondHost, secondWorkspace, secondDraft);
      expect([firstPressed.status, secondPressed.status]).toEqual([202, 202]);

      const queue = await listHostChecks(tx);

      const titlesOf = (checkId: string | undefined) =>
        queue.find((queued) => queued.id === checkId)?.draft.cabang.map((cabang) => cabang.title);
      expect({
        first: titlesOf(firstPressed.body.hostCheck?.id),
        second: titlesOf(secondPressed.body.hostCheck?.id),
      }).toEqual({ first: [FIRST_TITLE, "Fisika"], second: ["Lomba Kedua"] });
    });
  });

  it("reads an untrusted staff member of a workspace with a trusted owner as not trusted in a trusted workspace, an institution_member of it as not trusted alone, and the staff member alone once the membership ends", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, OWNER_ADDRESS);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, ownerWorkspace.institutionId, host, "institution_staff");
      const member = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, ownerWorkspace.institutionId, member, "institution_member");

      const hostStatus = await readHostStatusForAccount(host, tx);
      const memberStatus = await readHostStatusForAccount(member, tx);

      expect(hostStatus).toEqual({ state: "not_trusted", runsTrustedWorkspace: true });
      expect(memberStatus).toEqual({ state: "not_trusted" });

      const membershipId = await membershipIdOf(tx, ownerWorkspace.institutionId, host);
      await removeMember(owner, ownerWorkspace.slug, membershipId, tx);

      expect(await readHostStatusForAccount(host, tx)).toEqual({ state: "not_trusted" });
    });
  });

  it("reads an untrusted staff member of a workspace with a trusted owner as not trusted alone once staff suspend the workspace", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, OWNER_ADDRESS);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, ownerWorkspace.institutionId, host, "institution_staff");

      const beforeSuspension = await readHostStatusForAccount(host, tx);

      expect(beforeSuspension).toEqual({ state: "not_trusted", runsTrustedWorkspace: true });

      const operator = await plantOperator(tx, OPERATOR_ADDRESS);
      await suspendInstitution(
        operator,
        ownerWorkspace.institutionId,
        "Pemeriksaan lomba palsu.",
        tx,
      );

      const afterSuspension = await readHostStatusForAccount(host, tx);

      expect(afterSuspension).toEqual({ state: "not_trusted" });
    });
  });
});

const PAID_DRAFT_NOTICE_BODY =
  'Akun Anda kini tepercaya. Biaya pendaftaran perlu Anda setujui lagi. Buka draf "Lomba Esai Nasional", periksa rincian biayanya, lalu tekan Terbitkan.';

describe.skipIf(skipWithoutDatabase)("staff approval of a paid draft (rolled back)", () => {
  it("staff approval publishes a paid draft whose terms are unchanged", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace, draft, checkId, waves } = await openPaidCheckWithConsent(tx);
      const consentRows = await feeConsentRowsOf(tx, checkId);
      expect(await acknowledgementRowsOf(tx, draft)).toEqual([]);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const decided = await decideHostCheck(operator, checkId, { decision: "approve" }, tx);

      expect(decided).toEqual({ id: checkId, userId: owner, status: "approved", published: true });
      expect(await competitionStatusOf(tx, draft)).toBe("published");
      expect(
        (await auditRowsOf(tx, owner)).filter(
          (row) => row.eventType === "host_check.approval_publish",
        ),
      ).toEqual([
        {
          actorUserId: operator,
          eventType: "host_check.approval_publish",
          reason: null,
          metadata: {
            checkId,
            competitionId: draft,
            targetInstitutionId: workspace.institutionId,
            published: true,
            consentCarried: true,
          },
        },
      ]);
      const acknowledgements = await acknowledgementRowsOf(tx, draft);
      expect(
        acknowledgements.map((row) => ({
          categoryId: row.categoryId,
          wavePosition: row.wavePosition,
          feeAmount: row.feeAmount,
          acknowledgedByUserId: row.acknowledgedByUserId,
          acknowledgedAt: row.acknowledgedAt,
        })),
      ).toEqual(
        waves.map((wave, index) => ({
          categoryId: wave.categoryId,
          wavePosition: wave.wavePosition,
          feeAmount: wave.amount,
          acknowledgedByUserId: owner,
          acknowledgedAt: consentRows[index]!.consentedAt,
        })),
      );
    });
  });

  it("a carried consent keeps the role it was given in", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace, draft, checkId } = await openPaidCheckWithConsent(tx);
      const secondOwner = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      await plantOwnerMembership(tx, workspace.institutionId, secondOwner);
      const membershipId = await membershipIdOf(tx, workspace.institutionId, owner);
      await changeMemberRole(owner, workspace.slug, membershipId, "institution_staff", tx);
      const consentRows = await feeConsentRowsOf(tx, checkId);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const decided = await decideHostCheck(operator, checkId, { decision: "approve" }, tx);

      expect(decided).toEqual({ id: checkId, userId: owner, status: "approved", published: true });
      expect(await competitionStatusOf(tx, draft)).toBe("published");
      const acknowledgements = await acknowledgementRowsOf(tx, draft);
      expect(acknowledgements).toHaveLength(consentRows.length);
      expect(
        acknowledgements.map((row) => ({
          acknowledgedByUserId: row.acknowledgedByUserId,
          acknowledgedByRole: row.acknowledgedByRole,
          acknowledgedAt: row.acknowledgedAt,
        })),
      ).toEqual(
        consentRows.map((row) => ({
          acknowledgedByUserId: owner,
          acknowledgedByRole: "institution_owner",
          acknowledgedAt: row.consentedAt,
        })),
      );
    });
  });

  it("an approved check keeps the language of the press", async () => {
    await inRollback(async (tx) => {
      const { draft, checkId, waves } = await openPaidCheckWithConsent(tx, "en");
      const consentRows = await feeConsentRowsOf(tx, checkId);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const decided = await decideHostCheck(operator, checkId, { decision: "approve" }, tx);
      const acknowledgements = await acknowledgementRowsOf(tx, draft);

      expect({
        published: decided.published,
        consented: consentRows.map((row) => row.consentedLanguage),
        acknowledged: acknowledgements.map((row) => row.acknowledgedLanguage),
      }).toEqual({
        published: true,
        consented: waves.map(() => "en"),
        acknowledged: waves.map(() => "en"),
      });
    });
  });

  it("staff approval leaves a paid draft a draft when the fee rule changed", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace, draft, checkId, feeRuleId } = await openPaidCheckWithConsent(tx);
      await tx
        .update(schema.financeFeeRules)
        .set({ effectiveTo: new Date(Date.now() - 60_000) })
        .where(eq(schema.financeFeeRules.id, feeRuleId));
      await tx.insert(schema.financeFeeRules).values({
        institutionId: workspace.institutionId,
        currency: "IDR",
        basisPoints: 400,
        flatAmount: 0,
        effectiveFrom: new Date(Date.now() - 30_000),
      });
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const decided = await decideHostCheck(operator, checkId, { decision: "approve" }, tx);

      expect(decided).toEqual({ id: checkId, userId: owner, status: "approved", published: false });
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await acknowledgementRowsOf(tx, draft)).toEqual([]);

      await runApprovalJob(mocks.enqueueApproved.mock.calls[0]![0]);

      expect(await inboxOf(tx, owner)).toEqual([
        { title: "Lomba Anda lolos pemeriksaan", body: PAID_DRAFT_NOTICE_BODY },
      ]);
    });
  });

  it("a wave saved between the decision and the publish leaves the draft unpublished", async () => {
    await inRollback(async (tx) => {
      const { owner, draft, checkId } = await openPaidCheckWithConsent(tx);
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);
      // The staff raise commits the same decision as an approval, closing the check as approved and
      // trusting the host, and leaves the publish to the next call.
      const raised = await raiseThroughRoute(tx, operator, owner);
      expect(raised.status).toBe(200);
      expect((await hostCheckRowOf(tx, checkId)).status).toBe("approved");
      const stored = await loadHostedCategories(tx, draft);
      const [fisika, kimia] = stored;
      await setHostedCategoriesForEditor(
        owner,
        draft,
        {
          categories: [
            {
              ...fisika!,
              feeWaves: [
                { amount: 55_000, endsOn: fisika!.feeWaves[0]!.endsOn },
                { amount: 75_000, endsOn: null },
              ],
            },
            kimia!,
          ],
        },
        tx,
      );

      // The time after the wave save, so only the consent is left to refuse.
      const lastEditedAt = await readCompetitionLastEditedAt(tx, draft);
      const published = await publishApprovedDraftAsHost(owner, draft, checkId, lastEditedAt, tx);

      expect(published).toEqual({ published: false, consentCarried: false });
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await acknowledgementRowsOf(tx, draft)).toEqual([]);
    });
  });

  it("approval does not publish a paid draft whose consenting account is no longer an owner or staff member", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace, draft, checkId } = await openPaidCheckWithConsent(tx);
      const secondOwner = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      await plantOwnerMembership(tx, workspace.institutionId, secondOwner);
      await tx
        .update(schema.institutionMemberships)
        .set({ membershipRole: "institution_member" })
        .where(
          and(
            eq(schema.institutionMemberships.institutionId, workspace.institutionId),
            eq(schema.institutionMemberships.userId, owner),
          ),
        );
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const decided = await decideHostCheck(operator, checkId, { decision: "approve" }, tx);

      expect(decided.published).toBe(false);
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
    });
  });

  it("approval does not publish when a consent row names another account", async () => {
    await inRollback(async (tx) => {
      const { owner, workspace, draft, checkId } = await openPaidCheckWithConsent(tx);
      const secondOwner = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      await plantOwnerMembership(tx, workspace.institutionId, secondOwner);
      const [firstRow] = await feeConsentRowsOf(tx, checkId);
      await tx
        .update(schema.hostCheckFeeConsents)
        .set({ consentedByUserId: secondOwner })
        .where(eq(schema.hostCheckFeeConsents.id, firstRow!.id));
      const operator = await plantOperator(tx, OPERATOR_ADDRESS);

      const decided = await decideHostCheck(operator, checkId, { decision: "approve" }, tx);

      expect(decided).toEqual({ id: checkId, userId: owner, status: "approved", published: false });
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await acknowledgementRowsOf(tx, draft)).toEqual([]);
    });
  });
});

const MATCHED_ADDRESS = "nina.lokal@seed.lombakita.local";
const MATCHED_ORGANIZATION_ADDRESS = "nina@acme.example";

const signUpHostWithPhone = async (
  tx: Database,
  address: string,
  phoneNumber: string,
): Promise<string> => {
  await registerUserWithCredentials(
    { ...CANDIDATE_DETAILS, phoneNumber, email: address, password: PASSWORD },
    tx,
  );
  await verifyEmailCodeAndSetPassword(
    { ...CANDIDATE_DETAILS, phoneNumber, email: address, code: latestCode(), password: PASSWORD },
    tx,
  );
  const userId = await userIdOfAddress(tx, address);
  await markRoleAsVerified(userId, "recruiter", null, tx);
  return userId;
};

const latestOrganizationCode = (): string => {
  const sent = mocks.organizationCodes.at(-1);
  if (!sent) throw new Error("No Email organisasi code was sent");
  return sent.code;
};

const confirmOrganizationEmail = async (tx: Database, userId: string, address: string) => {
  await issueOrganizationEmailCode(userId, address, tx);
  return confirmOrganizationEmailCode(userId, latestOrganizationCode(), tx);
};

const removeTrustOf = async (tx: Database, operatorId: string, hostId: string): Promise<Date> => {
  await removeHostTrust(operatorId, hostId, "Hadiah tidak sesuai.", tx);
  const removedAt = await trustRemovedAtOf(tx, hostId);
  if (removedAt === null) throw new Error("No removal time");
  return removedAt;
};

const organizationEmailsOf = async (tx: Database, userId: string): Promise<string[]> => {
  const rows = await tx
    .select({ email: schema.hostOrganizationEmails.email })
    .from(schema.hostOrganizationEmails)
    .where(eq(schema.hostOrganizationEmails.userId, userId));
  return rows.map((row) => row.email);
};

type RequestStatus = (typeof schema.recruiterVerificationSubmissions.$inferInsert)["status"];

// Planted directly: no path writes an older host request any more.
const plantRequest = async (
  tx: Database,
  userId: string,
  mobileNumber: string,
  status: RequestStatus,
  corporateEmail: string | null,
): Promise<void> => {
  await tx.insert(schema.recruiterVerificationSubmissions).values({
    userId,
    fullName: "Rudi Hartono",
    mobileNumber,
    status,
    corporateEmail,
  });
};

describe.skipIf(skipWithoutDatabase)(
  "the removed host match in the trust paths (rolled back)",
  () => {
    it("withholds the host step's trust from an account that shares a removed host's sign-up phone, and its answer names no match", async () => {
      await inRollback(async (tx) => {
        await clearRecordsInsideRollback(tx);
        const operator = await plantOperator(tx, OPERATOR_ADDRESS);
        const removedHost = await signUpHost(tx, OWNER_ADDRESS);
        const removedAt = await removeTrustOf(tx, operator, removedHost);
        const nina = await signUpParticipant(tx, MATCHED_ORGANIZATION_ADDRESS);

        const answered = await markRoleAsVerified(nina, "recruiter", null, tx);

        expect(answered).toEqual({
          candidateVerified: true,
          recruiterVerified: true,
          hostTrusted: false,
        });
        expect(await tierOf(tx, nina)).toBe("minimal");
        expect(await organizationEmailsOf(tx, nina)).toEqual([]);
        expect(await findRemovedHostMatch(tx, nina)).toEqual({ matchedBy: ["phone"], removedAt });
      });
    });

    it("keeps the Email organisasi of an account that shares a removed host's sign-up phone without trusting it, and its status says only that the address is confirmed", async () => {
      await inRollback(async (tx) => {
        await clearRecordsInsideRollback(tx);
        const operator = await plantOperator(tx, OPERATOR_ADDRESS);
        const removedHost = await signUpHost(tx, OWNER_ADDRESS);
        const removedAt = await removeTrustOf(tx, operator, removedHost);
        const nina = await signUpHost(tx, MATCHED_ADDRESS);

        const confirmed = await confirmOrganizationEmail(tx, nina, MATCHED_ORGANIZATION_ADDRESS);

        expect(confirmed).toEqual({ email: "nina@acme.example", trustSource: null });
        expect(await tierOf(tx, nina)).toBe("minimal");
        expect(await organizationEmailsOf(tx, nina)).toEqual(["nina@acme.example"]);
        expect(await findRemovedHostMatch(tx, nina)).toEqual({ matchedBy: ["phone"], removedAt });
        expect(await readHostStatusForAccount(nina, tx)).toEqual({
          state: "not_trusted",
          organizationEmailConfirmed: true,
        });
      });
    });

    it("sends the press of an account that shares a removed host's sign-up phone to a host check, and readiness and the answer name no removal", async () => {
      await inRollback(async (tx) => {
        await clearRecordsInsideRollback(tx);
        const operator = await plantOperator(tx, OPERATOR_ADDRESS);
        const removedHost = await signUpHost(tx, OWNER_ADDRESS);
        await removeTrustOf(tx, operator, removedHost);
        const nina = await signUpHost(tx, MATCHED_ADDRESS);
        await confirmOrganizationEmail(tx, nina, MATCHED_ORGANIZATION_ADDRESS);
        const workspace = await ownWorkspace(tx, nina);
        const draft = await createPublishableDraft(tx, nina, workspace.slug, FIRST_TITLE);

        const readiness = await resolveCompetitionPublishReadiness(nina, draft, tx);

        expect(readiness).toEqual({
          canPublish: true,
          blockers: [],
          hostCheck: { state: "needed" },
        });

        const pressed = await pressOn(tx, nina, workspace, draft);

        expect(pressed.status).toBe(202);
        expect(pressed.body).toEqual({
          hostCheck: {
            id: expect.any(String),
            status: "pending_review",
            submittedAt: expect.any(String),
          },
          consentCarried: false,
        });
        expect(await competitionStatusOf(tx, draft)).toBe("draft");
        expect(await tierOf(tx, nina)).toBe("minimal");
      });
    });

    it("shows staff the match on the host check of an account that shares a removed host's sign-up phone, and no match on another host's check", async () => {
      await inRollback(async (tx) => {
        await clearRecordsInsideRollback(tx);
        const operator = await plantOperator(tx, OPERATOR_ADDRESS);
        const removedHost = await signUpHost(tx, OWNER_ADDRESS);
        const removedAt = await removeTrustOf(tx, operator, removedHost);
        const nina = await signUpHost(tx, MATCHED_ADDRESS);
        await confirmOrganizationEmail(tx, nina, MATCHED_ORGANIZATION_ADDRESS);
        const workspace = await ownWorkspace(tx, nina);
        const draft = await createPublishableDraft(tx, nina, workspace.slug, FIRST_TITLE);
        const pressed = await pressOn(tx, nina, workspace, draft);
        expect(pressed.status).toBe(202);
        const checkId = pressed.body.hostCheck?.id;
        const eko = await signUpHostWithPhone(
          tx,
          "eko.lokal@seed.lombakita.local",
          "0821-7777-1111",
        );
        const { checkId: ekoCheckId } = await openCheckBy(tx, eko, SECOND_TITLE);

        const queue = await listHostChecks(tx);

        const ninaEntry = queue.find((entry) => entry.id === checkId);
        const ekoEntry = queue.find((entry) => entry.id === ekoCheckId);
        expect(ninaEntry?.removedHostMatch).toEqual({ matchedBy: ["phone"], removedAt });
        expect(ekoEntry?.removedHostMatch).toBeNull();
      });
    });

    it("publishes the next draft of a matched account at once after staff approve its host check, while the match still stands", async () => {
      await inRollback(async (tx) => {
        await clearRecordsInsideRollback(tx);
        const operator = await plantOperator(tx, OPERATOR_ADDRESS);
        const removedHost = await signUpHost(tx, OWNER_ADDRESS);
        const removedAt = await removeTrustOf(tx, operator, removedHost);
        const nina = await signUpHost(tx, MATCHED_ADDRESS);
        await confirmOrganizationEmail(tx, nina, MATCHED_ORGANIZATION_ADDRESS);
        const workspace = await ownWorkspace(tx, nina);
        const draft = await createPublishableDraft(tx, nina, workspace.slug, FIRST_TITLE);
        const pressed = await pressOn(tx, nina, workspace, draft);
        expect(pressed.status).toBe(202);
        const checkId = pressed.body.hostCheck?.id ?? "";

        const approved = await decideThroughRoute(tx, operator, checkId, APPROVE);

        expect(approved.status).toBe(200);
        expect(approved.body.hostCheck?.published).toBe(true);
        expect(await competitionStatusOf(tx, draft)).toBe("published");
        expect(await tierOf(tx, nina)).toBe("elevated");
        expect(await findRemovedHostMatch(tx, nina)).toEqual({ matchedBy: ["phone"], removedAt });

        const nextDraft = await createPublishableDraft(tx, nina, workspace.slug, SECOND_TITLE);
        const next = await pressOn(tx, nina, workspace, nextDraft);

        expect(next.status).toBe(200);
        expect(next.body.competition?.status).toBe("published");
        expect(await competitionStatusOf(tx, nextDraft)).toBe("published");
      });
    });

    it("lends a trusted owner's trust to a staff member who shares nothing with a removed host, and not to one who shares its sign-up phone", async () => {
      await inRollback(async (tx) => {
        await clearRecordsInsideRollback(tx);
        const operator = await plantOperator(tx, OPERATOR_ADDRESS);
        const removedHost = await signUpHost(tx, OWNER_ADDRESS);
        await removeTrustOf(tx, operator, removedHost);
        const owner = await signUpHostWithPhone(tx, "sari.host@beta.example", "0822-1111-3333");
        expect(await tierOf(tx, owner)).toBe("elevated");
        const ownerWorkspace = await ownWorkspace(tx, owner);
        const matched = await signUpHost(tx, MATCHED_ADDRESS);
        const other = await signUpHostWithPhone(
          tx,
          "kiki.lokal@seed.lombakita.local",
          "0821-5555-6666",
        );
        await plantMembership(tx, ownerWorkspace.institutionId, matched, "institution_staff");
        await plantMembership(tx, ownerWorkspace.institutionId, other, "institution_staff");
        const firstDraft = await createPublishableDraft(
          tx,
          owner,
          ownerWorkspace.slug,
          FIRST_TITLE,
        );
        const secondDraft = await createPublishableDraft(
          tx,
          owner,
          ownerWorkspace.slug,
          SECOND_TITLE,
        );
        expect(await readHostStatusForAccount(matched, tx)).toEqual({ state: "not_trusted" });
        expect(await readHostStatusForAccount(other, tx)).toEqual({
          state: "not_trusted",
          runsTrustedWorkspace: true,
        });

        const matchedPress = await pressOn(tx, matched, ownerWorkspace, firstDraft);
        const otherPress = await pressOn(tx, other, ownerWorkspace, secondDraft);

        expect(matchedPress.status).toBe(202);
        expect(matchedPress.body.hostCheck?.status).toBe("pending_review");
        expect(await competitionStatusOf(tx, firstDraft)).toBe("draft");
        expect(await tierOf(tx, matched)).toBe("minimal");
        expect(otherPress.status).toBe(200);
        expect(await competitionStatusOf(tx, secondDraft)).toBe("published");
      });
    });

    it("trusts at once a colleague on the removed host's organization domain who shares no email or phone with it, and publishes its press", async () => {
      await inRollback(async (tx) => {
        await clearRecordsInsideRollback(tx);
        const operator = await plantOperator(tx, OPERATOR_ADDRESS);
        const removedHost = await signUpHost(tx, OWNER_ADDRESS);
        await removeTrustOf(tx, operator, removedHost);
        const citra = await signUpHostWithPhone(
          tx,
          "citra.lokal@seed.lombakita.local",
          "0821-3333-4444",
        );

        const confirmed = await confirmOrganizationEmail(tx, citra, "citra@acme.example");
        const workspace = await ownWorkspace(tx, citra);
        const draft = await createPublishableDraft(tx, citra, workspace.slug, FIRST_TITLE);
        const pressed = await pressOn(tx, citra, workspace, draft);

        expect(confirmed).toEqual({
          email: "citra@acme.example",
          trustSource: "organization_email",
        });
        expect(await findRemovedHostMatch(tx, citra)).toBeNull();
        expect(pressed.status).toBe(200);
        expect(await competitionStatusOf(tx, draft)).toBe("published");
        expect(await tierOf(tx, citra)).toBe("elevated");
      });
    });

    it("trusts at once a colleague whose address the removed host only typed as an older request's work email and whose phone sat only on its rejected request", async () => {
      await inRollback(async (tx) => {
        await clearRecordsInsideRollback(tx);
        const operator = await plantOperator(tx, OPERATOR_ADDRESS);
        const removedHost = await signUpHost(tx, OWNER_ADDRESS);
        await plantRequest(tx, removedHost, "0821-9999-0000", "rejected", "dewi@acme.example");
        await removeTrustOf(tx, operator, removedHost);
        const dewi = await signUpHostWithPhone(
          tx,
          "dewi.lokal@seed.lombakita.local",
          "0821-9999-0000",
        );

        const confirmed = await confirmOrganizationEmail(tx, dewi, "dewi@acme.example");

        expect(confirmed).toEqual({
          email: "dewi@acme.example",
          trustSource: "organization_email",
        });
        expect(await tierOf(tx, dewi)).toBe("elevated");
        expect(await findRemovedHostMatch(tx, dewi)).toBeNull();
      });
    });
  },
);
