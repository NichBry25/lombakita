// @vitest-environment node

// The publish press and the host check it opens, against real rows in a rolled-back transaction.
// Accounts come through the real sign-up, code verification and host step services, workspaces
// and drafts through the real institution and competition services, and each press through the
// real publish route. A row is planted directly only where this file does not drive its writer,
// and each such helper says so. The last describe commits, because two presses at once need two
// connections.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, asc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const mocks = vi.hoisted(() => ({
  sentCodes: [] as Array<{ email: string; code: string }>,
  windowCounts: new Map<string, number>(),
}));

// The route reads the pooled connection and the session cookie, and this process has neither. Both
// are staged per press and reset before each test.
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
  sendOrganizationEmailCode: async () => undefined,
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
    enqueueRegistrationConfirmed: vi.fn(async () => ({})),
    enqueueInstitutionInvitationDispatch: vi.fn(async () => ({})),
    enqueueRecruiterVerificationRejected: vi.fn(async () => ({})),
  };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => {
    if (!routeState.actorUserId) throw new Error("the publish route ran with no session staged");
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
  NEW_INSTITUTION_DEFAULT_STATUS,
  createInstitutionWorkspaceForUser,
} from "@/server/institution-workspace/institution-service";
import { changeMemberRole } from "@/server/institution-members/member-service";
import {
  acceptInstitutionInvitationForUser,
  createInstitutionInvitation,
} from "@/server/institution-invitations/invitation-service";
import {
  createCompetitionDraft,
  softDeleteCompetitionDraft,
  unpublishCompetition,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { readCompetitionLastEditedAt } from "@/server/competitions/competition-part-edits";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import {
  setCompetitionFee,
  setCompetitionPaymentWindow,
} from "@/server/competitions/competition-fee-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { setCompetitionPrizesForEditor } from "@/server/competitions/competition-prizes-service";
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import {
  insertHostedCategory,
  loadHostedCategories,
} from "@/server/competitions/hosted-cabang-store";
import { dateAndTimeOf } from "@/server/reposts/repost-category-store";
import { resolveCompetitionPublishReadiness } from "@/server/competitions/competition-publish-readiness";
import { setCompetitionRequiredDocumentsForEditor } from "@/server/competitions/competition-required-documents-service";
import { setCompetitionRoundsForEditor } from "@/server/competitions/competition-rounds-service";
import { setCompetitionTopicsForEditor } from "@/server/competitions/competition-topics-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import {
  publishOrOpenHostCheck,
  readHostCheckStateForActor,
  withdrawHostCheck,
} from "./host-check-service";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import { decideHostCheck } from "./host-check-decision-service";
import { raiseEligibleHostInTransaction } from "./host-trust-service";
import { WITHDRAWN_BY_HOST_CLOSE_REASON } from "./host-check-drafts";
import { DELETE as withdrawRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/host-check/route";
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
  mocks.windowCounts.clear();
  routeState.transaction = null;
  routeState.actorUserId = null;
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

// Planted directly: the host step trusts a confirmed sign-in email on an organization domain at
// once, so only an older account holds the host role on such a domain without trust.
const signUpLegacyHost = async (tx: Database, address: string): Promise<string> => {
  const userId = await signUpParticipant(tx, address);
  await tx
    .update(schema.users)
    .set({ recruiterVerifiedAt: new Date(), recruiterVerificationTier: "minimal" })
    .where(eq(schema.users.id, userId));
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

// Planted directly: a stand-in for a removal from the workspace, which this file does not drive.
const plantMembershipEnded = async (
  tx: Database,
  institutionId: string,
  userId: string,
): Promise<void> => {
  await tx
    .update(schema.institutionMemberships)
    .set({ status: "inactive" })
    .where(
      and(
        eq(schema.institutionMemberships.institutionId, institutionId),
        eq(schema.institutionMemberships.userId, userId),
      ),
    );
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

// Planted directly: a stand-in for the owner's price setting, which this file does not drive. The
// paid publish gate reads the waves of the first cabang.
const plantPaidPrice = async (tx: Database, competitionId: string): Promise<void> => {
  await tx
    .update(schema.competitions)
    .set({ feeAmount: 50_000, feeCurrency: "IDR" })
    .where(eq(schema.competitions.id, competitionId));
  const [cabang] = await tx
    .select({ id: schema.competitionCategories.id })
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId));
  await tx
    .update(schema.competitionCategories)
    .set({ feeState: "stated" })
    .where(eq(schema.competitionCategories.id, cabang!.id));
  await tx
    .insert(schema.competitionCategoryFeeWaves)
    .values({ categoryId: cabang!.id, position: 0, amount: 50_000, endsOn: null });
};

// Planted directly: a stand-in for a staff verification of the institution, which this file does not drive.
const plantInstitutionVerified = async (tx: Database, institutionId: string): Promise<void> => {
  await tx
    .update(schema.institutions)
    .set({ verificationStatus: "verified" })
    .where(eq(schema.institutions.id, institutionId));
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

// Planted directly: a host request without a draft, closed as migration 0071 closes it.
const plantClosedRequestWithoutDraft = async (
  tx: Database,
  userId: string,
  fullName: string,
  mobileNumber: string,
): Promise<void> => {
  await tx.insert(schema.recruiterVerificationSubmissions).values({
    userId,
    fullName,
    mobileNumber,
    status: "rejected",
    rejectionReason: "Ditutup karena alur penyelenggara berubah.",
    resubmissionAllowed: false,
    reviewedAt: new Date(),
  });
};

// Planted directly: a stand-in for a staff turn-down of a host check, which this file does not drive.
const plantStaffTurnDown = async (
  tx: Database,
  userId: string,
  competitionId: string,
  reviewedAt: Date,
): Promise<void> => {
  await tx.insert(schema.recruiterVerificationSubmissions).values({
    userId,
    competitionId,
    fullName: "Rina Pratama",
    mobileNumber: "0812345678",
    status: "rejected",
    guidelineItem: "kontak-nyata",
    rejectionReason: "Nomor kontak tidak aktif.",
    resubmissionAllowed: false,
    reviewedAt,
  });
};

// Planted directly: a host with no participant details, which only accounts from before sign-up
// asked for them hold. Its sign-in email is unconfirmed, so no automatic source holds.
const plantHostWithoutParticipantDetails = async (tx: Database): Promise<string> => {
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: "lama.host@acme.example",
      username: `lama_host_${randomUUID().slice(0, 8)}`,
      role: "recruiter",
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "minimal",
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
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

// Planted directly: an approved host request without a draft, as older accounts hold.
const plantApprovedRequestWithoutDraft = async (tx: Database, userId: string): Promise<string> => {
  const [row] = await tx
    .insert(schema.recruiterVerificationSubmissions)
    .values({
      userId,
      fullName: "Rina Pratama",
      mobileNumber: "0812345678",
      status: "approved",
      reviewedAt: new Date(),
    })
    .returning({ id: schema.recruiterVerificationSubmissions.id });
  if (!row) throw new Error("No host request row");
  return row.id;
};

const createDraftMissing = async (
  tx: Database,
  authorId: string,
  institutionSlug: string,
  title: string,
  missing: "contact" | "audience",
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
  if (missing === "contact") {
    await setCompetitionEligibilityForEditor(authorId, draft.id, { audience: ["umum"] }, tx);
    await completeFirstCabang(tx, authorId, draft.id);
  }
  if (missing === "audience") {
    await replaceCompetitionContactsForEditor(
      authorId,
      draft.id,
      { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
      tx,
    );
  }
  return draft.id;
};

const submissionRowsOf = (tx: Database, userIds: string[]) =>
  tx
    .select()
    .from(schema.recruiterVerificationSubmissions)
    .where(inArray(schema.recruiterVerificationSubmissions.userId, userIds))
    .orderBy(schema.recruiterVerificationSubmissions.id);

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

const competitionStatusOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select({ status: schema.competitions.status })
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row.status;
};

const registrationStatusOf = async (tx: Database, registrationId: string) => {
  const [row] = await tx
    .select({ status: schema.competitionRegistrations.status })
    .from(schema.competitionRegistrations)
    .where(eq(schema.competitionRegistrations.id, registrationId));
  if (!row) throw new Error("No registration row");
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

const organizationEmailRowsOf = (tx: Database, userId: string) =>
  tx
    .select({
      email: schema.hostOrganizationEmails.email,
      domain: schema.hostOrganizationEmails.domain,
    })
    .from(schema.hostOrganizationEmails)
    .where(eq(schema.hostOrganizationEmails.userId, userId));

const hostCheckRowsOf = (tx: Database, userId: string) =>
  tx
    .select({
      competitionId: schema.recruiterVerificationSubmissions.competitionId,
      status: schema.recruiterVerificationSubmissions.status,
    })
    .from(schema.recruiterVerificationSubmissions)
    .where(eq(schema.recruiterVerificationSubmissions.userId, userId));

const openHostChecksOf = (tx: Database, userId: string) =>
  tx
    .select({
      competitionId: schema.recruiterVerificationSubmissions.competitionId,
      status: schema.recruiterVerificationSubmissions.status,
      fullName: schema.recruiterVerificationSubmissions.fullName,
      mobileNumber: schema.recruiterVerificationSubmissions.mobileNumber,
    })
    .from(schema.recruiterVerificationSubmissions)
    .where(
      and(
        eq(schema.recruiterVerificationSubmissions.userId, userId),
        inArray(schema.recruiterVerificationSubmissions.status, ["draft", "pending_review"]),
      ),
    );

const hostCheckRowOf = async (tx: Database, id: string) => {
  const [row] = await tx
    .select({
      status: schema.recruiterVerificationSubmissions.status,
      rejectionReason: schema.recruiterVerificationSubmissions.rejectionReason,
      guidelineItem: schema.recruiterVerificationSubmissions.guidelineItem,
      resubmissionAllowed: schema.recruiterVerificationSubmissions.resubmissionAllowed,
      reviewedAt: schema.recruiterVerificationSubmissions.reviewedAt,
    })
    .from(schema.recruiterVerificationSubmissions)
    .where(eq(schema.recruiterVerificationSubmissions.id, id));
  if (!row) throw new Error("No host check row");
  return row;
};

const activeMembershipRoleOf = async (
  tx: Database,
  institutionId: string,
  userId: string,
): Promise<string | null> => {
  const [row] = await tx
    .select({ membershipRole: schema.institutionMemberships.membershipRole })
    .from(schema.institutionMemberships)
    .where(
      and(
        eq(schema.institutionMemberships.institutionId, institutionId),
        eq(schema.institutionMemberships.userId, userId),
        eq(schema.institutionMemberships.status, "active"),
      ),
    );
  return row?.membershipRole ?? null;
};

const invitedRolesOf = async (tx: Database, institutionId: string): Promise<string[]> => {
  const rows = await tx
    .select({ invitedRole: schema.institutionInvitations.invitedRole })
    .from(schema.institutionInvitations)
    .where(eq(schema.institutionInvitations.institutionId, institutionId))
    .orderBy(asc(schema.institutionInvitations.createdAt));
  return rows.map((row) => row.invitedRole);
};

type PressBody = {
  competition?: { id: string; status: string };
  hostCheck?: { id: string; status: string; submittedAt: string };
  consentCarried?: boolean;
  error?: { code: string; message?: string; details?: { pendingCompetitionTitle?: string } };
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

const readinessOf = (tx: Database, actorUserId: string, competitionId: string) =>
  resolveCompetitionPublishReadiness(actorUserId, competitionId, tx);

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
    .where(eq(schema.financeFeeDisclosureAcknowledgements.competitionId, competitionId));

const expectedOpenCheck = (competitionId: string) => ({
  competitionId,
  status: "pending_review",
  fullName: "Rina Pratama",
  mobileNumber: "0812345678",
});

const expectedClosedCheck = (reason: string) => ({
  status: "rejected",
  rejectionReason: reason,
  guidelineItem: null,
  resubmissionAllowed: false,
  reviewedAt: expect.any(Date),
});

const TRUSTED_BY_SIGN_IN_EMAIL = "budi.host@acme.example";
const UNTRUSTED_HOST_ADDRESS = "rina.free@gmail.com";
const SECOND_UNTRUSTED_HOST_ADDRESS = "sari.free@gmail.com";
const CANDIDATE_ADDRESS = "dina.peserta@example.test";
const FIRST_TITLE = "Lomba Esai Nasional";
const SECOND_TITLE = "Lomba Poster Digital";
const THIRD_TITLE = "Lomba Fotografi Pelajar";
// The verified roles a host who took the host step carries in a session.
const ACCEPTING_ROLES = ["candidate", "recruiter"] as const;
const GONE_DRAFT_REASON = "Ditutup karena draf tidak lagi tersedia.";
const NEEDED_READINESS = {
  canPublish: true,
  blockers: [],
  hostCheck: { state: "needed" },
};
const NOT_NEEDED_READINESS = {
  canPublish: true,
  blockers: [],
  hostCheck: { state: "not_needed" },
};

describe.skipIf(skipWithoutDatabase)("the publish press (rolled back)", () => {
  it("opens a host check instead of publishing when an untrusted host presses publish", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);

      const pressed = await pressOn(tx, host, workspace, draft);

      expect(pressed.status).toBe(202);
      expect(pressed.body.hostCheck).toEqual({
        id: expect.any(String),
        status: "pending_review",
        submittedAt: expect.any(String),
      });
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await openHostChecksOf(tx, host)).toEqual([expectedOpenCheck(draft)]);
    });
  });

  it("publishes at once when a host trusted by its sign-in email presses publish", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);

      const pressed = await pressOn(tx, owner, workspace, draft);

      expect(pressed.status).toBe(200);
      expect(pressed.body.competition?.status).toBe("published");
      expect(await competitionStatusOf(tx, draft)).toBe("published");
      expect(await hostCheckRowsOf(tx, owner)).toEqual([]);
    });
  });

  it("trusts an older untrusted host on an organization domain at the press and publishes", async () => {
    await inRollback(async (tx) => {
      const host = await signUpLegacyHost(tx, "budi.lama@acme.example");
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);

      const pressed = await pressOn(tx, host, workspace, draft);

      expect(pressed.status).toBe(200);
      expect(await competitionStatusOf(tx, draft)).toBe("published");
      expect(await tierOf(tx, host)).toBe("elevated");
      expect(await organizationEmailRowsOf(tx, host)).toEqual([
        { email: "budi.lama@acme.example", domain: "acme.example" },
      ]);
      expect(await hostCheckRowsOf(tx, host)).toEqual([]);
    });
  });

  it("lets staff of a workspace whose owner is trusted publish, and sends that staff to a host check once the owner's trust is gone", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const first = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const second = await createPublishableDraft(tx, owner, workspace.slug, SECOND_TITLE);
      const staff = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, workspace.institutionId, staff, "institution_staff");

      const published = await pressOn(tx, staff, workspace, first);

      expect(published.status).toBe(200);
      expect(await competitionStatusOf(tx, first)).toBe("published");
      expect(await hostCheckRowsOf(tx, staff)).toEqual([]);

      await plantTrustRemoval(tx, owner);
      const sent = await pressOn(tx, staff, workspace, second);

      expect(sent.status).toBe(202);
      expect(await competitionStatusOf(tx, second)).toBe("draft");
      expect(await openHostChecksOf(tx, staff)).toEqual([expectedOpenCheck(second)]);
    });
  });

  it("opens a host check for staff whose trust staff removed, even in a workspace whose owner is trusted", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const staff = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, workspace.institutionId, staff, "institution_staff");
      await plantTrustRemoval(tx, staff);

      const pressed = await pressOn(tx, staff, workspace, draft);

      expect(pressed.status).toBe(202);
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await openHostChecksOf(tx, staff)).toEqual([expectedOpenCheck(draft)]);
    });
  });

  it("keeps a draft behind a host check when the actor's only trusted owner runs another institution", async () => {
    await inRollback(async (tx) => {
      const ownerA = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const workspaceA = await ownWorkspace(tx, ownerA);
      const draftA = await createPublishableDraft(tx, ownerA, workspaceA.slug, FIRST_TITLE);
      const ownerB = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspaceB = await ownWorkspace(tx, ownerB);
      const actor = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, workspaceA.institutionId, actor, "institution_staff");
      await plantMembership(tx, workspaceB.institutionId, actor, "institution_staff");

      const pressed = await pressOn(tx, actor, workspaceA, draftA);

      expect(pressed.status).toBe(202);
      expect(await competitionStatusOf(tx, draftA)).toBe("draft");
      expect(await openHostChecksOf(tx, actor)).toEqual([expectedOpenCheck(draftA)]);
    });
  });

  it("refuses an institution_member and writes no trust and no host check", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const member = await signUpLegacyHost(tx, "dina.lama@acme.example");
      await plantMembership(tx, workspace.institutionId, member, "institution_member");

      const pressed = await pressOn(tx, member, workspace, draft);

      expect(pressed.status).toBe(403);
      expect(pressed.body.error?.code).toBe("forbidden");
      expect(await tierOf(tx, member)).toBe("minimal");
      expect(await organizationEmailRowsOf(tx, member)).toEqual([]);
      expect(await hostCheckRowsOf(tx, member)).toEqual([]);
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
    });
  });

  it("refuses a host who runs another workspace, by membership and by the route's workspace check, and writes no trust", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const stranger = await signUpLegacyHost(tx, "dina.lama@acme.example");
      const strangerWorkspace = await ownWorkspace(tx, stranger);

      const byMembership = await pressOn(tx, stranger, workspace, draft);
      const bySlug = await pressPublishThroughRoute(tx, stranger, strangerWorkspace.slug, draft);

      expect(byMembership.status).toBe(403);
      expect(byMembership.body.error?.code).toBe("forbidden");
      expect(bySlug.status).toBe(404);
      expect(bySlug.body.error?.code).toBe("competition_not_found");
      expect(await tierOf(tx, stranger)).toBe("minimal");
      expect(await organizationEmailRowsOf(tx, stranger)).toEqual([]);
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
    });
  });

  it("refuses an operational account that holds the old host timestamps and writes no trust", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const operator = await signUpLegacyHost(tx, "ops.host@acme.example");
      await tx
        .update(schema.users)
        .set({ role: "platform_ops" })
        .where(eq(schema.users.id, operator));

      const pressed = await pressOn(tx, operator, workspace, draft);

      expect(pressed.status).toBe(403);
      expect(pressed.body.error?.code).toBe("forbidden");
      expect(await tierOf(tx, operator)).toBe("minimal");
      expect(await organizationEmailRowsOf(tx, operator)).toEqual([]);
    });
  });

  it("closes an open host request without a draft and opens the host check in the same press", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const requestId = await plantOpenRequestWithoutDraft(tx, host);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);

      const pressed = await pressOn(tx, host, workspace, draft);

      expect(pressed.status).toBe(202);
      expect(await hostCheckRowOf(tx, requestId)).toEqual(
        expectedClosedCheck("Ditutup karena alur penyelenggara berubah."),
      );
      expect(await openHostChecksOf(tx, host)).toEqual([expectedOpenCheck(draft)]);
    });
  });

  it("answers a second press on the same draft with the same host check", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);

      const first = await pressOn(tx, host, workspace, draft);
      const second = await pressOn(tx, host, workspace, draft);

      expect(first.status).toBe(202);
      expect(second.status).toBe(202);
      expect(second.body.hostCheck?.id).toBe(first.body.hostCheck?.id);
      expect(await openHostChecksOf(tx, host)).toEqual([expectedOpenCheck(draft)]);
    });
  });

  it("refuses a press on a second draft while the first waits for its host check, and names the first", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const first = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);
      const second = await createPublishableDraft(tx, host, workspace.slug, SECOND_TITLE);
      await pressOn(tx, host, workspace, first);

      const pressed = await pressOn(tx, host, workspace, second);

      expect(pressed.status).toBe(409);
      expect(pressed.body.error?.code).toBe("host_check_pending_other_draft");
      expect(pressed.body.error?.details).toEqual({ pendingCompetitionTitle: FIRST_TITLE });
      expect(await competitionStatusOf(tx, second)).toBe("draft");
      expect(await openHostChecksOf(tx, host)).toEqual([expectedOpenCheck(first)]);
    });
  });

  it("names no draft of a workspace the host has left, in the refusal and in readiness", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const theirs = await createPublishableDraft(tx, owner, ownerWorkspace.slug, FIRST_TITLE);
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const hostWorkspace = await ownWorkspace(tx, host);
      const mine = await createPublishableDraft(tx, host, hostWorkspace.slug, SECOND_TITLE);
      await plantMembership(tx, ownerWorkspace.institutionId, host, "institution_staff");
      const sent = await pressOn(tx, host, ownerWorkspace, theirs);
      expect(sent.status).toBe(202);
      await plantMembershipEnded(tx, ownerWorkspace.institutionId, host);

      const pressed = await pressOn(tx, host, hostWorkspace, mine);

      expect(pressed.status).toBe(409);
      expect(pressed.body.error?.code).toBe("host_check_pending_other_draft");
      expect(pressed.body.error?.details).toBeUndefined();
      expect(await readinessOf(tx, host, mine)).toEqual({
        canPublish: true,
        blockers: [],
        hostCheck: { state: "pending_other_draft" },
      });
    });
  });

  it("closes the host check of a deleted draft and opens one on the next draft", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const first = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);
      const second = await createPublishableDraft(tx, host, workspace.slug, SECOND_TITLE);
      const opened = await pressOn(tx, host, workspace, first);
      await softDeleteCompetitionDraft(host, first, tx);

      const pressed = await pressOn(tx, host, workspace, second);

      expect(pressed.status).toBe(202);
      expect(await hostCheckRowOf(tx, opened.body.hostCheck!.id)).toEqual(
        expectedClosedCheck(GONE_DRAFT_REASON),
      );
      expect(await openHostChecksOf(tx, host)).toEqual([expectedOpenCheck(second)]);
    });
  });

  it("closes the host check of a draft the owner published and opens one on the next draft", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const first = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const second = await createPublishableDraft(tx, owner, workspace.slug, SECOND_TITLE);
      const staff = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, workspace.institutionId, staff, "institution_staff");
      await plantTrustRemoval(tx, staff);
      const opened = await pressOn(tx, staff, workspace, first);
      expect(opened.status).toBe(202);
      const ownerPress = await pressOn(tx, owner, workspace, first);
      expect(ownerPress.status).toBe(200);

      const pressed = await pressOn(tx, staff, workspace, second);

      expect(pressed.status).toBe(202);
      expect(await hostCheckRowOf(tx, opened.body.hostCheck!.id)).toEqual(
        expectedClosedCheck(GONE_DRAFT_REASON),
      );
      expect(await openHostChecksOf(tx, staff)).toEqual([expectedOpenCheck(second)]);
    });
  });

  it("answers an incomplete draft of an untrusted host with the checklist refusal and opens no host check", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createIncompleteDraft(tx, host, workspace.slug, FIRST_TITLE);

      const pressed = await pressOn(tx, host, workspace, draft);

      expect(pressed.status).toBe(422);
      expect(pressed.body.error?.code).toBe("competition_publish_validation_failed");
      expect(await hostCheckRowsOf(tx, host)).toEqual([]);
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
    });
  });

  it("a staff press on a paid draft opens the host check with its consent", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const feeRuleId = await plantPaidPublishGates(tx, workspace.institutionId);
      const waves = await savePaidCabangWaves(tx, owner, draft);
      const staff = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, workspace.institutionId, staff, "institution_staff");

      const pressed = await pressPublishThroughRoute(
        tx,
        staff,
        workspace.slug,
        draft,
        paidPressBody(feeRuleId, waves),
      );

      expect({ status: pressed.status, consentCarried: pressed.body.consentCarried }).toEqual({
        status: 202,
        consentCarried: true,
      });
      const consentRows = await feeConsentRowsOf(tx, pressed.body.hostCheck!.id);
      expect(
        consentRows.map((row) => ({
          consentedByUserId: row.consentedByUserId,
          consentedByRole: row.consentedByRole,
        })),
      ).toEqual(
        waves.map(() => ({ consentedByUserId: staff, consentedByRole: "institution_staff" })),
      );
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
    });
  });

  it("lets staff unpublish a live competition, which cancels its registration, and refuses an institution_member", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const ownerPress = await pressOn(tx, owner, workspace, draft);
      expect(ownerPress.status).toBe(200);
      const staff = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, workspace.institutionId, staff, "institution_staff");
      const member = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, workspace.institutionId, member, "institution_member");
      const candidate = await signUpParticipant(tx, CANDIDATE_ADDRESS);
      const registration = await createIndividualRegistration(candidate, draft, tx);

      await expect(unpublishCompetition(member, draft, tx)).rejects.toMatchObject({
        code: "forbidden",
        status: 403,
      });
      expect(await competitionStatusOf(tx, draft)).toBe("published");
      expect(await registrationStatusOf(tx, registration.id)).toBe("confirmed");

      const unpublished = await unpublishCompetition(staff, draft, tx);

      expect(unpublished.cancelledCount).toBe(1);
      expect(unpublished.competition.status).toBe("draft");
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await registrationStatusOf(tx, registration.id)).toBe("cancelled");
    });
  });

  it("refuses a press when the account has no name and phone to copy", async () => {
    await inRollback(async (tx) => {
      const host = await plantHostWithoutParticipantDetails(tx);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);

      const pressed = await pressOn(tx, host, workspace, draft);

      expect(pressed.status).toBe(422);
      expect(pressed.body.error?.code).toBe("host_check_contact_missing");
      expect(await hostCheckRowsOf(tx, host)).toEqual([]);
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
    });
  });

  it("copies the name and phone of the newest earlier host request when the account has no participant details", async () => {
    await inRollback(async (tx) => {
      const host = await plantHostWithoutParticipantDetails(tx);
      await plantClosedRequestWithoutDraft(tx, host, "Budi Lama", "081211112222");
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);

      const pressed = await pressOn(tx, host, workspace, draft);

      expect(pressed.status).toBe(202);
      expect(await openHostChecksOf(tx, host)).toEqual([
        {
          competitionId: draft,
          status: "pending_review",
          fullName: "Budi Lama",
          mobileNumber: "081211112222",
        },
      ]);
    });
  });

  it("reads no host check needed for a trusted owner and for staff of a trusted owner", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const staff = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, workspace.institutionId, staff, "institution_staff");

      expect(await readinessOf(tx, owner, draft)).toEqual(NOT_NEEDED_READINESS);
      expect(await readinessOf(tx, staff, draft)).toEqual(NOT_NEEDED_READINESS);
    });
  });

  it("reads no host check needed for an older host its sign-in email would trust, and needed once staff removed its trust", async () => {
    await inRollback(async (tx) => {
      const host = await signUpLegacyHost(tx, "budi.lama@acme.example");
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);

      expect(await readinessOf(tx, host, draft)).toEqual(NOT_NEEDED_READINESS);
      expect(await tierOf(tx, host)).toBe("minimal");
      expect(await organizationEmailRowsOf(tx, host)).toEqual([]);

      await plantTrustRemoval(tx, host);

      expect(await readinessOf(tx, host, draft)).toEqual({
        canPublish: true,
        blockers: [],
        hostCheck: { state: "needed", trustRemoved: true },
      });
    });
  });

  it("reads a host check needed for an untrusted host, then pending on the draft it sent", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);

      expect(await readinessOf(tx, host, draft)).toEqual(NEEDED_READINESS);

      const pressed = await pressOn(tx, host, workspace, draft);
      expect(pressed.status).toBe(202);

      expect(await readinessOf(tx, host, draft)).toEqual({
        canPublish: true,
        blockers: [],
        hostCheck: { state: "pending" },
      });
    });
  });

  it("reads the title of the draft that waits for its host check on another draft", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const first = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);
      const second = await createPublishableDraft(tx, host, workspace.slug, SECOND_TITLE);
      const pressed = await pressOn(tx, host, workspace, first);
      expect(pressed.status).toBe(202);

      expect(await readinessOf(tx, host, second)).toEqual({
        canPublish: true,
        blockers: [],
        hostCheck: { state: "pending_other_draft", competitionTitle: FIRST_TITLE },
      });
    });
  });

  it("reads a closed host request without a draft as no turn-down, and a staff turn-down as turned down", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantClosedRequestWithoutDraft(tx, host, "Rina Pratama", "0812345678");
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);

      expect(await readinessOf(tx, host, draft)).toEqual(NEEDED_READINESS);

      await plantStaffTurnDown(tx, host, draft, new Date(Date.now() - 60_000));

      expect(await readinessOf(tx, host, draft)).toEqual({
        canPublish: true,
        blockers: [],
        hostCheck: {
          state: "turned_down",
          guidelineItem: "kontak-nyata",
          note: "Nomor kontak tidak aktif.",
        },
      });
    });
  });

  it("keeps an earlier staff turn-down when a later host check closed because its draft went away", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const first = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);
      await plantStaffTurnDown(tx, host, first, new Date(Date.now() - 60_000));
      const firstPress = await pressOn(tx, host, workspace, first);
      expect(firstPress.status).toBe(202);
      await softDeleteCompetitionDraft(host, first, tx);
      const second = await createPublishableDraft(tx, host, workspace.slug, SECOND_TITLE);
      const secondPress = await pressOn(tx, host, workspace, second);
      expect(secondPress.status).toBe(202);
      await softDeleteCompetitionDraft(host, second, tx);
      const third = await createPublishableDraft(tx, host, workspace.slug, "Lomba Fotografi Alam");

      expect(await readinessOf(tx, host, third)).toEqual({
        canPublish: true,
        blockers: [],
        hostCheck: {
          state: "turned_down",
          guidelineItem: "kontak-nyata",
          note: "Nomor kontak tidak aktif.",
        },
      });
    });
  });

  it("leaves every host check row of other accounts alone when a host presses publish, and reads none of them", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const goneDraft = await createPublishableDraft(
        tx,
        owner,
        ownerWorkspace.slug,
        "Lomba Fotografi Alam",
      );
      const liveDraft = await createPublishableDraft(tx, owner, ownerWorkspace.slug, SECOND_TITLE);
      await softDeleteCompetitionDraft(owner, goneDraft, tx);
      const withLegacy = await signUpParticipant(tx, "dina.lama@example.test");
      await plantOpenRequestWithoutDraft(tx, withLegacy);
      const withGone = await signUpParticipant(tx, "eko.lama@example.test");
      await plantOpenCheck(tx, withGone, goneDraft);
      const withLive = await signUpParticipant(tx, "fajar@example.test");
      await plantOpenCheck(tx, withLive, liveDraft);
      const withTurnDown = await signUpParticipant(tx, "gita@example.test");
      await plantStaffTurnDown(tx, withTurnDown, liveDraft, new Date("2099-01-01T00:00:00Z"));
      const others = [withLegacy, withGone, withLive, withTurnDown];
      const before = await submissionRowsOf(tx, others);
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);

      expect(await readinessOf(tx, host, draft)).toEqual(NEEDED_READINESS);

      const pressed = await pressOn(tx, host, workspace, draft);

      expect(pressed.status).toBe(202);
      expect(await submissionRowsOf(tx, others)).toEqual(before);
      expect(await readinessOf(tx, host, draft)).toEqual({
        canPublish: true,
        blockers: [],
        hostCheck: { state: "pending" },
      });
    });
  });

  it("names no draft of a workspace where the host was moved down to institution_member, in the refusal and in readiness", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const ownerWorkspace = await ownWorkspace(tx, owner);
      const theirs = await createPublishableDraft(tx, owner, ownerWorkspace.slug, FIRST_TITLE);
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const hostWorkspace = await ownWorkspace(tx, host);
      const mine = await createPublishableDraft(tx, host, hostWorkspace.slug, SECOND_TITLE);
      await plantMembership(tx, ownerWorkspace.institutionId, host, "institution_staff");
      const sent = await pressOn(tx, host, ownerWorkspace, theirs);
      expect(sent.status).toBe(202);
      const membershipId = await membershipIdOf(tx, ownerWorkspace.institutionId, host);
      await changeMemberRole(owner, ownerWorkspace.slug, membershipId, "institution_member", tx);

      const pressed = await pressOn(tx, host, hostWorkspace, mine);

      expect(pressed.status).toBe(409);
      expect(pressed.body.error?.code).toBe("host_check_pending_other_draft");
      expect(pressed.body.error?.details).toBeUndefined();
      expect(await readinessOf(tx, host, mine)).toEqual({
        canPublish: true,
        blockers: [],
        hostCheck: { state: "pending_other_draft" },
      });
    });
  });

  it("keeps an approved host request without a draft approved when the host presses publish", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const approvedId = await plantApprovedRequestWithoutDraft(tx, host);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);

      const pressed = await pressOn(tx, host, workspace, draft);

      expect(pressed.status).toBe(202);
      expect(await hostCheckRowOf(tx, approvedId)).toEqual({
        status: "approved",
        rejectionReason: null,
        guidelineItem: null,
        resubmissionAllowed: true,
        reviewedAt: expect.any(Date),
      });
    });
  });

  it("answers a draft without an organizer contact with the contact refusal and opens no host check", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createDraftMissing(tx, host, workspace.slug, FIRST_TITLE, "contact");

      const pressed = await pressOn(tx, host, workspace, draft);

      expect(pressed.status).toBe(422);
      expect(pressed.body.error?.code).toBe("competition_organizer_contact_missing");
      expect(await hostCheckRowsOf(tx, host)).toEqual([]);
    });
  });

  it("answers a draft whose cabang has no audience with the checklist refusal and opens no host check", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createDraftMissing(tx, host, workspace.slug, FIRST_TITLE, "audience");

      const pressed = await pressOn(tx, host, workspace, draft);

      expect(pressed.status).toBe(422);
      expect(pressed.body.error?.code).toBe("competition_publish_validation_failed");
      expect(await hostCheckRowsOf(tx, host)).toEqual([]);
    });
  });

  it("refuses an untrusted staff press on a paid draft without the fee consent and opens no host check", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      await plantPaidPrice(tx, draft);
      await plantInstitutionVerified(tx, workspace.institutionId);
      const staff = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, workspace.institutionId, staff, "institution_staff");

      const pressed = await pressOn(tx, staff, workspace, draft);

      expect(pressed.status).toBe(422);
      expect(pressed.body.error?.code).toBe("competition_fee_disclosure_required");
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await openHostChecksOf(tx, staff)).toEqual([]);
    });
  });

  it("opens a host check for an untrusted host's team draft of a personal workspace", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);
      const [firstCabang] = await loadHostedCategories(tx, draft);
      await setHostedCategoriesForEditor(
        host,
        draft,
        { categories: [{ ...firstCabang!, mode: "team", minTeamSize: 2, maxTeamSize: 4 }] },
        tx,
      );
      // Planted directly: the publish press still reads the mode and team sizes of the competition row.
      await tx
        .update(schema.competitions)
        .set({ mode: "team", minTeamSize: 2, maxTeamSize: 4 })
        .where(eq(schema.competitions.id, draft));

      const pressed = await pressOn(tx, host, workspace, draft);

      const [editedCabang] = await loadHostedCategories(tx, draft);
      expect(editedCabang!.mode).toBe("team");
      expect(pressed.status).toBe(202);
      expect(await openHostChecksOf(tx, host)).toEqual([expectedOpenCheck(draft)]);
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
    });
  });

  it("lets a trusted host create a team draft in a personal workspace and publish it", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createCompetitionDraft(
        owner,
        {
          institutionSlug: workspace.slug,
          title: FIRST_TITLE,
          description: "Deskripsi lomba untuk pengujian.",
          slug: null,
          topics: ["hackathon"],
          mode: "team",
          minTeamSize: 2,
          maxTeamSize: 4,
          ...validTimeline(),
        },
        tx,
      );
      await updateCompetitionDraft(owner, draft.id, { location: "online" }, tx);
      await setCompetitionEligibilityForEditor(owner, draft.id, { audience: ["umum"] }, tx);
      await completeFirstCabang(tx, owner, draft.id);
      await replaceCompetitionContactsForEditor(
        owner,
        draft.id,
        { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
        tx,
      );

      const pressed = await pressOn(tx, owner, workspace, draft.id);

      expect(draft.mode).toBe("team");
      expect(draft.minTeamSize).toBe(2);
      expect(draft.maxTeamSize).toBe(4);
      expect(pressed.status).toBe(200);
      expect(pressed.body.competition?.status).toBe("published");
      expect(await competitionStatusOf(tx, draft.id)).toBe("published");
      expect(await hostCheckRowsOf(tx, owner)).toEqual([]);
    });
  });

  it("lets a trusted host publish a third competition of a personal workspace", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const first = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const second = await createPublishableDraft(tx, owner, workspace.slug, SECOND_TITLE);
      const third = await createPublishableDraft(tx, owner, workspace.slug, THIRD_TITLE);
      const firstPress = await pressOn(tx, owner, workspace, first);
      const secondPress = await pressOn(tx, owner, workspace, second);

      const readiness = await readinessOf(tx, owner, third);
      const thirdPress = await pressOn(tx, owner, workspace, third);

      expect(firstPress.status).toBe(200);
      expect(secondPress.status).toBe(200);
      expect(readiness).toEqual(NOT_NEEDED_READINESS);
      expect(thirdPress.status).toBe(200);
      expect(await competitionStatusOf(tx, third)).toBe("published");
      expect(await hostCheckRowsOf(tx, owner)).toEqual([]);
    });
  });

  it("refuses a paid draft of a personal workspace that is not verified and opens no host check", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      await plantPaidPrice(tx, draft);

      const pressed = await pressOn(tx, owner, workspace, draft);

      expect(pressed.status).toBe(422);
      expect(pressed.body.error?.code).toBe("competition_institution_not_verified");
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
      expect(await hostCheckRowsOf(tx, owner)).toEqual([]);
    });
  });

  it("lets a host invited as staff of a personal workspace publish under its trusted owner", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const staff = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const invitation = await createInstitutionInvitation(
        owner,
        workspace.slug,
        { invitedIdentifier: UNTRUSTED_HOST_ADDRESS, invitedRole: "institution_staff" },
        tx,
      );
      await acceptInstitutionInvitationForUser(invitation.id, staff, [...ACCEPTING_ROLES], tx);
      const draft = await createPublishableDraft(tx, staff, workspace.slug, FIRST_TITLE);

      const pressed = await pressOn(tx, staff, workspace, draft);

      expect(await activeMembershipRoleOf(tx, workspace.institutionId, staff)).toBe(
        "institution_staff",
      );
      expect(pressed.status).toBe(200);
      expect(await competitionStatusOf(tx, draft)).toBe("published");
      expect(await hostCheckRowsOf(tx, staff)).toEqual([]);
    });
  });

  it("refuses an invitation sent by a member of a personal workspace and writes no invitation", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, TRUSTED_BY_SIGN_IN_EMAIL);
      const workspace = await ownWorkspace(tx, owner);
      const member = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      const memberInvitation = await createInstitutionInvitation(
        owner,
        workspace.slug,
        { invitedIdentifier: SECOND_UNTRUSTED_HOST_ADDRESS, invitedRole: "institution_member" },
        tx,
      );
      await acceptInstitutionInvitationForUser(
        memberInvitation.id,
        member,
        [...ACCEPTING_ROLES],
        tx,
      );
      await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);

      const refused = createInstitutionInvitation(
        member,
        workspace.slug,
        { invitedIdentifier: UNTRUSTED_HOST_ADDRESS, invitedRole: "institution_staff" },
        tx,
      );

      await expect(refused).rejects.toMatchObject({ code: "forbidden", status: 403 });
      expect(await activeMembershipRoleOf(tx, workspace.institutionId, member)).toBe(
        "institution_member",
      );
      expect(await invitedRolesOf(tx, workspace.institutionId)).toEqual(["institution_member"]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the fee consent of a first paid press (rolled back)", () => {
  it("a new host's first paid press stores the consent with the check", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const feeRuleId = await plantPaidPublishGates(tx, workspace.institutionId);
      const waves = await savePaidCabangWaves(tx, owner, draft);

      const pressed = await pressPublishThroughRoute(
        tx,
        owner,
        workspace.slug,
        draft,
        paidPressBody(feeRuleId, waves),
      );

      expect({ status: pressed.status, consentCarried: pressed.body.consentCarried }).toEqual({
        status: 202,
        consentCarried: true,
      });
      const checkId = pressed.body.hostCheck!.id;
      const consentRows = await feeConsentRowsOf(tx, checkId);
      expect(
        consentRows.map((row) => ({
          checkId: row.checkId,
          competitionId: row.competitionId,
          categoryId: row.categoryId,
          wavePosition: row.wavePosition,
          feeRuleId: row.feeRuleId,
          feeBasisPoints: row.feeBasisPoints,
          feeFlatAmount: row.feeFlatAmount,
          feeAmount: row.feeAmount,
          consentedByUserId: row.consentedByUserId,
        })),
      ).toEqual(
        waves.map((wave) => ({
          checkId,
          competitionId: draft,
          categoryId: wave.categoryId,
          wavePosition: wave.wavePosition,
          feeRuleId,
          feeBasisPoints: 250,
          feeFlatAmount: 0,
          feeAmount: wave.amount,
          consentedByUserId: owner,
        })),
      );
      expect(await acknowledgementRowsOf(tx, draft)).toEqual([]);
      expect(await competitionStatusOf(tx, draft)).toBe("draft");
    });
  });

  it("a press for a check refuses content saved after the page was read", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const feeRuleId = await plantPaidPublishGates(tx, workspace.institutionId);
      const waves = await savePaidCabangWaves(tx, owner, draft);
      const seenBefore = await readCompetitionLastEditedAt(tx, draft);
      await updateCompetitionDraft(owner, draft, { title: SECOND_TITLE }, tx);

      const refused = await pressPublishThroughRoute(tx, owner, workspace.slug, draft, {
        ...paidPressBody(feeRuleId, waves),
        seenLastEditedAt: seenBefore,
      });

      expect({
        status: refused.status,
        code: refused.body.error?.code,
        openChecks: await openHostChecksOf(tx, owner),
        consentRows: await tx
          .select()
          .from(schema.hostCheckFeeConsents)
          .where(eq(schema.hostCheckFeeConsents.competitionId, draft)),
        competitionStatus: await competitionStatusOf(tx, draft),
      }).toEqual({
        status: 409,
        code: "competition_changed_since_seen",
        openChecks: [],
        consentRows: [],
        competitionStatus: "draft",
      });

      const pressed = await pressPublishThroughRoute(tx, owner, workspace.slug, draft, {
        ...paidPressBody(feeRuleId, waves),
        seenLastEditedAt: await readCompetitionLastEditedAt(tx, draft),
      });

      expect(pressed.status).toBe(202);
      expect(await openHostChecksOf(tx, owner)).toEqual([expectedOpenCheck(draft)]);
    });
  });

  it("a press with the current time stores the check and its consent", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const feeRuleId = await plantPaidPublishGates(tx, workspace.institutionId);
      const waves = await savePaidCabangWaves(tx, owner, draft);
      const seenLastEditedAt = await readCompetitionLastEditedAt(tx, draft);

      const pressed = await pressPublishThroughRoute(tx, owner, workspace.slug, draft, {
        ...paidPressBody(feeRuleId, waves),
        seenLastEditedAt,
      });

      expect(seenLastEditedAt).toEqual(expect.any(String));
      expect({ status: pressed.status, consentCarried: pressed.body.consentCarried }).toEqual({
        status: 202,
        consentCarried: true,
      });
      expect(await openHostChecksOf(tx, owner)).toEqual([expectedOpenCheck(draft)]);
      expect(await feeConsentRowsOf(tx, pressed.body.hostCheck!.id)).toHaveLength(waves.length);
    });
  });

  it("a press that meets an existing check stores no consent", async () => {
    await inRollback(async (tx) => {
      const owner = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, owner);
      const draft = await createPublishableDraft(tx, owner, workspace.slug, FIRST_TITLE);
      const feeRuleId = await plantPaidPublishGates(tx, workspace.institutionId);
      const waves = await savePaidCabangWaves(tx, owner, draft);
      const staff = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
      await plantMembership(tx, workspace.institutionId, staff, "institution_staff");
      const staffCheckId = await plantOpenCheck(tx, staff, draft);

      const pressed = await pressPublishThroughRoute(
        tx,
        owner,
        workspace.slug,
        draft,
        paidPressBody(feeRuleId, waves),
      );

      expect({
        status: pressed.status,
        consentCarried: pressed.body.consentCarried,
        checkId: pressed.body.hostCheck?.id,
      }).toEqual({ status: 202, consentCarried: false, checkId: staffCheckId });
      expect(await feeConsentRowsOf(tx, staffCheckId)).toEqual([]);
      expect(await openHostChecksOf(tx, owner)).toEqual([]);
    });
  });
});

const RACE_MARKER = "hostcheckrace";

let raceClient: postgres.Sql | null = null;

const raceDatabase = (): Database => drizzle(raceClient!, { schema }) as unknown as Database;

let raceSeedCounter = 0;
const nextRaceSeedId = (): string => `${Date.now().toString(36)}${raceSeedCounter++}`;

// Deletes every row any run of this file committed, matched by marker, so it also removes what a
// crashed run left behind. Drafts and memberships go with their workspace, and host checks and
// participant details with their account, by the foreign keys. The platform ops audit rows of a
// staff decision go first, because that table restricts the deletion of an account it names, and
// so do the fee consents and the fee rules of a paid draft for their accounts and workspaces.
const sweepRaceRows = async (): Promise<void> => {
  if (!raceClient) return;
  await raceClient`
    delete from host_check_fee_consents
    where consented_by_user_id in (select id from users where username like ${`${RACE_MARKER}_%`})`;
  await raceClient`
    delete from finance_fee_rules
    where institution_id in (select id from institutions where slug like ${`${RACE_MARKER}-%`})`;
  await raceClient`
    delete from platform_ops_audit_logs
    where actor_user_id in (select id from users where username like ${`${RACE_MARKER}_%`})
      or target_user_id in (select id from users where username like ${`${RACE_MARKER}_%`})`;
  await raceClient`delete from institutions where slug like ${`${RACE_MARKER}-%`}`;
  await raceClient`delete from users where username like ${`${RACE_MARKER}_%`}`;
};

const purgeRaceRowsOnSignal = () => {
  void sweepRaceRows().catch(() => undefined);
};

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

const settle = <T>(work: Promise<T>): Promise<Settled<T>> =>
  work.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );

// Planted directly and committed: an untrusted host with participant details, its workspace and one
// complete draft. Two connections cannot share a rolled-back transaction.
const seedRaceDraft = async (): Promise<{
  hostId: string;
  institutionId: string;
  institutionSlug: string;
  competitionId: string;
}> => {
  const raceDb = raceDatabase();
  const id = nextRaceSeedId();
  const username = `${RACE_MARKER}_host_${id}`;
  const [host] = await raceDb
    .insert(schema.users)
    .values({
      email: `${username}@example.test`,
      username,
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "minimal",
    })
    .returning({ id: schema.users.id });
  await raceDb.insert(schema.candidateProfiles).values({
    userId: host!.id,
    fullName: "Rina Pratama",
    phoneNumber: "0812345678",
    occupation: "college_student",
    dateOfBirth: "2000-01-15",
  });
  const institutionSlug = `${RACE_MARKER}-${id}`;
  const [institution] = await raceDb
    .insert(schema.institutions)
    .values({
      slug: institutionSlug,
      institutionType: "company",
      displayName: "Race Fixture",
      status: NEW_INSTITUTION_DEFAULT_STATUS,
      verificationStatus: "pending_verification",
    })
    .returning({ id: schema.institutions.id });
  await raceDb.insert(schema.institutionMemberships).values({
    institutionId: institution!.id,
    userId: host!.id,
    membershipRole: "institution_owner",
    status: "active",
  });
  const timeline = validTimeline();
  const [competition] = await raceDb
    .insert(schema.competitions)
    .values({
      institutionId: institution!.id,
      slug: "race-draft",
      title: "Lomba Esai Nasional",
      description: "Deskripsi lomba untuk pengujian.",
      mode: "individual",
      location: "online",
      audience: ["umum"],
      status: "draft",
      ...timeline,
    })
    .returning({ id: schema.competitions.id });
  await raceDb
    .insert(schema.competitionTopics)
    .values({ competitionId: competition!.id, topic: "hackathon", position: 0 });
  await raceDb.insert(schema.competitionContacts).values({
    competitionId: competition!.id,
    name: "Panitia Uji",
    phone: "6281234567890",
    roleLabel: "Panitia",
  });
  await insertHostedCategory(
    raceDb,
    competition!.id,
    {
      id: null,
      title: "Lomba Esai Nasional",
      registrationEnd: dateAndTimeOf(timeline.registrationEndAt, true),
      submissionDeadline: dateAndTimeOf(timeline.eventEndAt, true),
      audience: ["umum"],
      mode: "individual",
      minTeamSize: null,
      maxTeamSize: null,
      feeState: "free",
      feeBasis: null,
      feeWaves: [],
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      topics: ["hackathon"],
      description: null,
      minimumParticipantEntries: null,
      resultAnnouncement: dateAndTimeOf(timeline.resultAnnouncementAt, true),
    },
    0,
  );
  return {
    hostId: host!.id,
    institutionId: institution!.id,
    institutionSlug,
    competitionId: competition!.id,
  };
};

// Runs a real title save to the end of its writes and holds its transaction open, with its row
// lock on the competition, until commit is called.
const holdTitleSaveOpen = async (authorId: string, competitionId: string, title: string) => {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let markWritten!: (holderPid: number) => void;
  const written = new Promise<number>((resolve) => (markWritten = resolve));
  const saved = raceDatabase().transaction(async (tx) => {
    const [holder] = await tx.execute(sql`select pg_backend_pid() as pid`);
    await updateCompetitionDraft(authorId, competitionId, { title }, tx as unknown as Database);
    markWritten(Number(holder!.pid));
    await released;
  });
  const endedEarly = saved.then((): never => {
    throw new Error("the title save ended before it was held");
  });
  const holderPid = await Promise.race([written, endedEarly]);
  endedEarly.catch(() => undefined);
  const commit = async (): Promise<void> => {
    release();
    await saved;
  };
  return { holderPid, commit };
};

// Planted directly and committed: a second untrusted staff member of the workspace, with
// participant details, so two members can press publish on one draft.
const seedRaceStaffMember = async (institutionId: string): Promise<string> => {
  const raceDb = raceDatabase();
  const username = `${RACE_MARKER}_staff_${nextRaceSeedId()}`;
  const [staff] = await raceDb
    .insert(schema.users)
    .values({
      email: `${username}@example.test`,
      username,
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "minimal",
    })
    .returning({ id: schema.users.id });
  await raceDb.insert(schema.candidateProfiles).values({
    userId: staff!.id,
    fullName: "Sari Wulandari",
    phoneNumber: "0812345679",
    occupation: "college_student",
    dateOfBirth: "2000-02-15",
  });
  await raceDb.insert(schema.institutionMemberships).values({
    institutionId,
    userId: staff!.id,
    membershipRole: "institution_staff",
    status: "active",
  });
  return staff!.id;
};

type RaceCheckRow = { id: string; user_id: string; status: string };

const readChecksOnDraft = async (competitionId: string): Promise<RaceCheckRow[]> =>
  raceClient!<RaceCheckRow[]>`
    select id, user_id, status from recruiter_verification_submissions
    where competition_id = ${competitionId}`;

const PRESS_REPEATS = 25;

// True while another connection holds a row lock on the competition that conflicts with FOR NO KEY
// UPDATE, which is the lock the guard takes. FOR KEY SHARE, which the insert of a child row holds
// through its foreign key, does not conflict with it.
const noKeyUpdateLockIsHeldOn = async (competitionId: string): Promise<boolean> => {
  try {
    await raceClient!`
      select id from competitions where id = ${competitionId} for no key update nowait`;
    return false;
  } catch (error) {
    if ((error as { code?: string }).code === "55P03") return true;
    throw error;
  }
};

const countOpenHostChecksOf = async (userId: string): Promise<number> => {
  const sqlClient = raceClient!;
  const rows = await sqlClient<{ count: string }[]>`
    select count(*) as count from recruiter_verification_submissions
    where user_id = ${userId} and status in ('draft', 'pending_review')`;
  return Number(rows[0]!.count);
};

const POSTGRES_DEADLOCK_CODE = "40P01";

// The messages of every outcome that Postgres aborted as a deadlock victim, so a failing assertion
// prints what the database said.
const deadlockMessagesOf = (outcomes: Array<Settled<unknown> | null>): string[] =>
  outcomes.flatMap((outcome) => {
    if (outcome === null || outcome.ok) return [];
    const driverError = findPostgresDriverError(outcome.error);
    if (driverError?.code !== POSTGRES_DEADLOCK_CODE) return [];
    return [`${driverError.code}: ${(driverError as { message?: string }).message}`];
  });

// Waits until some backend waits on a lock that the backend holderPid holds, so a forced order is
// proved to have reached the wait it names before the holder moves on.
const waitUntilBlockedBy = async (holderPid: number, waiter: string): Promise<void> => {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const blocked = await raceClient!<{ count: string }[]>`
      select count(*) as count from pg_stat_activity
      where datname = current_database() and ${holderPid}::int = any (pg_blocking_pids(pid))`;
    if (Number(blocked[0]!.count) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`${waiter}: no backend waited on backend ${holderPid} within 10 seconds`);
};

// Planted directly and committed: a platform_ops account, so the real staff decision can run.
const seedRaceOperator = async (): Promise<string> => {
  const username = `${RACE_MARKER}_ops_${nextRaceSeedId()}`;
  const [operator] = await raceDatabase()
    .insert(schema.users)
    .values({
      email: `${username}@example.test`,
      username,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  return operator!.id;
};

// The real press opens the check on a fresh draft. The host's email is confirmed after the press,
// because a confirmed email would trust the host at once, and a staff decision refuses a check of
// an address the account never proved.
const seedRaceDraftWithPendingCheck = async () => {
  const seeded = await seedRaceDraft();
  const pressed = await publishOrOpenHostCheck(seeded.hostId, seeded.competitionId, raceDatabase());
  if (pressed.outcome !== "host_check_opened") throw new Error("the press opened no host check");
  await raceClient!`update users set email_verified = now() where id = ${seeded.hostId}`;
  return { ...seeded, checkId: pressed.hostCheck.id };
};

type RaceCheckClosure = { status: string; guideline_item: string | null };

const readCheckClosure = async (checkId: string): Promise<RaceCheckClosure> => {
  const rows = await raceClient!<RaceCheckClosure[]>`
    select status, guideline_item from recruiter_verification_submissions where id = ${checkId}`;
  return rows[0]!;
};

const readSlugOf = async (competitionId: string): Promise<string> => {
  const rows = await raceClient!<{ slug: string }[]>`
    select slug from competitions where id = ${competitionId}`;
  return rows[0]!.slug;
};

// The type of postgres.js drops the template-tag call signature from a transaction handle, though
// the handle runs queries.
const taggedSqlOf = (transaction: postgres.TransactionSql): postgres.Sql =>
  transaction as unknown as postgres.Sql;

const SEEDED_SLUG = "race-draft";
const TURN_DOWN_INPUT = {
  decision: "turn_down",
  guidelineItem: "kontak-nyata",
  note: "Nomor kontak tidak aktif.",
} as const;

describe.skipIf(skipWithoutDatabase)(
  "the publish press under two presses at once (committed rows)",
  () => {
    beforeAll(async () => {
      raceClient = postgres(TEST_DATABASE_URL!, { max: 6 });
      await sweepRaceRows();
      process.on("SIGINT", purgeRaceRowsOnSignal);
      process.on("SIGTERM", purgeRaceRowsOnSignal);
    });

    // In afterEach so an assertion failing mid-test cannot skip the cleanup of committed rows.
    afterEach(async () => {
      await sweepRaceRows();
    });

    afterAll(async () => {
      process.off("SIGINT", purgeRaceRowsOnSignal);
      process.off("SIGTERM", purgeRaceRowsOnSignal);
      try {
        await sweepRaceRows();
        const users = await raceClient!<{ count: string }[]>`
          select count(*) as count from users where username like ${`${RACE_MARKER}_%`}`;
        const institutions = await raceClient!<{ count: string }[]>`
          select count(*) as count from institutions where slug like ${`${RACE_MARKER}-%`}`;
        expect(Number(users[0]!.count), "race accounts left behind").toBe(0);
        expect(Number(institutions[0]!.count), "race workspaces left behind").toBe(0);
      } finally {
        await raceClient?.end();
      }
    });

    it("gives two presses at once on one draft one host check and answers both with it", async () => {
      const { hostId, competitionId } = await seedRaceDraft();
      const raceDb = raceDatabase();

      const settled = await Promise.all([
        settle(publishOrOpenHostCheck(hostId, competitionId, raceDb)),
        settle(publishOrOpenHostCheck(hostId, competitionId, raceDb)),
      ]);

      expect(settled.map((outcome) => outcome.ok)).toEqual([true, true]);
      const hostCheckIds = settled.map((outcome) =>
        outcome.ok && outcome.value.outcome === "host_check_opened"
          ? outcome.value.hostCheck.id
          : null,
      );
      expect(hostCheckIds[0]).toEqual(expect.any(String));
      expect(hostCheckIds[1]).toBe(hostCheckIds[0]);
      expect(await countOpenHostChecksOf(hostId)).toBe(1);
    }, 60_000);

    it("a save that holds the competition while a press for a check waits is seen", async () => {
      await sweepRaceRows();
      try {
        const { hostId, institutionId, institutionSlug, competitionId } = await seedRaceDraft();
        const raceDb = raceDatabase();
        const feeRuleId = await plantPaidPublishGates(raceDb, institutionId);
        const waves = await savePaidCabangWaves(raceDb, hostId, competitionId);
        const seenLastEditedAt = await readCompetitionLastEditedAt(raceDb, competitionId);

        const save = await holdTitleSaveOpen(hostId, competitionId, SECOND_TITLE);
        const press = settle(
          pressPublishThroughRoute(raceDb, hostId, institutionSlug, competitionId, {
            ...paidPressBody(feeRuleId, waves),
            seenLastEditedAt,
          }),
        );
        try {
          await waitUntilBlockedBy(save.holderPid, "the press for a check");
        } finally {
          await save.commit();
          await press;
        }
        const pressed = await press;
        if (!pressed.ok) throw pressed.error;

        expect({
          status: pressed.value.status,
          code: pressed.value.body.error?.code,
          openChecks: await openHostChecksOf(raceDb, hostId),
          consentRows: await raceDb
            .select()
            .from(schema.hostCheckFeeConsents)
            .where(eq(schema.hostCheckFeeConsents.competitionId, competitionId)),
          competitionStatus: await competitionStatusOf(raceDb, competitionId),
        }).toEqual({
          status: 409,
          code: "competition_changed_since_seen",
          openChecks: [],
          consentRows: [],
          competitionStatus: "draft",
        });
      } finally {
        await sweepRaceRows();
      }
    }, 30_000);

    it(`gives two members pressing at once on one draft one pending check and no failed press, ${PRESS_REPEATS} times`, async () => {
      for (let repeat = 0; repeat < PRESS_REPEATS; repeat++) {
        try {
          const { hostId, institutionId, competitionId } = await seedRaceDraft();
          const staffId = await seedRaceStaffMember(institutionId);
          const raceDb = raceDatabase();

          const settled = await Promise.all([
            settle(publishOrOpenHostCheck(hostId, competitionId, raceDb)),
            settle(publishOrOpenHostCheck(staffId, competitionId, raceDb)),
          ]);

          const failures = settled.flatMap((outcome) => (outcome.ok ? [] : [outcome.error]));
          expect(failures, `repeat ${repeat}`).toEqual([]);
          const opened = settled.map((outcome) =>
            outcome.ok && outcome.value.outcome === "host_check_opened"
              ? outcome.value.hostCheck.id
              : null,
          );
          expect(opened[0], `repeat ${repeat}`).toEqual(expect.any(String));
          expect(opened[1], `repeat ${repeat}`).toBe(opened[0]);

          const checks = await readChecksOnDraft(competitionId);
          expect(
            checks.map((check) => check.status),
            `repeat ${repeat}`,
          ).toEqual(["pending_review"]);
          expect(checks[0]!.id, `repeat ${repeat}`).toBe(opened[0]);
          expect(await countOpenHostChecksOf(checks[0]!.user_id), `repeat ${repeat}`).toBe(1);
          const loserId = checks[0]!.user_id === hostId ? staffId : hostId;
          expect(await countOpenHostChecksOf(loserId), `repeat ${repeat}`).toBe(0);
        } finally {
          await sweepRaceRows();
        }
      }
    }, 300_000);

    it(`smoke: an edit and a press that start together fail neither and leave the check pending, ${PRESS_REPEATS} times`, async () => {
      for (let repeat = 0; repeat < PRESS_REPEATS; repeat++) {
        try {
          const { hostId, competitionId } = await seedRaceDraft();
          const raceDb = raceDatabase();
          const before = await draftSnapshotOf(raceDb, competitionId);
          const newTitle = `Judul baru ${repeat}`;

          const [edit, press] = await Promise.all([
            settle(updateCompetitionDraft(hostId, competitionId, { title: newTitle }, raceDb)),
            settle(publishOrOpenHostCheck(hostId, competitionId, raceDb)),
          ]);

          expect(press.ok, `repeat ${repeat}`).toBe(true);
          const checks = await readChecksOnDraft(competitionId);
          expect(
            checks.map((check) => check.status),
            `repeat ${repeat}`,
          ).toEqual(["pending_review"]);
          const after = await draftSnapshotOf(raceDb, competitionId);
          if (edit.ok) {
            expect(after.competition?.title, `repeat ${repeat}`).toBe(newTitle);
            continue;
          }
          expect(edit.error, `repeat ${repeat}`).toMatchObject({
            code: "competition_host_check_pending",
            httpStatus: 409,
          });
          expect(after, `repeat ${repeat}`).toEqual(before);
        } finally {
          await sweepRaceRows();
        }
      }
    }, 300_000);

    it("takes the row lock on a published competition and on a draft, and refuses a draft under a check", async () => {
      const published = await seedRaceDraft();
      await raceClient!`update competitions set status = 'published' where id = ${published.competitionId}`;
      const draft = await seedRaceDraft();
      const documents = {
        documents: [{ title: "Surat pernyataan", note: null, scope: "each_member" }],
      };
      const raceDb = raceDatabase();

      const lockHeldOnPublished = await raceDb.transaction(async (tx) => {
        await setCompetitionRequiredDocumentsForEditor(
          published.hostId,
          published.competitionId,
          documents,
          tx as unknown as Database,
        );
        return noKeyUpdateLockIsHeldOn(published.competitionId);
      });
      const lockHeldOnDraft = await raceDb.transaction(async (tx) => {
        await setCompetitionRequiredDocumentsForEditor(
          draft.hostId,
          draft.competitionId,
          documents,
          tx as unknown as Database,
        );
        return noKeyUpdateLockIsHeldOn(draft.competitionId);
      });
      const publishedRows = await raceClient!<{ count: string }[]>`
        select count(*) as count from competition_required_documents
        where competition_id = ${published.competitionId}`;

      expect(Number(publishedRows[0]!.count)).toBe(1);
      expect(lockHeldOnPublished).toBe(true);
      expect(lockHeldOnDraft).toBe(true);

      const pressed = await publishOrOpenHostCheck(draft.hostId, draft.competitionId, raceDb);
      expect(pressed.outcome).toBe("host_check_opened");
      const refused = setCompetitionRequiredDocumentsForEditor(
        draft.hostId,
        draft.competitionId,
        { documents: [] },
        raceDb,
      );
      await expect(refused).rejects.toMatchObject({
        code: "competition_host_check_pending",
        httpStatus: 409,
      });
    }, 60_000);

    it("refuses a slug edit that meets a check being inserted and deadlocks neither side (forced order)", async () => {
      const { hostId, competitionId } = await seedRaceDraft();
      const raceDb = raceDatabase();
      const before = await draftSnapshotOf(raceDb, competitionId);
      const started: { edit?: Promise<Settled<unknown>> } = {};

      // Connection 1 plays a press: its check insert holds FOR KEY SHARE on the competition row
      // through the foreign key. The slug edit starts while it holds that share, and only then does
      // connection 1 take the FOR NO KEY UPDATE lock that a press takes after its insert.
      const press = await settle(
        raceClient!.begin(async (pressHandle) => {
          const pressTx = taggedSqlOf(pressHandle);
          const [backend] = await pressTx<{ pid: number }[]>`select pg_backend_pid() as pid`;
          await pressTx`
            insert into recruiter_verification_submissions
              (user_id, competition_id, full_name, mobile_number, status)
            values (${hostId}, ${competitionId}, 'Rina Pratama', '0812345678', 'pending_review')`;
          started.edit = settle(
            updateCompetitionDraft(hostId, competitionId, { slug: "race-draft-edited" }, raceDb),
          );
          await waitUntilBlockedBy(backend!.pid, "the slug edit");
          await pressTx`select id from competitions where id = ${competitionId} for no key update`;
        }),
      );
      const edit = (await started.edit) ?? null;

      expect(deadlockMessagesOf([press, edit])).toEqual([]);
      expect(press.ok, "the press side").toBe(true);
      expect(edit?.ok, "the edit side").toBe(false);
      expect(edit && !edit.ok ? edit.error : null).toMatchObject({
        code: "competition_host_check_pending",
        httpStatus: 409,
      });
      expect((await readChecksOnDraft(competitionId)).map((check) => check.status)).toEqual([
        "pending_review",
      ]);
      expect(await readSlugOf(competitionId)).toBe(SEEDED_SLUG);
      expect(await draftSnapshotOf(raceDb, competitionId)).toEqual(before);
    }, 60_000);

    it(`ends a slug edit and a real press that start together without a deadlock, ${PRESS_REPEATS} times`, async () => {
      for (let repeat = 0; repeat < PRESS_REPEATS; repeat++) {
        try {
          const { hostId, competitionId } = await seedRaceDraft();
          const raceDb = raceDatabase();
          const newSlug = `race-draft-${repeat}`;

          const [edit, press] = await Promise.all([
            settle(updateCompetitionDraft(hostId, competitionId, { slug: newSlug }, raceDb)),
            settle(publishOrOpenHostCheck(hostId, competitionId, raceDb)),
          ]);

          expect(deadlockMessagesOf([edit, press]), `repeat ${repeat}`).toEqual([]);
          expect(press.ok, `repeat ${repeat}`).toBe(true);
          expect(
            (await readChecksOnDraft(competitionId)).map((check) => check.status),
            `repeat ${repeat}`,
          ).toEqual(["pending_review"]);
          if (edit.ok) {
            expect(await readSlugOf(competitionId), `repeat ${repeat}`).toBe(newSlug);
            continue;
          }
          expect(edit.error, `repeat ${repeat}`).toMatchObject({
            code: "competition_host_check_pending",
            httpStatus: 409,
          });
          expect(await readSlugOf(competitionId), `repeat ${repeat}`).toBe(SEEDED_SLUG);
        } finally {
          await sweepRaceRows();
        }
      }
    }, 300_000);

    it("makes a press wait for an edit that holds the draft, then leaves the check pending and the edit stored (edit first)", async () => {
      const { hostId, competitionId } = await seedRaceDraft();
      const raceDb = raceDatabase();
      const started: { press?: Promise<Settled<{ outcome: string }>> } = {};

      const edit = await settle(
        raceDb.transaction(async (editTx) => {
          const [backend] = await editTx.execute<{ pid: number }>(
            sql`select pg_backend_pid() as pid`,
          );
          await updateCompetitionDraft(
            hostId,
            competitionId,
            { title: "Judul yang disimpan lebih dulu" },
            editTx as unknown as Database,
          );
          started.press = settle(publishOrOpenHostCheck(hostId, competitionId, raceDb));
          await waitUntilBlockedBy(backend!.pid, "the press");
        }),
      );
      const press = (await started.press) ?? null;

      expect(deadlockMessagesOf([edit, press])).toEqual([]);
      expect(edit.ok, "the edit side").toBe(true);
      expect(press?.ok, "the press side").toBe(true);
      expect(press && press.ok ? press.value.outcome : null).toBe("host_check_opened");
      expect((await readChecksOnDraft(competitionId)).map((check) => check.status)).toEqual([
        "pending_review",
      ]);
      const after = await draftSnapshotOf(raceDb, competitionId);
      expect(after.competition?.title).toBe("Judul yang disimpan lebih dulu");
    }, 60_000);

    it("refuses an edit after the press committed its check and leaves the row and its children as they were (check first)", async () => {
      const { hostId, competitionId } = await seedRaceDraft();
      const raceDb = raceDatabase();
      const before = await draftSnapshotOf(raceDb, competitionId);

      const pressed = await publishOrOpenHostCheck(hostId, competitionId, raceDb);
      const edit = await settle(
        updateCompetitionDraft(hostId, competitionId, { title: "Judul yang ditolak" }, raceDb),
      );

      expect(pressed.outcome).toBe("host_check_opened");
      expect(edit.ok).toBe(false);
      expect(edit.ok ? null : edit.error).toMatchObject({
        code: "competition_host_check_pending",
        httpStatus: 409,
      });
      expect(await draftSnapshotOf(raceDb, competitionId)).toEqual(before);
    }, 60_000);

    it("settles a withdraw by the opener and a staff decision that holds the host's account row with one winner and no deadlock (forced order)", async () => {
      const { hostId, competitionId, checkId } = await seedRaceDraftWithPendingCheck();
      const operatorId = await seedRaceOperator();
      const raceDb = raceDatabase();
      const started: { withdraw?: Promise<Settled<void>> } = {};

      // Connection 1 plays the staff decision: it takes the host's account row FOR UPDATE, then
      // closes the check after the withdraw has started and is waiting.
      const staff = await settle(
        raceClient!.begin(async (staffHandle) => {
          const staffTx = taggedSqlOf(staffHandle);
          const [backend] = await staffTx<{ pid: number }[]>`select pg_backend_pid() as pid`;
          await staffTx`select id from users where id = ${hostId} for update`;
          started.withdraw = settle(withdrawHostCheck(hostId, competitionId, raceDb));
          await waitUntilBlockedBy(backend!.pid, "the withdraw");
          const closed = await staffTx`
            update recruiter_verification_submissions
            set status = 'rejected', reviewer_user_id = ${operatorId}, reviewed_at = now(),
              guideline_item = ${TURN_DOWN_INPUT.guidelineItem},
              rejection_reason = ${TURN_DOWN_INPUT.note}, resubmission_allowed = false
            where id = ${checkId} and status = 'pending_review'
            returning id`;
          return closed.length;
        }),
      );
      const withdraw = (await started.withdraw) ?? null;

      expect(deadlockMessagesOf([staff, withdraw]), "the deadlock victims").toEqual([]);
      expect(staff.ok, "the staff side").toBe(true);
      const staffWon = staff.ok && staff.value === 1;
      const withdrawWon = withdraw?.ok === true;
      expect(staffWon !== withdrawWon, "exactly one side wins").toBe(true);
      if (!withdrawWon) {
        expect(withdraw && !withdraw.ok ? withdraw.error : null).toMatchObject({
          code: "host_check_not_pending",
          httpStatus: 409,
        });
      }
      const closure = await readCheckClosure(checkId);
      expect(closure.status).toBe("rejected");
      expect(closure.guideline_item !== null).toBe(staffWon);
    }, 60_000);

    it(`gives one winner and the other side its refusal when the staff decision and the opener's withdraw start together, ${PRESS_REPEATS} times`, async () => {
      for (let repeat = 0; repeat < PRESS_REPEATS; repeat++) {
        try {
          const { hostId, competitionId, checkId } = await seedRaceDraftWithPendingCheck();
          const operatorId = await seedRaceOperator();
          const raceDb = raceDatabase();

          const [decision, withdraw] = await Promise.all([
            settle(decideHostCheck(operatorId, checkId, TURN_DOWN_INPUT, raceDb)),
            settle(withdrawHostCheck(hostId, competitionId, raceDb)),
          ]);

          expect(deadlockMessagesOf([decision, withdraw]), `repeat ${repeat}`).toEqual([]);
          expect(decision.ok !== withdraw.ok, `repeat ${repeat}: exactly one side wins`).toBe(true);
          if (!decision.ok) {
            expect(decision.error, `repeat ${repeat}`).toMatchObject({
              code: "host_check_already_decided",
              status: 409,
            });
          }
          if (!withdraw.ok) {
            expect(withdraw.error, `repeat ${repeat}`).toMatchObject({
              code: "host_check_not_pending",
              httpStatus: 409,
            });
          }
          const closure = await readCheckClosure(checkId);
          expect(closure.status, `repeat ${repeat}`).toBe("rejected");
          expect(closure.guideline_item !== null, `repeat ${repeat}`).toBe(decision.ok);
        } finally {
          await sweepRaceRows();
        }
      }
    }, 300_000);
  },
);

const draftSnapshotOf = async (tx: Database, competitionId: string) => {
  const [competition] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  const topics = await tx
    .select()
    .from(schema.competitionTopics)
    .where(eq(schema.competitionTopics.competitionId, competitionId))
    .orderBy(asc(schema.competitionTopics.position));
  const rounds = await tx
    .select()
    .from(schema.competitionRounds)
    .where(eq(schema.competitionRounds.competitionId, competitionId))
    .orderBy(asc(schema.competitionRounds.sortOrder));
  const prizes = await tx
    .select()
    .from(schema.competitionPrizes)
    .where(eq(schema.competitionPrizes.competitionId, competitionId))
    .orderBy(asc(schema.competitionPrizes.sortOrder));
  const documents = await tx
    .select()
    .from(schema.competitionRequiredDocuments)
    .where(eq(schema.competitionRequiredDocuments.competitionId, competitionId))
    .orderBy(asc(schema.competitionRequiredDocuments.position));
  const contacts = await tx
    .select()
    .from(schema.competitionContacts)
    .where(eq(schema.competitionContacts.competitionId, competitionId))
    .orderBy(asc(schema.competitionContacts.sortOrder));
  return { competition, topics, rounds, prizes, documents, contacts };
};

type GuardedDraftWrite = {
  name: string;
  // Runs after the host check opened and before the snapshot, for a state the write needs and the
  // press could not have.
  prepare?: (tx: Database, competitionId: string) => Promise<void>;
  write: (tx: Database, hostId: string, competitionId: string) => Promise<unknown>;
};

// Every service entry that writes the competition row or a child of it while the competition is a
// draft, each with a value that differs from what the publishable draft holds.
const GUARDED_DRAFT_WRITES: GuardedDraftWrite[] = [
  {
    name: "updateCompetitionDraft",
    write: (tx, hostId, competitionId) =>
      updateCompetitionDraft(hostId, competitionId, { title: "Judul yang diperbarui" }, tx),
  },
  {
    name: "setCompetitionEligibilityForEditor",
    write: (tx, hostId, competitionId) =>
      setCompetitionEligibilityForEditor(
        hostId,
        competitionId,
        { eligibilityNote: "Terbuka untuk semua peserta.", audience: ["umum"] },
        tx,
      ),
  },
  {
    name: "replaceCompetitionContactsForEditor",
    write: (tx, hostId, competitionId) =>
      replaceCompetitionContactsForEditor(
        hostId,
        competitionId,
        { contacts: [{ name: "Panitia Baru", phone: "081211112222", roleLabel: "Panitia" }] },
        tx,
      ),
  },
  {
    name: "setCompetitionTopicsForEditor",
    write: (tx, hostId, competitionId) =>
      setCompetitionTopicsForEditor(hostId, competitionId, { topics: ["essay"] }, tx),
  },
  {
    name: "setCompetitionRoundsForEditor",
    write: (tx, hostId, competitionId) =>
      setCompetitionRoundsForEditor(
        hostId,
        competitionId,
        { rounds: [{ title: "Babak penyisihan" }] },
        tx,
      ),
  },
  {
    name: "setCompetitionPrizesForEditor",
    write: async (tx, hostId, competitionId) => {
      const [firstCabang] = await loadHostedCategories(tx, competitionId);
      return setCompetitionPrizesForEditor(
        hostId,
        competitionId,
        { categoryId: firstCabang!.id, prizes: [{ title: "Juara 1", isCertificate: true }] },
        tx,
      );
    },
  },
  {
    name: "setCompetitionRequiredDocumentsForEditor",
    write: (tx, hostId, competitionId) =>
      setCompetitionRequiredDocumentsForEditor(
        hostId,
        competitionId,
        { documents: [{ title: "Surat pernyataan", note: null, scope: "each_member" }] },
        tx,
      ),
  },
  {
    name: "setCompetitionFee",
    write: (tx, hostId, competitionId) =>
      setCompetitionFee(
        hostId,
        competitionId,
        { feeAmount: 0, feeCurrency: null, paymentWindowDays: 12 },
        tx,
      ),
  },
  {
    name: "setCompetitionPaymentWindow",
    // A paid draft cannot open a host check, so the price is set after the check opened.
    prepare: plantPaidPrice,
    write: (tx, hostId, competitionId) =>
      setCompetitionPaymentWindow(hostId, competitionId, 12, tx),
  },
];

const openCheckOnPublishableDraft = async (tx: Database) => {
  const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
  const workspace = await ownWorkspace(tx, host);
  const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);
  const pressed = await pressOn(tx, host, workspace, draft);
  expect(pressed.status).toBe(202);
  return { host, workspace, draft, hostCheckId: pressed.body.hostCheck!.id };
};

describe.skipIf(skipWithoutDatabase)("a draft under a pending host check (rolled back)", () => {
  it.each(GUARDED_DRAFT_WRITES)(
    "$name is refused while the host check is pending, leaves the draft as it was, and writes once the check is withdrawn",
    async ({ prepare, write }) => {
      await inRollback(async (tx) => {
        const { host, draft } = await openCheckOnPublishableDraft(tx);
        await prepare?.(tx, draft);
        const before = await draftSnapshotOf(tx, draft);

        await expect(write(tx, host, draft)).rejects.toMatchObject({
          code: "competition_host_check_pending",
          httpStatus: 409,
        });
        expect(await draftSnapshotOf(tx, draft)).toEqual(before);

        await withdrawHostCheck(host, draft, tx);
        await write(tx, host, draft);

        expect(await draftSnapshotOf(tx, draft)).not.toEqual(before);
      });
    },
  );

  it("refuses with a Bahasa Indonesia sentence that says the draft is locked and the request can be withdrawn", async () => {
    await inRollback(async (tx) => {
      const { host, draft } = await openCheckOnPublishableDraft(tx);

      await expect(
        updateCompetitionDraft(host, draft, { title: "Judul yang diperbarui" }, tx),
      ).rejects.toThrow(
        "Draf terkunci selama pemeriksaan berjalan, tarik permintaan pemeriksaan untuk mengubahnya.",
      );
    });
  });

  it("lets the host delete the draft, and leaves the closing of the check to the next press", async () => {
    await inRollback(async (tx) => {
      const { host, draft, hostCheckId } = await openCheckOnPublishableDraft(tx);

      await softDeleteCompetitionDraft(host, draft, tx);

      const [row] = await tx
        .select({ deletedAt: schema.competitions.deletedAt })
        .from(schema.competitions)
        .where(eq(schema.competitions.id, draft));
      expect(row?.deletedAt).toEqual(expect.any(Date));
      expect((await hostCheckRowOf(tx, hostCheckId)).status).toBe("pending_review");
    });
  });

  it("does not lock another draft of the same host", async () => {
    await inRollback(async (tx) => {
      const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
      const workspace = await ownWorkspace(tx, host);
      const firstDraft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);
      const secondDraft = await createPublishableDraft(tx, host, workspace.slug, SECOND_TITLE);
      await pressOn(tx, host, workspace, firstDraft);

      await updateCompetitionDraft(host, secondDraft, { title: "Judul yang diperbarui" }, tx);

      const [row] = await tx
        .select({ title: schema.competitions.title })
        .from(schema.competitions)
        .where(eq(schema.competitions.id, secondDraft));
      expect(row?.title).toBe("Judul yang diperbarui");
    });
  });
});

const withdrawThroughRoute = async (
  tx: Database,
  actorUserId: string,
  institutionSlug: string,
  competitionId: string,
): Promise<{ status: number; body: { withdrawn?: boolean; error?: { code: string } } }> => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
  const request = new Request(
    `http://localhost/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/host-check`,
    { method: "DELETE", headers: { [SESSION_USER_HEADER]: actorUserId } },
  );
  const response = await withdrawRoute(request, {
    params: Promise.resolve({ institutionSlug, competitionId }),
  });
  return { status: response.status, body: await response.json() };
};

const withdrawAuditRowsOf = (tx: Database, institutionId: string) =>
  tx
    .select({
      actorUserId: schema.institutionAuditLogs.actorUserId,
      action: schema.institutionAuditLogs.action,
      metadata: schema.institutionAuditLogs.metadata,
    })
    .from(schema.institutionAuditLogs)
    .where(
      and(
        eq(schema.institutionAuditLogs.institutionId, institutionId),
        eq(schema.institutionAuditLogs.action, "host_check.withdrawn"),
      ),
    );

describe.skipIf(skipWithoutDatabase)(
  "the host withdraws a pending host check (rolled back)",
  () => {
    it("closes the check as rejected with no guideline item and writes the audit row", async () => {
      await inRollback(async (tx) => {
        const { host, workspace, draft, hostCheckId } = await openCheckOnPublishableDraft(tx);

        const withdrawn = await withdrawThroughRoute(tx, host, workspace.slug, draft);

        expect(withdrawn).toEqual({ status: 200, body: { withdrawn: true } });
        expect(await hostCheckRowOf(tx, hostCheckId)).toEqual(
          expectedClosedCheck(WITHDRAWN_BY_HOST_CLOSE_REASON),
        );
        expect(await withdrawAuditRowsOf(tx, workspace.institutionId)).toEqual([
          {
            actorUserId: host,
            action: "host_check.withdrawn",
            metadata: { competitionId: draft, hostCheckId, openedByUserId: host },
          },
        ]);
        expect(await openHostChecksOf(tx, host)).toEqual([]);
      });
    });

    it("refuses a second withdraw with 409 and writes no second audit row", async () => {
      await inRollback(async (tx) => {
        const { host, workspace, draft } = await openCheckOnPublishableDraft(tx);
        await withdrawThroughRoute(tx, host, workspace.slug, draft);

        const second = await withdrawThroughRoute(tx, host, workspace.slug, draft);

        expect(second.status).toBe(409);
        expect(second.body.error?.code).toBe("host_check_not_pending");
        expect(await withdrawAuditRowsOf(tx, workspace.institutionId)).toHaveLength(1);
      });
    });

    it("refuses an account outside the workspace and leaves the check pending", async () => {
      await inRollback(async (tx) => {
        const { workspace, draft, hostCheckId } = await openCheckOnPublishableDraft(tx);
        const outsider = await signUpHost(tx, "tia.host@acme.example");

        const byOutsider = await withdrawThroughRoute(tx, outsider, workspace.slug, draft);

        expect(byOutsider.status).toBe(403);
        expect((await hostCheckRowOf(tx, hostCheckId)).status).toBe("pending_review");
        expect(await withdrawAuditRowsOf(tx, workspace.institutionId)).toEqual([]);
      });
    });

    it("lets another staff member of the workspace withdraw, names both accounts in the audit row and frees the opener's slot", async () => {
      await inRollback(async (tx) => {
        const { host, workspace, draft, hostCheckId } = await openCheckOnPublishableDraft(tx);
        const staff = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
        await plantMembership(tx, workspace.institutionId, staff, "institution_staff");

        const byStaff = await withdrawThroughRoute(tx, staff, workspace.slug, draft);

        expect(byStaff).toEqual({ status: 200, body: { withdrawn: true } });
        expect(await hostCheckRowOf(tx, hostCheckId)).toEqual(
          expectedClosedCheck(WITHDRAWN_BY_HOST_CLOSE_REASON),
        );
        expect(await withdrawAuditRowsOf(tx, workspace.institutionId)).toEqual([
          {
            actorUserId: staff,
            action: "host_check.withdrawn",
            metadata: { competitionId: draft, hostCheckId, openedByUserId: host },
          },
        ]);
        expect(await openHostChecksOf(tx, host)).toEqual([]);

        const nextPress = await pressOn(tx, host, workspace, draft);

        expect(nextPress.status).toBe(202);
        expect(nextPress.body.hostCheck?.id).not.toBe(hostCheckId);
      });
    });

    it("answers a press by a second member of the workspace with the check already waiting on the draft and inserts no second row", async () => {
      await inRollback(async (tx) => {
        const { workspace, draft, hostCheckId } = await openCheckOnPublishableDraft(tx);
        const staff = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
        await plantMembership(tx, workspace.institutionId, staff, "institution_staff");

        const byStaff = await pressOn(tx, staff, workspace, draft);

        expect(byStaff.status).toBe(202);
        expect(byStaff.body.hostCheck?.id).toBe(hostCheckId);
        const rowsOnDraft = await tx
          .select({ id: schema.recruiterVerificationSubmissions.id })
          .from(schema.recruiterVerificationSubmissions)
          .where(eq(schema.recruiterVerificationSubmissions.competitionId, draft));
        expect(rowsOnDraft).toEqual([{ id: hostCheckId }]);
        expect(await openHostChecksOf(tx, staff)).toEqual([]);
      });
    });

    it("opens a new host check on the next press and frees the slot", async () => {
      await inRollback(async (tx) => {
        const { host, workspace, draft, hostCheckId } = await openCheckOnPublishableDraft(tx);
        await withdrawThroughRoute(tx, host, workspace.slug, draft);

        const pressed = await pressOn(tx, host, workspace, draft);

        expect(pressed.status).toBe(202);
        expect(pressed.body.hostCheck?.id).not.toBe(hostCheckId);
        expect(await openHostChecksOf(tx, host)).toEqual([expectedOpenCheck(draft)]);
        expect((await hostCheckRowOf(tx, hostCheckId)).status).toBe("rejected");
      });
    });

    it("reads the host check as needed after a withdraw, and never as turned down", async () => {
      await inRollback(async (tx) => {
        const { host, workspace, draft } = await openCheckOnPublishableDraft(tx);
        await withdrawThroughRoute(tx, host, workspace.slug, draft);

        expect(await readinessOf(tx, host, draft)).toEqual(NEEDED_READINESS);
      });
    });

    it("lets the host edit the draft again after the withdraw, through the route and the service", async () => {
      await inRollback(async (tx) => {
        const { host, workspace, draft } = await openCheckOnPublishableDraft(tx);
        await withdrawThroughRoute(tx, host, workspace.slug, draft);

        await updateCompetitionDraft(host, draft, { title: "Judul yang diperbarui" }, tx);

        const [row] = await tx
          .select({ title: schema.competitions.title })
          .from(schema.competitions)
          .where(eq(schema.competitions.id, draft));
        expect(row?.title).toBe("Judul yang diperbarui");
      });
    });
  },
);

const PENDING_READINESS = {
  canPublish: true,
  blockers: [],
  hostCheck: { state: "pending" },
};

describe.skipIf(skipWithoutDatabase)(
  "the readout of a pending host check on a draft (rolled back)",
  () => {
    it("reads pending for the account that opened the check", async () => {
      await inRollback(async (tx) => {
        const { host, draft } = await openCheckOnPublishableDraft(tx);

        expect(await readinessOf(tx, host, draft)).toEqual(PENDING_READINESS);
      });
    });

    it("reads pending for an opener whose trust arrived after the press", async () => {
      await inRollback(async (tx) => {
        const { host, draft } = await openCheckOnPublishableDraft(tx);

        expect(await raiseEligibleHostInTransaction(tx, host)).toBe(true);

        expect(await tierOf(tx, host)).toBe("elevated");
        expect(await readinessOf(tx, host, draft)).toEqual(PENDING_READINESS);
      });
    });

    it("reads pending for a staff member who did not open the check, whatever the member's own trust", async () => {
      await inRollback(async (tx) => {
        const { workspace, draft } = await openCheckOnPublishableDraft(tx);
        const staff = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
        await plantMembership(tx, workspace.institutionId, staff, "institution_staff");
        expect(await readinessOf(tx, staff, draft)).toEqual(PENDING_READINESS);

        expect(await raiseEligibleHostInTransaction(tx, staff)).toBe(true);

        expect(await readinessOf(tx, staff, draft)).toEqual(PENDING_READINESS);
      });
    });

    it("gives an account outside the workspace nothing of the draft, and no pending state when asked directly", async () => {
      await inRollback(async (tx) => {
        const { workspace, draft } = await openCheckOnPublishableDraft(tx);
        const outsider = await signUpHost(tx, "tia.host@acme.example");

        expect(await readinessOf(tx, outsider, draft)).toEqual({
          canPublish: false,
          blockers: ["forbidden"],
        });
        const asked = await readHostCheckStateForActor(
          outsider,
          { id: draft, institutionId: workspace.institutionId },
          tx,
        );
        expect(asked.state).not.toBe("pending");
      });
    });

    it("reads again after a withdraw what it read before the press, for the opener and for a co-editor", async () => {
      await inRollback(async (tx) => {
        const host = await signUpHost(tx, UNTRUSTED_HOST_ADDRESS);
        const workspace = await ownWorkspace(tx, host);
        const draft = await createPublishableDraft(tx, host, workspace.slug, FIRST_TITLE);
        const staff = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
        await plantMembership(tx, workspace.institutionId, staff, "institution_staff");
        const hostBefore = await readinessOf(tx, host, draft);
        const staffBefore = await readinessOf(tx, staff, draft);
        await pressOn(tx, host, workspace, draft);
        expect(await readinessOf(tx, staff, draft)).toEqual(PENDING_READINESS);

        await withdrawHostCheck(staff, draft, tx);

        expect(hostBefore).toEqual(NEEDED_READINESS);
        expect(await readinessOf(tx, host, draft)).toEqual(hostBefore);
        expect(await readinessOf(tx, staff, draft)).toEqual(staffBefore);
      });
    });

    it("reads no pending state for any member once the draft with the pending check is published", async () => {
      await inRollback(async (tx) => {
        const { host, workspace, draft } = await openCheckOnPublishableDraft(tx);
        const staff = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
        await plantMembership(tx, workspace.institutionId, staff, "institution_staff");
        // Planted directly: the publish that follows an approval, which this file does not drive.
        await tx
          .update(schema.competitions)
          .set({ status: "published" })
          .where(eq(schema.competitions.id, draft));

        for (const member of [host, staff]) {
          expect(await readinessOf(tx, member, draft)).toEqual({ canPublish: false, blockers: [] });
          const asked = await readHostCheckStateForActor(
            member,
            { id: draft, institutionId: workspace.institutionId },
            tx,
          );
          expect(asked.state).not.toBe("pending");
        }
      });
    });

    it("reads no pending state for any member once the draft with the pending check is deleted", async () => {
      await inRollback(async (tx) => {
        const { host, workspace, draft } = await openCheckOnPublishableDraft(tx);
        const staff = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
        await plantMembership(tx, workspace.institutionId, staff, "institution_staff");
        await softDeleteCompetitionDraft(host, draft, tx);

        for (const member of [host, staff]) {
          await expect(readinessOf(tx, member, draft)).rejects.toMatchObject({
            code: "competition_not_found",
            httpStatus: 404,
          });
          const asked = await readHostCheckStateForActor(
            member,
            { id: draft, institutionId: workspace.institutionId },
            tx,
          );
          expect(asked.state).not.toBe("pending");
        }
      });
    });

    it("reads forbidden for a staff member who left the workspace and for an institution_member, and no pending state when asked directly", async () => {
      await inRollback(async (tx) => {
        const { workspace, draft } = await openCheckOnPublishableDraft(tx);
        const departed = await signUpHost(tx, SECOND_UNTRUSTED_HOST_ADDRESS);
        await plantMembership(tx, workspace.institutionId, departed, "institution_staff");
        await plantMembershipEnded(tx, workspace.institutionId, departed);
        const plainMember = await signUpHost(tx, "tia.host@acme.example");
        await plantMembership(tx, workspace.institutionId, plainMember, "institution_member");

        for (const reader of [departed, plainMember]) {
          expect(await readinessOf(tx, reader, draft)).toEqual({
            canPublish: false,
            blockers: ["forbidden"],
          });
          const asked = await readHostCheckStateForActor(
            reader,
            { id: draft, institutionId: workspace.institutionId },
            tx,
          );
          expect(asked.state).not.toBe("pending");
        }
      });
    });
  },
);
