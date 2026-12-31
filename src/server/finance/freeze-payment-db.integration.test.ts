// @vitest-environment node

// What a freeze does to the money lane, against real rows: a frozen competition takes no new or
// resent transfer proof and shows its payers no upload and no bank details, the organizer still
// verifies and rejects proofs, the expiry sweep leaves a frozen competition's payments alone, and the
// lift moves each running deadline later by the length of the freeze and tells the payer. Accounts
// come through the real sign-up and host step services, the Email organisasi through its real code
// services, workspaces, invitations and drafts through their services, publishing through the real
// publish route, registrations and proofs through their services, the payer's upload link through the
// real route handler, reports through the report service, and the freeze and the lift through their
// services. A row is planted directly only where no production path reaches it, and each such place
// says so. Every test runs in a transaction that is rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";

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

// Object storage has no bucket here. The presign is a spy, the head answers a size, and the header
// bytes answer a JPEG.
const storage = vi.hoisted(() => ({
  presign: vi.fn(async (key: string) => `https://r2.test/${key}`),
  jpegHead: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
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

// This process has no queue, so every enqueue is a spy that resolves.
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

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/storage/r2.client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/storage/r2.client")>();
  return {
    ...actual,
    isR2Available: () => true,
    generatePresignedPutUrl: storage.presign,
    headObject: async () => ({ sizeBytes: 1024, lastModified: new Date() }),
    readObjectHead: async () => storage.jpegHead,
    listObjects: async () => [],
    deleteObject: async () => undefined,
  };
});

vi.mock("@/server/storage/upload-rate-limit", () => ({
  assertUploadUrlAllowed: async () => null,
}));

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
import { savePaymentInstructions } from "@/server/institutions/payment-instructions-service";
import { decideNameCheck } from "@/server/institution-verification/name-check-service";
import { tickByOrganizationDomain } from "@/server/institution-verification/tick-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { setCompetitionPaymentWindow } from "@/server/competitions/competition-fee-service";
import {
  freezeCompetition,
  liftCompetitionFreeze,
} from "@/server/competitions/competition-freeze-service";
import { createCompetitionReport } from "@/server/competitions/competition-report-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import {
  ManualProofError,
  generateManualProofUploadUrl,
  rejectManualPaymentProof,
  reopenManualPaymentProof,
  submitManualPaymentProof,
  verifyManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { loadCandidatePaymentView } from "@/server/finance/candidate-payment-view";
import {
  PAYMENT_EXPIRY_CANCELLATION_REASON,
  sweepExpiredPayments,
} from "@/server/finance/payment-expiry-service";
import {
  processCompetitionFreezeNoticeJob,
  type CompetitionFreezeNoticeJob,
} from "@/server/async/jobs/competition-freeze-notice";
import { enqueueCompetitionFreezeNotice } from "@/server/async/enqueue";
import type { CompetitionFreezeNoticePayload } from "@/server/async/contracts";
import { formatWib } from "@/lib/dates/date-format";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { POST as uploadUrlRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/[registrationId]/payment/upload-url/route";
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
const MINUTE_MS = 60 * 1000;
const PAID_FEE_AMOUNT = 50_000;
const GUIDELINE_ITEM = "tanpa-kata-sandi";
const FREEZE_NOTE = "Diminta transfer di luar rekening yang tertulis.";
const LIFT_NOTE = "Tidak terbukti.";
const REPORT_INPUT = { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" };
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

// A Path A tick: the workspace ticked through tickByOrganizationDomain.
const buildPathATick = async (tx: Database): Promise<Owner> => {
  const owner = await buildUntickedOwner(tx);
  await tickByOrganizationDomain(owner.ownerId, owner.slug, tx);
  return owner;
};

// A co-member of the workspace with the role the test names, added through the real invitation.
const addMember = async (
  tx: Database,
  owner: Owner,
  invitedRole: "institution_owner" | "institution_staff",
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

// Where the money goes and a fee rule in force, which a paid draft needs before its fee is set.
const preparePaidSelling = async (tx: Database, owner: Owner): Promise<void> => {
  await savePaymentInstructions(
    owner.ownerId,
    owner.institutionId,
    {
      bankName: "Bank Contoh",
      accountNumber: "1234567890",
      accountHolderName: "Panitia Lomba",
      qrisR2Key: null,
      instructionsNote: null,
    },
    tx,
  );
  // Planted directly: no production path writes a fee rule, the rate is set by staff in the database.
  await tx.insert(schema.financeFeeRules).values({
    institutionId: owner.institutionId,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date(Date.now() - DAY_MS),
  });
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

const priceDraft = async (
  tx: Database,
  owner: Owner,
  competitionId: string,
  paymentWindowDays: number | null,
): Promise<void> => {
  const cabang = await loadHostedCategories(tx, competitionId);
  await setHostedCategoriesForEditor(
    owner.ownerId,
    competitionId,
    {
      categories: cabang.map((each) => ({
        ...each,
        feeState: "stated" as const,
        feeWaves: [{ amount: PAID_FEE_AMOUNT, endsOn: null }],
      })),
    },
    tx,
  );
  if (paymentWindowDays !== null) {
    await setCompetitionPaymentWindow(owner.ownerId, competitionId, paymentWindowDays, tx);
  }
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
  const shownTerms = await shownFeeTermsOf(tx, owner.institutionId, competitionId);
  const response = await publishRoute(
    new Request(
      `http://localhost/api/v1/institutions/${owner.slug}/competitions/${competitionId}/publish`,
      {
        method: "POST",
        headers: { [SESSION_USER_HEADER]: owner.ownerId, "content-type": "application/json" },
        body: JSON.stringify({ feeDisclosureAcknowledged: true, ...shownTerms }),
      },
    ),
    { params: Promise.resolve({ institutionSlug: owner.slug, competitionId }) },
  );
  return { status: response.status };
};

const publishAndExpect = async (tx: Database, owner: Owner, competitionId: string) => {
  await pressPublish(tx, owner, competitionId);
  expect(await storedStatusOf(tx, competitionId)).toBe("published");
};

type PaidWorkspace = { owner: Owner; pc: string; pc2: string | null };

// A paid competition, and a second paid competition of the same workspace when the test asks for
// one. The workspace is ticked by its organization email, staff check its name, and each draft is
// published through the publish route. The second draft is priced without a second
// preparePaidSelling. The payment window is set before publish when the test names one.
const buildPaidWorkspace = async (
  tx: Database,
  options: { withSecond: boolean; paymentWindowDays?: number },
): Promise<PaidWorkspace> => {
  const owner = await buildPathATick(tx);
  await preparePaidSelling(tx, owner);
  const windowDays = options.paymentWindowDays ?? null;
  const pc = await createPublishableDraft(tx, owner, "Lomba Bayar");
  await priceDraft(tx, owner, pc, windowDays);
  const pc2 = options.withSecond
    ? await createPublishableDraft(tx, owner, "Lomba Bayar Dua")
    : null;
  if (pc2) await priceDraft(tx, owner, pc2, windowDays);
  const staffId = await seedStaff(tx);
  await decideNameCheck(staffId, owner.institutionId, { decision: "name_ok" }, tx);
  await publishAndExpect(tx, owner, pc);
  if (pc2) await publishAndExpect(tx, owner, pc2);
  return { owner, pc, pc2 };
};

const competitionRowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

// N is the stored registration start plus one hour, inside the registration window.
const registrationNowOf = async (tx: Database, competitionId: string): Promise<Date> => {
  const row = await competitionRowOf(tx, competitionId);
  if (!row.registrationStartAt) throw new Error("The registration start is missing");
  return new Date(row.registrationStartAt.getTime() + HOUR_MS);
};

// ── Reports, freezes and lifts ───────────────────────────────────────────────────────────────

const fileReport = async (tx: Database, competitionId: string): Promise<string> => {
  const reporterId = await signUpReporter(tx);
  const report = await createCompetitionReport(reporterId, competitionId, REPORT_INPUT, tx);
  return report.id;
};

// A report and the freeze of its competition, by staff, with the clock the test names.
const freezeCompetitionOnReport = async (
  tx: Database,
  staffId: string,
  competitionId: string,
  now?: Date,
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

const auditRowsForCompetition = async (
  tx: Database,
  institutionId: string,
  competitionId: string,
) => {
  const rows = await tx
    .select({ metadata: schema.platformOpsAuditLogs.metadata })
    .from(schema.platformOpsAuditLogs)
    .where(
      and(
        eq(schema.platformOpsAuditLogs.targetInstitutionId, institutionId),
        eq(schema.platformOpsAuditLogs.eventType, LIFTED_EVENT),
      ),
    );
  return rows.filter(
    (row) => (row.metadata as { competitionId?: string } | null)?.competitionId === competitionId,
  );
};

// ── Registrations, payments and proofs ───────────────────────────────────────────────────────

// Registers a candidate through the real service: a new account, or the one the test names.
const registerOn = async (
  tx: Database,
  competitionId: string,
  now: Date,
  existingCandidateId?: string,
) => {
  const candidateId = existingCandidateId ?? (await signUpCandidate(tx));
  const registration = await createIndividualRegistration(candidateId, competitionId, tx, now);
  return { candidateId, registrationId: registration.id };
};

const paymentIdOfRegistration = async (tx: Database, registrationId: string): Promise<string> => {
  const [row] = await tx
    .select({ id: schema.financePayments.id })
    .from(schema.financePayments)
    .where(eq(schema.financePayments.competitionRegistrationId, registrationId));
  if (!row) throw new Error("No payment row");
  return row.id;
};

const dueAtOfPayment = async (tx: Database, paymentId: string): Promise<Date> => {
  const [row] = await tx
    .select({ dueAt: schema.financePayments.dueAt })
    .from(schema.financePayments)
    .where(eq(schema.financePayments.id, paymentId));
  if (!row?.dueAt) throw new Error("No deadline");
  return row.dueAt;
};

type Payer = { candidateId: string; registrationId: string; paymentId: string };

const registerPayerOn = async (
  tx: Database,
  competitionId: string,
  now: Date,
  existingCandidateId?: string,
): Promise<Payer> => {
  const { candidateId, registrationId } = await registerOn(
    tx,
    competitionId,
    now,
    existingCandidateId,
  );
  return {
    candidateId,
    registrationId,
    paymentId: await paymentIdOfRegistration(tx, registrationId),
  };
};

// A first proof filed through the real upload grant and submission.
const fileProof = async (tx: Database, payer: Payer, fileName: string, now: Date) => {
  const grant = await generateManualProofUploadUrl(
    payer.paymentId,
    payer.candidateId,
    { fileName, sizeBytes: 2048 },
    tx,
    now,
  );
  return submitManualPaymentProof(
    {
      paymentId: payer.paymentId,
      submittedByUserId: payer.candidateId,
      r2Key: grant.r2Key,
      originalFileName: fileName,
    },
    tx,
  );
};

const proofRowsOf = async (tx: Database, paymentId: string) =>
  tx
    .select()
    .from(schema.financeManualPaymentProofs)
    .where(eq(schema.financeManualPaymentProofs.paymentId, paymentId));

const registrationStatusOf = async (tx: Database, registrationId: string) => {
  const [row] = await tx
    .select({
      status: schema.competitionRegistrations.status,
      reason: schema.competitionRegistrations.cancellationReason,
    })
    .from(schema.competitionRegistrations)
    .where(eq(schema.competitionRegistrations.id, registrationId));
  if (!row) throw new Error("No registration row");
  return row;
};

const expiredEventsOf = async (tx: Database, paymentId: string) =>
  tx
    .select({ id: schema.financePaymentEvents.id })
    .from(schema.financePaymentEvents)
    .where(
      and(
        eq(schema.financePaymentEvents.paymentId, paymentId),
        eq(schema.financePaymentEvents.eventType, "expired"),
      ),
    );

const callUploadUrlRoute = async (
  tx: Database,
  competitionId: string,
  registrationId: string,
  userId: string,
  fileName: string,
): Promise<{ status: number; body: { error?: { code: string } } }> => {
  routeState.transaction = tx;
  routeState.actorUserId = userId;
  const response = await uploadUrlRoute(
    new Request(
      `http://localhost/api/v1/competitions/${competitionId}/registrations/${registrationId}/payment/upload-url`,
      {
        method: "POST",
        headers: { "content-type": "application/json", [SESSION_USER_HEADER]: userId },
        body: JSON.stringify({ fileName }),
      },
    ),
    { params: Promise.resolve({ competitionId, registrationId }) },
  );
  return { status: response.status, body: await response.json() };
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("the money lane under a freeze (real database)", () => {
  it("a frozen competition refuses a new and a resent transfer proof", async () => {
    await inRollback(async (tx) => {
      const { owner, pc } = await buildPaidWorkspace(tx, { withSecond: false });
      const staffId = await seedStaff(tx);
      const at = await registrationNowOf(tx, pc);
      const first = await registerPayerOn(tx, pc, at);
      const second = await registerPayerOn(tx, pc, at);
      const firstProof = await fileProof(tx, first, "bukti.jpg", at);
      await rejectManualPaymentProof(
        owner.institutionId,
        owner.ownerId,
        firstProof.id,
        "Foto buram.",
        true,
        tx,
        at,
      );
      await freezeCompetitionOnReport(tx, staffId, pc, at);

      const resendGrant = await generateManualProofUploadUrl(
        first.paymentId,
        first.candidateId,
        { fileName: "bukti-2.jpg", sizeBytes: 2048 },
        tx,
        at,
      );
      const resendError = await refusalOf(
        reopenManualPaymentProof(
          {
            proofId: firstProof.id,
            submittedByUserId: first.candidateId,
            r2Key: resendGrant.r2Key,
            originalFileName: "bukti-2.jpg",
          },
          tx,
          at,
        ),
      );
      const newGrant = await generateManualProofUploadUrl(
        second.paymentId,
        second.candidateId,
        { fileName: "bukti.jpg", sizeBytes: 2048 },
        tx,
        at,
      );
      const newError = await refusalOf(
        submitManualPaymentProof(
          {
            paymentId: second.paymentId,
            submittedByUserId: second.candidateId,
            r2Key: newGrant.r2Key,
            originalFileName: "bukti.jpg",
          },
          tx,
        ),
      );

      expect(resendError).toBeInstanceOf(ManualProofError);
      expect(resendError).toMatchObject({ code: "competition_frozen", status: 409 });
      expect(newError).toBeInstanceOf(ManualProofError);
      expect(newError).toMatchObject({ code: "competition_frozen", status: 409 });
      const [firstRow] = await proofRowsOf(tx, first.paymentId);
      expect(firstRow?.status).toBe("rejected");
      expect(firstRow?.r2Key).toBe(firstProof.r2Key);
      expect(await proofRowsOf(tx, second.paymentId)).toEqual([]);
    });
  }, 300_000);

  it("the payer is offered no upload and shown no bank details during a freeze", async () => {
    await inRollback(async (tx) => {
      const { owner, pc } = await buildPaidWorkspace(tx, { withSecond: false });
      const staffId = await seedStaff(tx);
      const at = await registrationNowOf(tx, pc);
      const first = await registerPayerOn(tx, pc, at);
      const second = await registerPayerOn(tx, pc, at);
      const firstProof = await fileProof(tx, first, "bukti.jpg", at);
      await rejectManualPaymentProof(
        owner.institutionId,
        owner.ownerId,
        firstProof.id,
        "Foto buram.",
        true,
        tx,
        at,
      );

      const beforeFreeze = await loadCandidatePaymentView(
        first.registrationId,
        first.candidateId,
        tx,
      );
      expect(beforeFreeze?.competitionUnderReview).toBe(false);
      expect(beforeFreeze?.canResubmitProof).toBe(true);
      expect(beforeFreeze?.instructions?.bankName).toBe("Bank Contoh");

      await freezeCompetitionOnReport(tx, staffId, pc, at);
      storage.presign.mockClear();

      const firstFrozen = await loadCandidatePaymentView(
        first.registrationId,
        first.candidateId,
        tx,
      );
      expect(firstFrozen?.competitionUnderReview).toBe(true);
      expect(firstFrozen?.canSubmitProof).toBe(false);
      expect(firstFrozen?.canResubmitProof).toBe(false);
      expect(firstFrozen?.instructions).toBeNull();
      const secondFrozen = await loadCandidatePaymentView(
        second.registrationId,
        second.candidateId,
        tx,
      );
      expect(secondFrozen?.canSubmitProof).toBe(false);
      expect(secondFrozen?.instructions).toBeNull();

      const answer = await callUploadUrlRoute(
        tx,
        pc,
        first.registrationId,
        first.candidateId,
        "bukti-2.jpg",
      );
      expect(answer.status).toBe(409);
      expect(answer.body.error?.code).toBe("manual_proof_resubmission_barred");
      expect(storage.presign).not.toHaveBeenCalled();

      await lift(tx, staffId, pc, new Date(at.getTime() + HOUR_MS));

      const firstLifted = await loadCandidatePaymentView(
        first.registrationId,
        first.candidateId,
        tx,
      );
      expect(firstLifted?.competitionUnderReview).toBe(false);
      expect(firstLifted?.canResubmitProof).toBe(true);
      expect(firstLifted?.instructions?.bankName).toBe("Bank Contoh");
      const secondLifted = await loadCandidatePaymentView(
        second.registrationId,
        second.candidateId,
        tx,
      );
      expect(secondLifted?.canSubmitProof).toBe(true);
    });
  }, 300_000);

  it("the organizer still verifies and rejects proofs during a freeze", async () => {
    await inRollback(async (tx) => {
      const { owner, pc } = await buildPaidWorkspace(tx, { withSecond: false });
      const staffId = await seedStaff(tx);
      const reviewerId = await addMember(tx, owner, "institution_staff");
      const at = await registrationNowOf(tx, pc);
      const first = await registerPayerOn(tx, pc, at);
      const second = await registerPayerOn(tx, pc, at);
      const firstProof = await fileProof(tx, first, "bukti.jpg", at);
      const secondProof = await fileProof(tx, second, "bukti.jpg", at);
      await freezeCompetitionOnReport(tx, staffId, pc, at);

      await verifyManualPaymentProof(owner.institutionId, owner.ownerId, firstProof.id, tx, at);
      await rejectManualPaymentProof(
        owner.institutionId,
        reviewerId,
        secondProof.id,
        "Nominal tidak sesuai.",
        true,
        tx,
        at,
      );

      const [firstRow] = await proofRowsOf(tx, first.paymentId);
      expect(firstRow?.status).toBe("verified");
      const [secondRow] = await proofRowsOf(tx, second.paymentId);
      expect(secondRow?.status).toBe("rejected");
    });
  }, 300_000);

  it("the expiry sweep holds a frozen competition's payment and expires an unfrozen one", async () => {
    await inRollback(async (tx) => {
      const { pc, pc2 } = await buildPaidWorkspace(tx, { withSecond: true });
      if (!pc2) throw new Error("The second competition is missing");
      const staffId = await seedStaff(tx);
      const t0 = new Date();
      const held = await registerPayerOn(tx, pc, t0);
      const unfrozen = await registerPayerOn(tx, pc2, t0);
      await freezeCompetitionOnReport(tx, staffId, pc, new Date(t0.getTime() + MINUTE_MS));
      const heldDue = await dueAtOfPayment(tx, held.paymentId);
      const unfrozenDue = await dueAtOfPayment(tx, unfrozen.paymentId);
      const latestDue = heldDue.getTime() > unfrozenDue.getTime() ? heldDue : unfrozenDue;

      const result = await sweepExpiredPayments(new Date(latestDue.getTime() + HOUR_MS), tx);

      expect((await registrationStatusOf(tx, held.registrationId)).status).toBe("confirmed");
      expect(await expiredEventsOf(tx, held.paymentId)).toEqual([]);
      const unfrozenRegistration = await registrationStatusOf(tx, unfrozen.registrationId);
      expect(unfrozenRegistration.status).toBe("cancelled");
      expect(unfrozenRegistration.reason).toBe(PAYMENT_EXPIRY_CANCELLATION_REASON);
      expect(await expiredEventsOf(tx, unfrozen.paymentId)).toHaveLength(1);
      const expiredPaymentIds = result.expired.map((outcome) => outcome.paymentId);
      expect(expiredPaymentIds).toContain(unfrozen.paymentId);
      expect(expiredPaymentIds).not.toContain(held.paymentId);
    });
  }, 300_000);

  it("the lift moves each running payment deadline by the freeze length and tells the payer", async () => {
    await inRollback(async (tx) => {
      // The owner sets a payment window of 3 days on both competitions before publish.
      const { owner, pc, pc2 } = await buildPaidWorkspace(tx, {
        withSecond: true,
        paymentWindowDays: 3,
      });
      if (!pc2) throw new Error("The second competition is missing");
      const staffId = await seedStaff(tx);
      const t0 = new Date();
      const t10 = new Date(t0.getTime() + 10 * DAY_MS);
      const h2 = await registerPayerOn(tx, pc, t0);
      const h1 = await registerPayerOn(tx, pc, t10);
      const h1Pc2 = await registerPayerOn(tx, pc2, t10, h1.candidateId);
      const h3 = await registerPayerOn(tx, pc, t10);
      const h3Proof = await fileProof(tx, h3, "bukti.jpg", t10);
      await verifyManualPaymentProof(owner.institutionId, owner.ownerId, h3Proof.id, tx, t10);

      const d1 = await dueAtOfPayment(tx, h1.paymentId);
      const f = new Date(d1.getTime() - 3 * DAY_MS);
      const h2Due = await dueAtOfPayment(tx, h2.paymentId);
      const h3Due = await dueAtOfPayment(tx, h3.paymentId);
      const h1Pc2Due = await dueAtOfPayment(tx, h1Pc2.paymentId);
      expect(h2Due.getTime()).toBeLessThan(f.getTime());
      await freezeCompetitionOnReport(tx, staffId, pc, f);

      const liftedAt = new Date(f.getTime() + DAY_MS);
      await lift(tx, staffId, pc, liftedAt);
      const liftedParticipantsNotice = vi
        .mocked(enqueueCompetitionFreezeNotice)
        .mock.calls.map((call) => call[0])
        .find(
          (payload: CompetitionFreezeNoticePayload) =>
            payload.kind === "lifted" && payload.audience === "participants",
        );
      if (!liftedParticipantsNotice) throw new Error("No lifted participants notice was queued");
      await processCompetitionFreezeNoticeJob(
        { id: "job_lift", data: liftedParticipantsNotice } as unknown as CompetitionFreezeNoticeJob,
        new Date(liftedAt.getTime() + HOUR_MS),
      );

      const movedDeadline = new Date(d1.getTime() + DAY_MS);
      expect(await dueAtOfPayment(tx, h1.paymentId)).toEqual(movedDeadline);
      expect(await dueAtOfPayment(tx, h1Pc2.paymentId)).toEqual(h1Pc2Due);
      expect(await dueAtOfPayment(tx, h2.paymentId)).toEqual(h2Due);
      expect(await dueAtOfPayment(tx, h3.paymentId)).toEqual(h3Due);
      const auditRows = await auditRowsForCompetition(tx, owner.institutionId, pc);
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]?.metadata).toMatchObject({
        paymentsExtended: 1,
        paymentIdsExtended: [h1.paymentId],
      });

      const notices = await tx
        .select({ userId: schema.notifications.userId, body: schema.notifications.body })
        .from(schema.notifications)
        .where(eq(schema.notifications.type, NOTICE_TYPE))
        .orderBy(asc(schema.notifications.createdAt));
      const bodyOf = (userId: string) => notices.find((notice) => notice.userId === userId)?.body;
      const title = (await competitionRowOf(tx, pc)).title;
      const plainBody = `"${title}" selesai diperiksa. Pendaftaran Anda tetap tersimpan.`;
      expect(bodyOf(h1.candidateId)).toBe(
        `${plainBody} Anda bisa melanjutkan pembayaran sampai ${formatWib(movedDeadline, "longDateTime")} WIB.`,
      );
      expect(bodyOf(h2.candidateId)).toBe(
        `"${title}" selesai diperiksa. Batas waktu pembayaran sudah lewat, sehingga pendaftaran yang pembayarannya belum diverifikasi akan dibatalkan secara otomatis. Jika Anda sudah melakukan transfer, hubungi penyelenggara.`,
      );
      expect(bodyOf(h3.candidateId)).toBe(plainBody);
    });
  }, 300_000);

  it("a lift with no running payment moves nothing", async () => {
    await inRollback(async (tx) => {
      const owner = await buildUntickedOwner(tx);
      const competitionId = await createPublishableDraft(tx, owner, "Lomba Gratis");
      await publishAndExpect(tx, owner, competitionId);
      const staffId = await seedStaff(tx);
      const at = await registrationNowOf(tx, competitionId);
      await freezeCompetitionOnReport(tx, staffId, competitionId, at);

      await lift(tx, staffId, competitionId, new Date(at.getTime() + HOUR_MS));

      const auditRows = await auditRowsForCompetition(tx, owner.institutionId, competitionId);
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]?.metadata).toMatchObject({
        paymentsExtended: 0,
        paymentIdsExtended: [],
      });
    });
  }, 300_000);
});
