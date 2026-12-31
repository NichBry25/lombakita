// @vitest-environment node

// What staff suspending an institution does to its competitions, against real rows: every live
// published hosted competition is frozen in the same transaction, transfers already sent can still be
// verified or rejected, a new proof is refused, the payment deadline cancels nobody, and every freeze
// stands after a restore until staff lift it. Accounts come through the real sign-up and host step
// services, the Email organisasi through its real code services, workspaces and drafts through their
// services, publishing through the real publish route, registrations and proofs through their
// services, and the suspension, restore, freeze and lift through their services. A row is planted
// directly only where no production path reaches it, and each such place says so. Every test runs in
// a transaction that is rolled back.

import { randomUUID } from "node:crypto";
import { isValidElement, type ReactNode } from "react";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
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

// Set by one test to make the freeze of a suspension fail after it has written its rows.
const freezeFault = vi.hoisted(() => ({ isOn: false }));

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

vi.mock("@/server/competitions/competition-freeze-cascade", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/competitions/competition-freeze-cascade")>();
  return {
    ...actual,
    freezeLiveCompetitionsOfInstitution: async (
      ...args: Parameters<typeof actual.freezeLiveCompetitionsOfInstitution>
    ) => {
      const frozen = await actual.freezeLiveCompetitionsOfInstitution(...args);
      if (freezeFault.isOn) throw new Error("injected freeze fault");
      return frozen;
    },
  };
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

vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: async () => ({ user: { id: routeState.actorUserId, role: "recruiter" } }),
}));

vi.mock("@/server/language/request-language", () => ({
  readRequestLanguage: async () => "id",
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
  listUserInstitutionMemberships,
} from "@/server/institution-workspace/institution-service";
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
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { CompetitionFreezeError } from "@/server/competitions/competition-freeze-core";
import {
  freezeCompetition,
  liftCompetitionFreeze,
} from "@/server/competitions/competition-freeze-service";
import { cancelCompetitionForInsufficientParticipation } from "@/server/competitions/competition-participation-service";
import {
  createCompetitionReport,
  listReportQueue,
} from "@/server/competitions/competition-report-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import {
  ManualProofError,
  generateManualProofUploadUrl,
  rejectManualPaymentProof,
  submitManualPaymentProof,
  verifyManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { sweepExpiredPayments } from "@/server/finance/payment-expiry-service";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { reinstateInstitution, suspendInstitution } from "@/server/moderation/moderation-service";
import {
  enqueueCompetitionFreezeNotice,
  enqueueCompetitionSearchSync,
} from "@/server/async/enqueue";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import CompetitionPaymentsPage from "@/app/institution/[institutionSlug]/(workspace)/competitions/[competitionSlug]/payments/page";
import { hostTasksOf } from "@/app/recruiter-dashboard/host-dashboard-view";
import { OrganiserPaymentQueue } from "@/components/finance/organiser-payment-queue";
import { readHostDashboard } from "@/server/host-dashboard/host-dashboard-service";
import { readHostStatusForAccount } from "@/server/host-trust/host-check-service";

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
const PAID_FEE_AMOUNT = 50_000;
const GUIDELINE_ITEM = "tanpa-kata-sandi";
const FREEZE_NOTE = "Diminta transfer di luar rekening yang tertulis.";
const SUSPENSION_REASON = "Akun penyelenggara sedang kami periksa.";
const LIFT_NOTE = "Tidak terbukti.";
const REPORT_INPUT = { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" };
const FROZEN_EVENT = "platform_ops_competition_frozen";
const SUSPENDED_EVENT = "institution.suspended";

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
  freezeFault.isOn = false;
});

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

// A call the test expects to be refused is captured, so the rows it could have changed are read
// before its refusal is asserted.
const settle = <T>(work: Promise<T>): Promise<Outcome<T>> =>
  work.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );

const expectRefusal = (
  outcome: Outcome<unknown>,
  errorClass: abstract new (...args: never[]) => Error,
  expected: { code: string },
): void => {
  expect(outcome.ok).toBe(false);
  if (outcome.ok) return;
  expect(outcome.error).toBeInstanceOf(errorClass);
  expect(outcome.error).toMatchObject(expected);
};

// ── Accounts, workspaces and staff ───────────────────────────────────────────────────────────

// A fresh part for every address and name, so test files running at once never wait on one
// another's uncommitted unique rows.
const freshPart = (): string => randomUUID().slice(0, 8);

const signUpParticipant = async (tx: Database, address: string): Promise<string> => {
  await registerUserWithCredentials(
    { ...CANDIDATE_DETAILS, email: address, password: PASSWORD },
    tx,
  );
  const sent = mocks.sentCodes.at(-1);
  if (!sent) throw new Error("No code was sent");
  await verifyEmailCodeAndSetPassword(
    { ...CANDIDATE_DETAILS, email: address, code: sent.code, password: PASSWORD },
    tx,
  );
  const [row] = await tx
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, address));
  if (!row) throw new Error("No user row");
  return row.id;
};

const signUpCandidate = (tx: Database): Promise<string> =>
  signUpParticipant(tx, `peserta.${freshPart()}@peserta.local`);

// Planted directly: the house plants platform_ops accounts, because no sign-up path creates one.
const seedStaff = async (tx: Database): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `ops_suspend_${suffix}@example.test`,
      username: `ops_suspend_${suffix}`,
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

// The owner signed up under .local and took the host step, confirmed an Email organisasi (which
// trusts the account), created the workspace and saved its website.
const buildUntickedOwner = async (tx: Database): Promise<Owner> => {
  const ownerId = await signUpParticipant(tx, `pemilik.${freshPart()}@pemilik.local`);
  await markRoleAsVerified(ownerId, "recruiter", null, tx);
  const address = `budi.${freshPart()}@students.acme.example`;
  await issueOrganizationEmailCode(ownerId, address, tx);
  const sent = mocks.organizationCodes.filter((entry) => entry.email === address).at(-1);
  if (!sent) throw new Error("No Email organisasi code was sent");
  await confirmOrganizationEmailCode(ownerId, sent.code, tx);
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
    eventStartAt: new Date(now + 30 * DAY_MS),
    eventEndAt: new Date(now + 31 * DAY_MS),
    resultAnnouncementAt: new Date(now + 40 * DAY_MS),
  };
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
  const [first] = await loadHostedCategories(tx, draft.id);
  await setHostedCategoriesForEditor(
    owner.ownerId,
    draft.id,
    { categories: [{ ...first!, audience: ["umum"] }] },
    tx,
  );
  await replaceCompetitionContactsForEditor(
    owner.ownerId,
    draft.id,
    { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
    tx,
  );
  return draft.id;
};

const publish = async (tx: Database, owner: Owner, competitionId: string): Promise<void> => {
  routeState.transaction = tx;
  routeState.actorUserId = owner.ownerId;
  const shownTerms = await shownFeeTermsOf(tx, owner.institutionId, competitionId);
  await publishRoute(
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
  const row = await competitionRowOf(tx, competitionId);
  expect(row.status).toBe("published");
};

const buildFreeCompetition = async (tx: Database, owner: Owner, title: string): Promise<string> => {
  const competitionId = await createPublishableDraft(tx, owner, title);
  await publish(tx, owner, competitionId);
  return competitionId;
};

type PaidWorkspace = { owner: Owner; pc: string };

// A paid competition titled "Lomba Bayar". The workspace is ticked by its organization email, staff
// check its name, and the draft is published through the publish route.
const buildPaidWorkspace = async (tx: Database): Promise<PaidWorkspace> => {
  const owner = await buildUntickedOwner(tx);
  await tickByOrganizationDomain(owner.ownerId, owner.slug, tx);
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
  const pc = await createPublishableDraft(tx, owner, "Lomba Bayar");
  const cabang = await loadHostedCategories(tx, pc);
  await setHostedCategoriesForEditor(
    owner.ownerId,
    pc,
    {
      categories: cabang.map((each) => ({
        ...each,
        feeState: "stated" as const,
        feeWaves: [{ amount: PAID_FEE_AMOUNT, endsOn: null }],
      })),
    },
    tx,
  );
  const staffId = await seedStaff(tx);
  await decideNameCheck(staffId, owner.institutionId, { decision: "name_ok" }, tx);
  await publish(tx, owner, pc);
  return { owner, pc };
};

// ── Rows ─────────────────────────────────────────────────────────────────────────────────────

const competitionRowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

const suspendedAtOf = async (tx: Database, institutionId: string): Promise<Date | null> => {
  const [row] = await tx
    .select({ suspendedAt: schema.institutions.suspendedAt })
    .from(schema.institutions)
    .where(eq(schema.institutions.id, institutionId));
  if (!row) throw new Error("No institution row");
  return row.suspendedAt;
};

const auditRowsOf = async (tx: Database, institutionId: string, eventType: string) =>
  tx
    .select({
      reason: schema.platformOpsAuditLogs.reason,
      metadata: schema.platformOpsAuditLogs.metadata,
    })
    .from(schema.platformOpsAuditLogs)
    .where(
      and(
        eq(schema.platformOpsAuditLogs.targetInstitutionId, institutionId),
        eq(schema.platformOpsAuditLogs.eventType, eventType),
      ),
    );

const frozenRowsNaming = async (tx: Database, institutionId: string, competitionId: string) => {
  const rows = await auditRowsOf(tx, institutionId, FROZEN_EVENT);
  return rows.filter(
    (row) => (row.metadata as { competitionId?: string } | null)?.competitionId === competitionId,
  );
};

const freezeNotices = () =>
  vi.mocked(enqueueCompetitionFreezeNotice).mock.calls.map((call) => call[0]);

const clearEnqueueSpies = (): void => {
  vi.mocked(enqueueCompetitionFreezeNotice).mockClear();
  vi.mocked(enqueueCompetitionSearchSync).mockClear();
};

// ── Freezes, registrations and proofs ────────────────────────────────────────────────────────

const freezeOnReport = async (
  tx: Database,
  staffId: string,
  competitionId: string,
): Promise<void> => {
  const reporterId = await signUpParticipant(tx, `pelapor.${freshPart()}@pelapor.local`);
  const report = await createCompetitionReport(reporterId, competitionId, REPORT_INPUT, tx);
  await freezeCompetition(
    staffId,
    competitionId,
    { reportIds: [report.id], guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
    tx,
  );
};

type Payer = { candidateId: string; registrationId: string; paymentId: string; now: Date };

// A registration with a payment, made through the real service one hour after registration opens.
const registerPayerOn = async (tx: Database, competitionId: string): Promise<Payer> => {
  const candidateId = await signUpCandidate(tx);
  const competition = await competitionRowOf(tx, competitionId);
  const now = new Date(competition.registrationStartAt!.getTime() + HOUR_MS);
  const registration = await createIndividualRegistration(candidateId, competitionId, tx, now);
  const [payment] = await tx
    .select({ id: schema.financePayments.id })
    .from(schema.financePayments)
    .where(eq(schema.financePayments.competitionRegistrationId, registration.id));
  if (!payment) throw new Error("No payment row");
  return { candidateId, registrationId: registration.id, paymentId: payment.id, now };
};

const uploadGrantFor = (tx: Database, payer: Payer) =>
  generateManualProofUploadUrl(
    payer.paymentId,
    payer.candidateId,
    { fileName: "bukti.jpg", sizeBytes: 2048 },
    tx,
    payer.now,
  );

const submitProof = (tx: Database, payer: Payer, r2Key: string) =>
  submitManualPaymentProof(
    {
      paymentId: payer.paymentId,
      submittedByUserId: payer.candidateId,
      r2Key,
      originalFileName: "bukti.jpg",
    },
    tx,
  );

const fileProof = async (tx: Database, payer: Payer) => {
  const grant = await uploadGrantFor(tx, payer);
  return submitProof(tx, payer, grant.r2Key);
};

const registrationStatusOf = async (tx: Database, registrationId: string): Promise<string> => {
  const [row] = await tx
    .select({ status: schema.competitionRegistrations.status })
    .from(schema.competitionRegistrations)
    .where(eq(schema.competitionRegistrations.id, registrationId));
  if (!row) throw new Error("No registration row");
  return row.status;
};

const dueAtOf = async (tx: Database, paymentId: string): Promise<Date> => {
  const [row] = await tx
    .select({ dueAt: schema.financePayments.dueAt })
    .from(schema.financePayments)
    .where(eq(schema.financePayments.id, paymentId));
  if (!row?.dueAt) throw new Error("No payment deadline");
  return row.dueAt;
};

// ── The dashboard and the page its task leads to ─────────────────────────────────────────────

const dashboardTasksOf = async (tx: Database, userId: string) => {
  const hostStatus = await readHostStatusForAccount(userId, tx);
  const dashboard = await readHostDashboard(userId, tx);
  return hostTasksOf(dashboard, hostStatus, new Date(), "id");
};

const elementPropsOf = (node: ReactNode, type: unknown): Record<string, unknown> | null => {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = elementPropsOf(child, type);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return null;
  if (node.type === type) return node.props;
  return elementPropsOf(node.props.children as ReactNode, type);
};

// The page is opened with the parts of the task's own address.
const openPaymentsPageAt = async (userId: string, href: string) => {
  routeState.actorUserId = userId;
  const address = new URL(href, "https://lombakita.test");
  const [, , institutionSlug, , competitionSlug] = address.pathname.split("/");
  const page = await CompetitionPaymentsPage({
    params: Promise.resolve({
      institutionSlug: institutionSlug!,
      competitionSlug: competitionSlug!,
    }),
    searchParams: Promise.resolve(Object.fromEntries(address.searchParams)),
  });
  return elementPropsOf(page, OrganiserPaymentQueue);
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("an institution suspension freezes its competitions", () => {
  it("freezes every live published hosted competition with one audit row each and no other", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const owner = await buildUntickedOwner(tx);
      const first = await buildFreeCompetition(tx, owner, "Lomba Esai");
      const second = await buildFreeCompetition(tx, owner, "Lomba Cerpen");
      const alreadyFrozen = await buildFreeCompetition(tx, owner, "Lomba Puisi");
      await freezeOnReport(tx, staffId, alreadyFrozen);
      const draft = await createPublishableDraft(tx, owner, "Draf Lomba");

      const cancelled = await buildFreeCompetition(tx, owner, "Lomba Batal");
      // Planted: the minimum is set on a published row, so the cancellation below applies to it.
      await tx
        .update(schema.competitions)
        .set({ minimumParticipantEntries: 5 })
        .where(eq(schema.competitions.id, cancelled));
      const cancelledRow = await competitionRowOf(tx, cancelled);
      const cancelledAt = new Date(cancelledRow.registrationEndAt!.getTime() + HOUR_MS);
      await cancelCompetitionForInsufficientParticipation(
        owner.ownerId,
        cancelled,
        tx,
        cancelledAt,
      );

      const deleted = await buildFreeCompetition(tx, owner, "Lomba Terhapus");
      // Planted: no production path deletes a published competition.
      await tx
        .update(schema.competitions)
        .set({ deletedAt: new Date() })
        .where(eq(schema.competitions.id, deleted));

      const ended = await buildFreeCompetition(tx, owner, "Lomba Selesai");
      // Planted: an event that has ended needs dates in the past, which no publish accepts.
      await tx
        .update(schema.competitions)
        .set({
          registrationStartAt: new Date(Date.now() - 4 * DAY_MS),
          registrationEndAt: new Date(Date.now() - 3 * DAY_MS),
          eventStartAt: new Date(Date.now() - 2 * DAY_MS),
          eventEndAt: new Date(Date.now() - DAY_MS),
        })
        .where(eq(schema.competitions.id, ended));

      // Planted: reposts belong to the house workspace, and this one stands in an organizer's.
      const [repost] = await tx
        .insert(schema.competitions)
        .values({
          institutionId: owner.institutionId,
          channel: "staff_repost",
          slug: `repost-${freshPart()}`,
          title: "Lomba Orang Lain",
          description: "",
          status: "published",
          registrationEndAt: new Date(Date.now() + 14 * DAY_MS),
          registrationEndHasTime: true,
          organizerDisplayName: "Panitia Lain",
          registrationUrl: `https://contoh.example/${freshPart()}`,
          registrationUrlKey: `contoh.example/${freshPart()}`,
        })
        .returning({ id: schema.competitions.id });
      const otherOwner = await buildUntickedOwner(tx);
      const elsewhere = await buildFreeCompetition(tx, otherOwner, "Lomba Lain");

      const untouchedIds = [draft, cancelled, deleted, ended, repost!.id, elsewhere];
      const untouchedBefore = await Promise.all(
        untouchedIds.map((competitionId) => competitionRowOf(tx, competitionId)),
      );
      const alreadyFrozenBefore = await competitionRowOf(tx, alreadyFrozen);
      clearEnqueueSpies();

      await suspendInstitution(staffId, owner.institutionId, SUSPENSION_REASON, tx);

      const suspendedAt = await suspendedAtOf(tx, owner.institutionId);
      const liveIds = [first, second].sort((left, right) => (left < right ? -1 : 1));
      for (const competitionId of liveIds) {
        const row = await competitionRowOf(tx, competitionId);
        expect(row.frozenAt).toEqual(suspendedAt);
        expect(row.frozenReason).toBe(SUSPENSION_REASON);
        expect(row.frozenByUserId).toBe(staffId);
        expect(await frozenRowsNaming(tx, owner.institutionId, competitionId)).toEqual([
          {
            reason: SUSPENSION_REASON,
            metadata: { competitionId, withInstitutionSuspension: true },
          },
        ]);
      }

      const untouchedAfter = await Promise.all(
        untouchedIds.map((competitionId) => competitionRowOf(tx, competitionId)),
      );
      expect(untouchedAfter).toEqual(untouchedBefore);

      const alreadyFrozenAfter = await competitionRowOf(tx, alreadyFrozen);
      expect(alreadyFrozenAfter).toEqual(alreadyFrozenBefore);
      const ownFreezeRows = await frozenRowsNaming(tx, owner.institutionId, alreadyFrozen);
      expect(ownFreezeRows).toHaveLength(1);
      expect(ownFreezeRows[0]?.metadata).toMatchObject({ guidelineItem: GUIDELINE_ITEM });
      expect(await auditRowsOf(tx, owner.institutionId, FROZEN_EVENT)).toHaveLength(3);
      expect(await auditRowsOf(tx, owner.institutionId, SUSPENDED_EVENT)).toHaveLength(1);

      const epoch = suspendedAt!.getTime();
      expect(freezeNotices()).toEqual(
        liveIds.flatMap((competitionId) => [
          { competitionId, kind: "frozen_with_suspension", audience: "organizer", epoch },
          { competitionId, kind: "frozen", audience: "participants", epoch },
        ]),
      );
      expect(vi.mocked(enqueueCompetitionSearchSync).mock.calls).toEqual(
        liveIds.map((competitionId) => [{ competitionId, action: "upsert" }]),
      );
    });
  }, 300_000);

  it("lets sent transfers be verified or rejected, refuses a new proof and cancels nobody", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const { owner, pc } = await buildPaidWorkspace(tx);
      const accepted = await registerPayerOn(tx, pc);
      const refused = await registerPayerOn(tx, pc);
      const late = await registerPayerOn(tx, pc);
      const acceptedProof = await fileProof(tx, accepted);
      const refusedProof = await fileProof(tx, refused);
      const lateGrant = await uploadGrantFor(tx, late);

      await suspendInstitution(staffId, owner.institutionId, SUSPENSION_REASON, tx);

      const submitted = await settle(submitProof(tx, late, lateGrant.r2Key));
      expectRefusal(submitted, ManualProofError, { code: "competition_frozen" });

      const verified = await verifyManualPaymentProof(
        owner.institutionId,
        owner.ownerId,
        acceptedProof.id,
        tx,
      );
      expect(verified.status).toBe("verified");
      const rejected = await rejectManualPaymentProof(
        owner.institutionId,
        owner.ownerId,
        refusedProof.id,
        "Nominal tidak sesuai.",
        true,
        tx,
      );
      expect(rejected.status).toBe("rejected");

      const afterDeadline = new Date((await dueAtOf(tx, late.paymentId)).getTime() + HOUR_MS);
      const swept = await sweepExpiredPayments(afterDeadline, tx);
      const expiredPaymentIds = swept.expired.map((outcome) => outcome.paymentId);
      for (const payer of [accepted, refused, late]) {
        expect(await registrationStatusOf(tx, payer.registrationId)).toBe("confirmed");
        expect(expiredPaymentIds).not.toContain(payer.paymentId);
      }
    });
  }, 300_000);

  it("leads a suspended institution from the dashboard to its waiting transfers", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const { owner, pc } = await buildPaidWorkspace(tx);
      const payer = await registerPayerOn(tx, pc);
      const proof = await fileProof(tx, payer);

      await suspendInstitution(staffId, owner.institutionId, SUSPENSION_REASON, tx);
      const tasks = await dashboardTasksOf(tx, owner.ownerId);

      expect(tasks.map((task) => task.kind)).toEqual(["transfer_proofs"]);
      const queue = await openPaymentsPageAt(owner.ownerId, tasks[0]!.href);
      expect(queue?.proofs).toEqual([
        expect.objectContaining({ proofId: proof.id, status: "pending_review" }),
      ]);
    });
  }, 300_000);

  it("gives a freeze of a suspension no decision date and no overdue mark 8 days on", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const owner = await buildUntickedOwner(tx);
      const running = await buildFreeCompetition(tx, owner, "Lomba Esai");
      const reported = await buildFreeCompetition(tx, owner, "Lomba Puisi");
      await freezeOnReport(tx, staffId, reported);
      await suspendInstitution(staffId, owner.institutionId, SUSPENSION_REASON, tx);
      const suspendedAt = (await suspendedAtOf(tx, owner.institutionId))!;
      const eightDaysOn = new Date(suspendedAt.getTime() + 8 * DAY_MS);

      const queue = await listReportQueue(staffId, tx, eightDaysOn);

      const entryOf = (competitionId: string) =>
        queue.frozen.find((entry) => entry.competitionId === competitionId);
      expect(entryOf(running)).toMatchObject({
        frozenAt: suspendedAt,
        decisionDueAt: null,
        overdue: false,
        frozenWithSuspension: true,
        frozenAutomatically: true,
      });
      const reportedFrozenAt = (await competitionRowOf(tx, reported)).frozenAt!;
      expect(entryOf(reported)).toMatchObject({
        decisionDueAt: new Date(reportedFrozenAt.getTime() + 7 * DAY_MS),
        overdue: true,
        frozenWithSuspension: false,
        frozenAutomatically: false,
      });
    });
  }, 300_000);

  it("keeps every freeze after a restore until staff lift it, and the lift moves the deadline", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const { owner, pc } = await buildPaidWorkspace(tx);
      const free = await buildFreeCompetition(tx, owner, "Lomba Esai");
      const payer = await registerPayerOn(tx, pc);
      await suspendInstitution(staffId, owner.institutionId, SUSPENSION_REASON, tx);
      const frozenAt = (await competitionRowOf(tx, pc)).frozenAt!;
      const liftedAt = new Date(frozenAt.getTime() + 2 * HOUR_MS);
      const dueAtBefore = await dueAtOf(tx, payer.paymentId);

      const early = await settle(
        liftCompetitionFreeze(staffId, pc, { note: LIFT_NOTE }, tx, liftedAt),
      );
      expectRefusal(early, CompetitionFreezeError, { code: "freeze_lift_workspace_suspended" });

      await reinstateInstitution(staffId, owner.institutionId, "Sudah diperiksa.", tx);
      expect((await competitionRowOf(tx, pc)).frozenAt).toEqual(frozenAt);
      expect((await competitionRowOf(tx, free)).frozenAt).toEqual(frozenAt);

      await liftCompetitionFreeze(staffId, pc, { note: LIFT_NOTE }, tx, liftedAt);

      expect((await competitionRowOf(tx, pc)).frozenAt).toBeNull();
      expect((await competitionRowOf(tx, free)).frozenAt).toEqual(frozenAt);
      const dueAtAfter = await dueAtOf(tx, payer.paymentId);
      expect(dueAtAfter.getTime() - dueAtBefore.getTime()).toBe(2 * HOUR_MS);
    });
  }, 300_000);

  it("leaves the institution not suspended and no audit row when the freeze fails", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const owner = await buildUntickedOwner(tx);
      const competitionId = await buildFreeCompetition(tx, owner, "Lomba Esai");
      freezeFault.isOn = true;

      const outcome = await settle(
        suspendInstitution(staffId, owner.institutionId, SUSPENSION_REASON, tx),
      );

      expect(await suspendedAtOf(tx, owner.institutionId)).toBeNull();
      expect((await competitionRowOf(tx, competitionId)).frozenAt).toBeNull();
      expect(await auditRowsOf(tx, owner.institutionId, SUSPENDED_EVENT)).toHaveLength(0);
      expect(await auditRowsOf(tx, owner.institutionId, FROZEN_EVENT)).toHaveLength(0);
      expect(outcome.ok).toBe(false);
    });
  }, 300_000);

  it("tells the organizer's dashboard of a freeze on a competition neither canceled nor deleted", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const owner = await buildUntickedOwner(tx);
      const competitionId = await buildFreeCompetition(tx, owner, "Lomba Esai");
      const draftOnlyOwner = await buildUntickedOwner(tx);
      await createPublishableDraft(tx, draftOnlyOwner, "Draf Lomba");
      const hasFrozenCompetitionOf = async (member: Owner): Promise<boolean | undefined> => {
        const memberships = await listUserInstitutionMemberships(member.ownerId, tx);
        return memberships.find((each) => each.institutionId === member.institutionId)
          ?.hasFrozenCompetition;
      };
      // Planted: a cancellation clears a freeze and no published competition is deleted, so no
      // service leaves either state on a frozen row.
      const plant = async (fields: { cancelledAt: Date | null; deletedAt: Date | null }) => {
        await tx
          .update(schema.competitions)
          .set(fields)
          .where(eq(schema.competitions.id, competitionId));
      };

      expect(await hasFrozenCompetitionOf(owner)).toBe(false);

      await suspendInstitution(staffId, owner.institutionId, SUSPENSION_REASON, tx);
      await suspendInstitution(staffId, draftOnlyOwner.institutionId, SUSPENSION_REASON, tx);
      expect(await hasFrozenCompetitionOf(owner)).toBe(true);
      expect(await hasFrozenCompetitionOf(draftOnlyOwner)).toBe(false);

      await reinstateInstitution(staffId, owner.institutionId, "Sudah diperiksa.", tx);
      expect(await hasFrozenCompetitionOf(owner)).toBe(true);

      await plant({ cancelledAt: new Date(), deletedAt: null });
      expect(await hasFrozenCompetitionOf(owner)).toBe(false);

      await plant({ cancelledAt: null, deletedAt: new Date() });
      expect(await hasFrozenCompetitionOf(owner)).toBe(false);
    });
  }, 300_000);

  it("refuses staff tied to the institution and freezes nothing", async () => {
    await inRollback(async (tx) => {
      const owner = await buildUntickedOwner(tx);
      const competitionId = await buildFreeCompetition(tx, owner, "Lomba Esai");
      const tiedStaffId = await seedTiedStaff(tx, owner.institutionId);
      clearEnqueueSpies();

      const outcome = await settle(
        suspendInstitution(tiedStaffId, owner.institutionId, SUSPENSION_REASON, tx),
      );

      expectRefusal(outcome, OperatorActorError, { code: "operator_actor_conflicted" });
      expect(await suspendedAtOf(tx, owner.institutionId)).toBeNull();
      expect((await competitionRowOf(tx, competitionId)).frozenAt).toBeNull();
      expect(await auditRowsOf(tx, owner.institutionId, FROZEN_EVENT)).toHaveLength(0);
      expect(freezeNotices()).toHaveLength(0);
    });
  }, 300_000);
});
