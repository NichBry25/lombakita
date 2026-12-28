// @vitest-environment node

// What staff cancelling a frozen competition for fraud does, against real rows: the competition stays
// published and becomes cancelled, every registration is cancelled and every team disbanded, no proof
// and no finance event changes, the workspace is suspended and its other live competitions are frozen,
// all in one transaction, and participants are told that Lombakita cancelled it. Accounts come through
// the real sign-up and host step services, the Email organisasi through its real code services,
// workspaces, invitations and drafts through their services, publishing through the real publish
// route, registrations, teams and proofs through their services, reports through the report service,
// and the freeze and the fraud cancellation through their services. A row is planted directly only
// where no production path reaches it, and each such place says so. Every test runs in a transaction
// that is rolled back.

import { randomUUID } from "node:crypto";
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

const emailSpy = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
const cancelledEmailSpy = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));

// Set by one test to make the audit write of one event type fail, so the rollback of the whole
// cancellation is read from rows.
const auditFault = vi.hoisted(() => ({ eventType: null as string | null }));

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
  return {
    ...actual,
    sendCompetitionFreezeNoticeEmail: emailSpy,
    sendCompetitionCancelledEmail: cancelledEmailSpy,
  };
});

vi.mock("@/server/platform-ops/operator-actor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/platform-ops/operator-actor")>();
  return {
    ...actual,
    recordOperatorAuditEntry: async (
      ...args: Parameters<typeof actual.recordOperatorAuditEntry>
    ) => {
      const entry = args[2];
      if (auditFault.eventType !== null && entry.eventType === auditFault.eventType) {
        throw new Error("injected audit fault");
      }
      return actual.recordOperatorAuditEntry(...args);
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
import { savePaymentInstructions } from "@/server/institutions/payment-instructions-service";
import { decideNameCheck } from "@/server/institution-verification/name-check-service";
import { tickByOrganizationDomain } from "@/server/institution-verification/tick-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import {
  resolveTeamSizesForMode,
  type CompetitionDraftFields,
} from "@/server/competitions/competition-core";
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import { dateAndTimeOf } from "@/server/reposts/repost-category-store";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { setCompetitionPaymentWindow } from "@/server/competitions/competition-fee-service";
import { CompetitionFreezeError } from "@/server/competitions/competition-freeze-core";
import {
  cancelCompetitionForFraud,
  freezeCompetition,
  liftCompetitionFreeze,
} from "@/server/competitions/competition-freeze-service";
import {
  cancelCompetitionForInsufficientParticipation,
  confirmCompetitionWillProceed,
} from "@/server/competitions/competition-participation-service";
import { INSTITUTION_CANCELLATION_REASON } from "@/server/competitions/competition-lifecycle";
import { CompetitionReportError } from "@/server/competitions/competition-report-core";
import {
  createCompetitionReport,
  listReportQueue,
} from "@/server/competitions/competition-report-service";
import {
  cancelRegistration,
  createIndividualRegistration,
} from "@/server/registrations/registration-service";
import { RegistrationError } from "@/server/registrations/registration-core";
import { ResultError, upsertResultDraft } from "@/server/participants/result-service";
import {
  createTeam,
  inviteTeamMember,
  acceptTeamInvitationForUser,
} from "@/server/teams/team-service";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";
import {
  generateManualProofUploadUrl,
  submitManualPaymentProof,
  verifyManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { OpsPaymentError, cancelCompetitionAsOps } from "@/server/finance/ops-payment-service";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { reinstateInstitution, suspendInstitution } from "@/server/moderation/moderation-service";
import {
  processCompetitionCancelledJob,
  type CompetitionCancelledJob,
} from "@/server/async/jobs/competition-cancelled";
import {
  enqueueCompetitionCancelled,
  enqueueCompetitionFreezeNotice,
  enqueueCompetitionSearchSync,
} from "@/server/async/enqueue";
import type { CompetitionFreezeNoticePayload } from "@/server/async/contracts";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { deriveCompetitionParticipationState } from "@/lib/competitions/competition-participation";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_NOTICE_WORDS } from "@/lib/language/words/competition-notice-words";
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
const PAID_FEE_AMOUNT = 50_000;
const GUIDELINE_ITEM = "tanpa-kata-sandi";
const FREEZE_NOTE = "Diminta transfer di luar rekening yang tertulis.";
const LIFT_NOTE = "Tidak terbukti.";
const FRAUD_NOTE = "Penipuan terbukti: rekening penampung bukan milik penyelenggara.";
const REPORT_INPUT = { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" };
const FROZEN_EVENT = "platform_ops_competition_frozen";
const LIFTED_EVENT = "platform_ops_competition_freeze_lifted";
const FRAUD_EVENT = "platform_ops_competition_cancelled_for_fraud";
const SUSPENDED_EVENT = "institution.suspended";
const REINSTATED_EVENT = "institution.reinstated";

// The refund sentence the cancelled notice gives a payer of an organizer cancellation, copied byte
// for byte because the job does not export it.
const TRANSFER_REFUND_NOTICE =
  "Jika Anda sudah melakukan transfer, dana tersebut ada di rekening penyelenggara. " +
  "Hubungi penyelenggara secara langsung untuk pengembaliannya. Ketentuan lengkapnya ada di " +
  "Syarat & Ketentuan Lombakita. /syarat-ketentuan#pembatalan-kompetisi";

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
  auditFault.eventType = null;
});

// ── Refusals ─────────────────────────────────────────────────────────────────────────────────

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
  expected: { code: string } & ({ status: number } | { httpStatus: number }),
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

const emailOfUser = async (tx: Database, userId: string): Promise<string> => {
  const [row] = await tx
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  if (!row) throw new Error("No user row");
  return row.email;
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
const seedStaff = async (
  tx: Database,
  role: "platform_ops" | "finance_ops" = "platform_ops",
): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `ops_fraud_${suffix}@example.test`,
      username: `ops_fraud_${suffix}`,
      role,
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

// A Path A tick: the workspace ticked through tickByOrganizationDomain.
const buildPathATick = async (tx: Database): Promise<Owner> => {
  const owner = await buildUntickedOwner(tx);
  await tickByOrganizationDomain(owner.ownerId, owner.slug, tx);
  return owner;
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

// The competition PATCH refuses a cabang-owned field on a hosted competition, so those fields go
// through the cabang save, which also carries the new event end as the cabang's submission
// deadline. Registration and team flows still read mode, team sizes and minimum from the
// competition row, so that row is planted with the values the patch used to write.
const applyDraftPatch = async (
  tx: Database,
  owner: Owner,
  competitionId: string,
  patch: CompetitionDraftFields,
): Promise<void> => {
  const {
    registrationEndAt,
    resultAnnouncementAt,
    mode,
    minTeamSize,
    maxTeamSize,
    minimumParticipantEntries,
    ...competitionPatch
  } = patch;
  const saveCabang = async (change: Record<string, unknown>): Promise<void> => {
    if (Object.keys(change).length === 0) return;
    const [first] = await loadHostedCategories(tx, competitionId);
    await setHostedCategoriesForEditor(
      owner.ownerId,
      competitionId,
      { categories: [{ ...first!, ...change }] },
      tx,
    );
  };
  // The registration start moves first, then the cabang close, then the event dates, and the cabang
  // result date and deadline last, so each write sees dates in order whichever way the timeline
  // moves.
  const { registrationStartAt, ...eventPatch } = competitionPatch;
  if (registrationStartAt !== undefined) {
    await updateCompetitionDraft(owner.ownerId, competitionId, { registrationStartAt }, tx);
  }
  await saveCabang({
    ...(registrationEndAt instanceof Date
      ? { registrationEnd: dateAndTimeOf(registrationEndAt, true) }
      : {}),
    ...(mode ? { mode } : {}),
    ...(minTeamSize !== undefined ? { minTeamSize } : {}),
    ...(maxTeamSize !== undefined ? { maxTeamSize } : {}),
    ...(minimumParticipantEntries !== undefined ? { minimumParticipantEntries } : {}),
  });
  if (Object.keys(eventPatch).length > 0) {
    await updateCompetitionDraft(owner.ownerId, competitionId, eventPatch, tx);
  }
  await saveCabang({
    ...(resultAnnouncementAt instanceof Date
      ? { resultAnnouncement: dateAndTimeOf(resultAnnouncementAt, true) }
      : {}),
    ...(eventPatch.eventEndAt instanceof Date
      ? { submissionDeadline: dateAndTimeOf(eventPatch.eventEndAt, true) }
      : {}),
  });
  const ownedByRegistrationFlows =
    mode ||
    minTeamSize !== undefined ||
    maxTeamSize !== undefined ||
    minimumParticipantEntries !== undefined;
  if (!ownedByRegistrationFlows) return;
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  const sizes = resolveTeamSizesForMode(
    mode ?? row!.mode ?? "individual",
    minTeamSize ?? row!.minTeamSize,
    maxTeamSize ?? row!.maxTeamSize,
  );
  await tx
    .update(schema.competitions)
    .set({
      mode: mode ?? row!.mode,
      ...sizes,
      ...(minimumParticipantEntries === undefined ? {} : { minimumParticipantEntries }),
    })
    .where(eq(schema.competitions.id, competitionId));
};

// A free competition of the owner's workspace. The draft fields the test names beyond the
// publishable draft are set by one patch call by the owner before publish.
const buildFreeCompetition = async (
  tx: Database,
  owner: Owner,
  title: string,
  fields: CompetitionDraftFields = {},
): Promise<string> => {
  const competitionId = await createPublishableDraft(tx, owner, title);
  if (Object.keys(fields).length > 0) {
    await applyDraftPatch(tx, owner, competitionId, fields);
  }
  await publishAndExpect(tx, owner, competitionId);
  return competitionId;
};

// A free competition in a workspace of its own.
const buildFreeWorkspace = async (
  tx: Database,
  title: string,
  fields: CompetitionDraftFields = {},
): Promise<{ owner: Owner; competitionId: string }> => {
  const owner = await buildUntickedOwner(tx);
  const competitionId = await buildFreeCompetition(tx, owner, title, fields);
  return { owner, competitionId };
};

type PaidWorkspace = { owner: Owner; pc: string };

// A paid competition titled "Lomba Bayar". The workspace is ticked by its organization email, staff
// check its name, and the draft is published through the publish route.
const buildPaidWorkspace = async (tx: Database): Promise<PaidWorkspace> => {
  const owner = await buildPathATick(tx);
  await preparePaidSelling(tx, owner);
  const pc = await createPublishableDraft(tx, owner, "Lomba Bayar");
  await priceDraft(tx, owner, pc, null);
  const staffId = await seedStaff(tx);
  await decideNameCheck(staffId, owner.institutionId, { decision: "name_ok" }, tx);
  await publishAndExpect(tx, owner, pc);
  return { owner, pc };
};

// A paid competition with a minimum of 5 entries, titled "Lomba Minimum Bayar".
const buildPaidMinimumWorkspace = async (tx: Database): Promise<PaidWorkspace> => {
  const owner = await buildPathATick(tx);
  await preparePaidSelling(tx, owner);
  const pc = await createPublishableDraft(tx, owner, "Lomba Minimum Bayar");
  await priceDraft(tx, owner, pc, null);
  await applyDraftPatch(tx, owner, pc, { minimumParticipantEntries: 5 });
  const staffId = await seedStaff(tx);
  await decideNameCheck(staffId, owner.institutionId, { decision: "name_ok" }, tx);
  await publishAndExpect(tx, owner, pc);
  return { owner, pc };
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

const registrationEndOf = async (tx: Database, competitionId: string): Promise<Date> => {
  const row = await competitionRowOf(tx, competitionId);
  if (!row.registrationEndAt) throw new Error("The registration close is missing");
  return row.registrationEndAt;
};

const institutionRowOf = async (tx: Database, institutionId: string) => {
  const [row] = await tx
    .select({
      suspendedAt: schema.institutions.suspendedAt,
      suspensionReason: schema.institutions.suspensionReason,
    })
    .from(schema.institutions)
    .where(eq(schema.institutions.id, institutionId));
  if (!row) throw new Error("No institution row");
  return row;
};

// ── Reports, freezes and the fraud cancellation ──────────────────────────────────────────────

const fileReport = async (tx: Database, competitionId: string): Promise<string> => {
  const reporterId = await signUpReporter(tx);
  const report = await createCompetitionReport(reporterId, competitionId, REPORT_INPUT, tx);
  return report.id;
};

// A report and the freeze of its competition, by staff, with the clock the test names. Returns the
// report the freeze actioned.
const freezeCompetitionOnReport = async (
  tx: Database,
  staffId: string,
  competitionId: string,
  now?: Date,
): Promise<string> => {
  const reportId = await fileReport(tx, competitionId);
  await freezeCompetition(
    staffId,
    competitionId,
    { reportIds: [reportId], guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
    tx,
    now,
  );
  return reportId;
};

const fraud = (
  tx: Database,
  staffId: string,
  competitionId: string,
  reportIds: string[],
  now?: Date,
) =>
  cancelCompetitionForFraud(
    staffId,
    competitionId,
    { reportIds, guidelineItem: GUIDELINE_ITEM, note: FRAUD_NOTE },
    tx,
    now,
  );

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

const clearEnqueueSpies = (): void => {
  vi.mocked(enqueueCompetitionCancelled).mockClear();
  vi.mocked(enqueueCompetitionFreezeNotice).mockClear();
  vi.mocked(enqueueCompetitionSearchSync).mockClear();
};

// ── Registrations, teams, payments and proofs ────────────────────────────────────────────────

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

const paymentEventCountOf = async (tx: Database, paymentId: string): Promise<number> => {
  const rows = await tx
    .select({ id: schema.financePaymentEvents.id })
    .from(schema.financePaymentEvents)
    .where(eq(schema.financePaymentEvents.paymentId, paymentId));
  return rows.length;
};

const registrationRowOf = async (tx: Database, registrationId: string) => {
  const [row] = await tx
    .select({
      status: schema.competitionRegistrations.status,
      cancellationReason: schema.competitionRegistrations.cancellationReason,
      cancelledAt: schema.competitionRegistrations.cancelledAt,
    })
    .from(schema.competitionRegistrations)
    .where(eq(schema.competitionRegistrations.id, registrationId));
  if (!row) throw new Error("No registration row");
  return row;
};

const registrationRowsOfCompetition = async (tx: Database, competitionId: string) =>
  tx
    .select({
      status: schema.competitionRegistrations.status,
      cancellationReason: schema.competitionRegistrations.cancellationReason,
      cancelledAt: schema.competitionRegistrations.cancelledAt,
    })
    .from(schema.competitionRegistrations)
    .where(eq(schema.competitionRegistrations.competitionId, competitionId));

const teamRowOf = async (tx: Database, teamId: string) => {
  const [row] = await tx
    .select({ status: schema.teams.status })
    .from(schema.teams)
    .where(eq(schema.teams.id, teamId));
  if (!row) throw new Error("No team row");
  return row;
};

const membershipStatusesOf = async (tx: Database, teamId: string): Promise<string[]> => {
  const rows = await tx
    .select({ status: schema.teamMemberships.status })
    .from(schema.teamMemberships)
    .where(eq(schema.teamMemberships.teamId, teamId));
  return rows.map((row) => row.status);
};

const invitationStatusOf = async (tx: Database, invitationId: string): Promise<string> => {
  const [row] = await tx
    .select({ status: schema.teamInvitations.status })
    .from(schema.teamInvitations)
    .where(eq(schema.teamInvitations.id, invitationId));
  if (!row) throw new Error("No invitation row");
  return row.status;
};

const inboxRowsOf = async (tx: Database, userId: string) =>
  tx
    .select({ title: schema.notifications.title, body: schema.notifications.body })
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.userId, userId),
        eq(schema.notifications.type, NOTIFICATION_TYPES.competitionCancelled),
      ),
    );

const runCancelledJob = (competitionId: string, cancelledAt: Date) =>
  processCompetitionCancelledJob({
    id: `job_fraud_${competitionId}`,
    data: { competitionId, epoch: cancelledAt.getTime() },
  } as unknown as CompetitionCancelledJob);

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("fraud cancellation (real database)", () => {
  it("staff cancel a frozen competition for fraud while a transfer is pending and one is verified", async () => {
    await inRollback(async (tx) => {
      const { owner, pc } = await buildPaidWorkspace(tx);
      const staffId = await seedStaff(tx);
      const at = await registrationNowOf(tx, pc);
      const firstPayer = await registerPayerOn(tx, pc, at);
      const secondPayer = await registerPayerOn(tx, pc, at);
      const firstProof = await fileProof(tx, firstPayer, "bukti.jpg", at);
      await fileProof(tx, secondPayer, "bukti.jpg", at);
      await verifyManualPaymentProof(
        owner.institutionId,
        owner.ownerId,
        firstProof.id,
        tx,
        new Date(at.getTime() + HOUR_MS),
      );
      const frozenReportId = await fileReport(tx, pc);
      await freezeCompetition(
        staffId,
        pc,
        { reportIds: [frozenReportId], guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
        tx,
        new Date(at.getTime() + 2 * HOUR_MS),
      );
      const openReportId = await fileReport(tx, pc);
      const lateReportId = await fileReport(tx, pc);
      const other = await buildFreeWorkspace(tx, "Lomba Lain");
      const otherReportId = await fileReport(tx, other.competitionId);

      const firstProofsBefore = await proofRowsOf(tx, firstPayer.paymentId);
      const secondProofsBefore = await proofRowsOf(tx, secondPayer.paymentId);
      const firstEventsBefore = await paymentEventCountOf(tx, firstPayer.paymentId);
      const secondEventsBefore = await paymentEventCountOf(tx, secondPayer.paymentId);
      const frozenReportBefore = await reportRowOf(tx, frozenReportId);
      clearEnqueueSpies();

      const cancelledAt = new Date(at.getTime() + DAY_MS);
      const result = await fraud(
        tx,
        staffId,
        pc,
        [frozenReportId, openReportId, otherReportId],
        cancelledAt,
      );

      const cancelled = await competitionRowOf(tx, pc);
      expect(cancelled.status).toBe("published");
      expect(cancelled.cancelledAt).toEqual(cancelledAt);
      expect(cancelled.cancellationReason).toBe("fraud");
      expect(cancelled.frozenAt).toBeNull();
      expect(cancelled.frozenReason).toBeNull();
      expect(cancelled.frozenByUserId).toBeNull();
      expect(cancelled.dateCheckRequiredAt).toBeNull();
      expect(cancelled.participationConfirmedAt).toBeNull();
      expect(cancelled.updatedAt).toEqual(cancelledAt);

      for (const payer of [firstPayer, secondPayer]) {
        const registration = await registrationRowOf(tx, payer.registrationId);
        expect(registration.status).toBe("cancelled");
        expect(registration.cancellationReason).toBe(INSTITUTION_CANCELLATION_REASON);
        expect(registration.cancelledAt).toEqual(cancelledAt);
      }

      const firstProofsAfter = await proofRowsOf(tx, firstPayer.paymentId);
      const secondProofsAfter = await proofRowsOf(tx, secondPayer.paymentId);
      expect(firstProofsAfter).toEqual(firstProofsBefore);
      expect(secondProofsAfter).toEqual(secondProofsBefore);
      expect(firstProofsAfter[0]?.status).toBe("verified");
      expect(secondProofsAfter[0]?.status).toBe("pending_review");
      expect(await paymentEventCountOf(tx, firstPayer.paymentId)).toBe(firstEventsBefore);
      expect(await paymentEventCountOf(tx, secondPayer.paymentId)).toBe(secondEventsBefore);

      expect(await reportRowOf(tx, frozenReportId)).toEqual(frozenReportBefore);
      const actioned = await reportRowOf(tx, openReportId);
      expect(actioned.status).toBe("actioned");
      expect(actioned.guidelineItem).toBe(GUIDELINE_ITEM);
      expect(actioned.handlingNote).toBe(FRAUD_NOTE);
      expect(actioned.handledByUserId).toBe(staffId);
      expect(actioned.handledAt).toEqual(cancelledAt);
      expect((await reportRowOf(tx, lateReportId)).status).toBe("open");
      expect((await reportRowOf(tx, otherReportId)).status).toBe("open");

      const suspended = await institutionRowOf(tx, owner.institutionId);
      expect(suspended.suspendedAt).toEqual(cancelledAt);
      expect(suspended.suspensionReason).toBe(FRAUD_NOTE);
      expect((await institutionRowOf(tx, other.owner.institutionId)).suspendedAt).toBeNull();
      const suspensionRows = await auditRowsOf(tx, owner.institutionId, SUSPENDED_EVENT);
      expect(suspensionRows).toHaveLength(1);
      expect(suspensionRows[0]?.reason).toBe(FRAUD_NOTE);
      const fraudRows = await auditRowsOf(tx, owner.institutionId, FRAUD_EVENT);
      expect(fraudRows).toHaveLength(1);
      expect(fraudRows[0]?.reason).toBe(FRAUD_NOTE);
      expect(fraudRows[0]?.metadata).toEqual({
        competitionId: pc,
        guidelineItem: GUIDELINE_ITEM,
        reportIds: [openReportId],
        cancelledRegistrationCount: 2,
        disbandedTeamCount: 0,
        transfersInFlight: true,
        participationConfirmedAt: null,
        frozenCompetitionIds: [],
      });

      expect(vi.mocked(enqueueCompetitionCancelled).mock.calls).toEqual([
        [{ competitionId: pc, epoch: cancelledAt.getTime() }],
      ]);
      expect(freezeNoticeCalls()).toEqual([
        {
          competitionId: pc,
          kind: "cancelled_for_fraud",
          audience: "organizer",
          guidelineItem: GUIDELINE_ITEM,
          note: FRAUD_NOTE,
          frozenCompetitionTitles: [],
          epoch: cancelledAt.getTime(),
        },
      ]);
      expect(vi.mocked(enqueueCompetitionSearchSync).mock.calls).toEqual([
        [{ competitionId: pc, action: "upsert" }],
      ]);
      expect(result).toEqual({ competitionId: pc, cancelledAt, frozenCompetitionIds: [] });
    });
  }, 300000);

  it("a fraud cancellation disbands every team", async () => {
    await inRollback(async (tx) => {
      const owner = await buildUntickedOwner(tx);
      const teamCompetition = await buildFreeCompetition(tx, owner, "Lomba Tim", {
        mode: "team",
        minTeamSize: 2,
        maxTeamSize: 4,
      });
      const staffId = await seedStaff(tx);
      const at = await registrationNowOf(tx, teamCompetition);

      const formingCaptainId = await signUpCandidate(tx);
      const formingInviteeId = await signUpCandidate(tx);
      const formingTeam = await createTeam(
        formingCaptainId,
        teamCompetition,
        { name: "Tim Bentuk" },
        tx,
        at,
      );
      const formingInvitation = await inviteTeamMember(
        formingCaptainId,
        formingTeam.id,
        { invitedIdentifier: await usernameOf(tx, formingInviteeId) },
        tx,
        at,
      );

      const registeredCaptainId = await signUpCandidate(tx);
      const registeredMemberId = await signUpCandidate(tx);
      const registeredTeam = await createTeam(
        registeredCaptainId,
        teamCompetition,
        { name: "Tim Daftar" },
        tx,
        at,
      );
      const memberInvitation = await inviteTeamMember(
        registeredCaptainId,
        registeredTeam.id,
        { invitedIdentifier: await usernameOf(tx, registeredMemberId) },
        tx,
        at,
      );
      await acceptTeamInvitationForUser(memberInvitation.id, registeredMemberId, tx, at);
      await submitTeamRegistration(registeredCaptainId, teamCompetition, registeredTeam.id, tx, at);

      await freezeCompetitionOnReport(
        tx,
        staffId,
        teamCompetition,
        new Date(at.getTime() + HOUR_MS),
      );
      const liveRegistrationsBefore = (
        await registrationRowsOfCompetition(tx, teamCompetition)
      ).filter((row) => row.status !== "cancelled").length;

      const cancelledAt = new Date(at.getTime() + DAY_MS);
      await fraud(tx, staffId, teamCompetition, [], cancelledAt);

      expect((await teamRowOf(tx, formingTeam.id)).status).toBe("cancelled");
      expect((await teamRowOf(tx, registeredTeam.id)).status).toBe("cancelled");
      for (const team of [formingTeam, registeredTeam]) {
        const statuses = await membershipStatusesOf(tx, team.id);
        expect(statuses.length).toBeGreaterThan(0);
        expect(statuses.every((status) => status === "removed")).toBe(true);
      }
      expect(await invitationStatusOf(tx, formingInvitation.id)).toBe("cancelled");
      const registrations = await registrationRowsOfCompetition(tx, teamCompetition);
      expect(registrations.length).toBe(liveRegistrationsBefore);
      for (const registration of registrations) {
        expect(registration.status).toBe("cancelled");
        expect(registration.cancelledAt).toEqual(cancelledAt);
      }
      const fraudRows = await auditRowsOf(tx, owner.institutionId, FRAUD_EVENT);
      expect(fraudRows[0]?.metadata).toMatchObject({
        disbandedTeamCount: 2,
        cancelledRegistrationCount: liveRegistrationsBefore,
      });
    });
  }, 300000);

  it("a fault anywhere in the fraud cancellation leaves nothing written", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);

      for (const faultEvent of [SUSPENDED_EVENT, FROZEN_EVENT]) {
        const owner = await buildUntickedOwner(tx);
        const first = await buildFreeCompetition(tx, owner, "Lomba Pertama");
        const second = await buildFreeCompetition(tx, owner, "Lomba Kedua");
        const at = await registrationNowOf(tx, first);
        const firstRegistrant = await registerOn(tx, first, at);
        await registerOn(tx, second, await registrationNowOf(tx, second));
        await freezeCompetitionOnReport(tx, staffId, first, new Date(at.getTime() + HOUR_MS));
        const frozenAtBefore = (await competitionRowOf(tx, first)).frozenAt;

        auditFault.eventType = faultEvent;
        let outcome: Outcome<unknown>;
        try {
          outcome = await settle(fraud(tx, staffId, first, [], new Date(at.getTime() + DAY_MS)));
        } finally {
          auditFault.eventType = null;
        }

        const firstAfter = await competitionRowOf(tx, first);
        expect(firstAfter.cancelledAt).toBeNull();
        expect(firstAfter.frozenAt).toEqual(frozenAtBefore);
        expect((await registrationRowOf(tx, firstRegistrant.registrationId)).status).toBe(
          "confirmed",
        );
        expect((await institutionRowOf(tx, owner.institutionId)).suspendedAt).toBeNull();
        expect((await competitionRowOf(tx, second)).frozenAt).toBeNull();
        expect(await auditRowsOf(tx, owner.institutionId, FRAUD_EVENT)).toHaveLength(0);
        expect(outcome.ok).toBe(false);
        if (outcome.ok) continue;
        expect(outcome.error).toBeInstanceOf(Error);
        expect((outcome.error as Error).message).toBe("injected audit fault");
      }
    });
  }, 300000);

  it("a fraud cancellation needs a frozen competition", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildFreeWorkspace(tx, "Lomba Hidup");
      const staffId = await seedStaff(tx);
      const reportId = await fileReport(tx, competitionId);

      const outcome = await settle(fraud(tx, staffId, competitionId, [reportId]));

      expect((await competitionRowOf(tx, competitionId)).cancelledAt).toBeNull();
      expect((await reportRowOf(tx, reportId)).status).toBe("open");
      expect((await institutionRowOf(tx, owner.institutionId)).suspendedAt).toBeNull();
      expect(await auditRowsOf(tx, owner.institutionId, FRAUD_EVENT)).toHaveLength(0);
      expectRefusal(outcome, CompetitionFreezeError, {
        code: "competition_not_frozen",
        status: 409,
      });
    });
  }, 300000);

  it("a competition cancelled for fraud is not cancelled again", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildFreeWorkspace(tx, "Lomba Batal");
      const staffId = await seedStaff(tx);
      const clock = new Date();
      await freezeCompetitionOnReport(tx, staffId, competitionId, clock);
      const firstCancelledAt = new Date(clock.getTime() + HOUR_MS);
      await fraud(tx, staffId, competitionId, [], firstCancelledAt);

      const outcome = await settle(
        fraud(tx, staffId, competitionId, [], new Date(clock.getTime() + 2 * HOUR_MS)),
      );

      expect((await competitionRowOf(tx, competitionId)).cancelledAt).toEqual(firstCancelledAt);
      expect(await auditRowsOf(tx, owner.institutionId, SUSPENDED_EVENT)).toHaveLength(1);
      expect(await auditRowsOf(tx, owner.institutionId, FRAUD_EVENT)).toHaveLength(1);
      expectRefusal(outcome, CompetitionFreezeError, {
        code: "competition_not_frozen",
        status: 409,
      });
    });
  }, 300000);

  it("a frozen competition the operator moved to draft is not cancelled for fraud", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildFreeWorkspace(tx, "Lomba Draf");
      const staffId = await seedStaff(tx);
      await freezeCompetitionOnReport(tx, staffId, competitionId);
      const financeStaffId = await seedStaff(tx, "finance_ops");
      await cancelCompetitionAsOps(
        financeStaffId,
        competitionId,
        "Dibatalkan untuk pengujian.",
        tx,
      );
      const moved = await competitionRowOf(tx, competitionId);
      expect(moved.status).toBe("draft");
      expect(moved.frozenAt).not.toBeNull();

      const outcome = await settle(fraud(tx, staffId, competitionId, []));

      const after = await competitionRowOf(tx, competitionId);
      expect(after.cancelledAt).toBeNull();
      expect(after.status).toBe("draft");
      expect((await institutionRowOf(tx, owner.institutionId)).suspendedAt).toBeNull();
      expect(await auditRowsOf(tx, owner.institutionId, FRAUD_EVENT)).toHaveLength(0);
      expectRefusal(outcome, CompetitionFreezeError, {
        code: "competition_already_cancelled",
        status: 409,
      });
    });
  }, 300000);

  // Planted directly: no production path builds a cancelled row with frozen_at set, because the
  // fraud cancellation clears it, a freeze refuses a cancelled competition and the operator's draft
  // cancellation writes no cancelled_at. The CHECKs allow it.
  it("a frozen row that is already cancelled is left as it is", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildFreeWorkspace(tx, "Lomba Lama");
      const staffId = await seedStaff(tx);
      await freezeCompetitionOnReport(tx, staffId, competitionId);
      const earlier = new Date(Date.now() - HOUR_MS);
      await tx
        .update(schema.competitions)
        .set({ cancelledAt: earlier, cancellationReason: "fraud" })
        .where(eq(schema.competitions.id, competitionId));

      const outcome = await settle(fraud(tx, staffId, competitionId, []));

      expect((await competitionRowOf(tx, competitionId)).cancelledAt).toEqual(earlier);
      expect((await institutionRowOf(tx, owner.institutionId)).suspendedAt).toBeNull();
      expect(await auditRowsOf(tx, owner.institutionId, FRAUD_EVENT)).toHaveLength(0);
      expectRefusal(outcome, CompetitionFreezeError, {
        code: "competition_already_cancelled",
        status: 409,
      });
    });
  }, 300000);

  it("a fraud cancellation needs a known guideline and a note", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildFreeWorkspace(tx, "Lomba Aturan");
      const staffId = await seedStaff(tx);
      await freezeCompetitionOnReport(tx, staffId, competitionId);

      const unknownGuideline = await settle(
        cancelCompetitionForFraud(
          staffId,
          competitionId,
          { reportIds: [], guidelineItem: "tidak-ada", note: FRAUD_NOTE },
          tx,
        ),
      );
      const afterUnknownGuideline = await competitionRowOf(tx, competitionId);
      expect(afterUnknownGuideline.cancelledAt).toBeNull();
      expect(afterUnknownGuideline.frozenAt).not.toBeNull();

      const blankNote = await settle(
        cancelCompetitionForFraud(
          staffId,
          competitionId,
          { reportIds: [], guidelineItem: GUIDELINE_ITEM, note: "   " },
          tx,
        ),
      );
      const afterBlankNote = await competitionRowOf(tx, competitionId);
      expect(afterBlankNote.cancelledAt).toBeNull();
      expect(afterBlankNote.frozenAt).not.toBeNull();

      expectRefusal(unknownGuideline, CompetitionFreezeError, {
        code: "report_guideline_unknown",
        status: 400,
      });
      expectRefusal(blankNote, CompetitionReportError, {
        code: "report_decision_note_required",
        status: 400,
      });
    });
  }, 300000);

  it("a suspended workspace is left suspended", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildFreeWorkspace(tx, "Lomba Ditangguhkan");
      const staffId = await seedStaff(tx);
      await freezeCompetitionOnReport(tx, staffId, competitionId);
      await suspendInstitution(
        staffId,
        owner.institutionId,
        "Ditangguhkan sebelum pembatalan.",
        tx,
      );
      const suspendedBefore = (await institutionRowOf(tx, owner.institutionId)).suspendedAt;

      await fraud(tx, staffId, competitionId, []);

      const after = await institutionRowOf(tx, owner.institutionId);
      expect(after.suspendedAt).toEqual(suspendedBefore);
      expect(after.suspensionReason).toBe("Ditangguhkan sebelum pembatalan.");
      expect(await auditRowsOf(tx, owner.institutionId, SUSPENDED_EVENT)).toHaveLength(1);
      expect((await competitionRowOf(tx, competitionId)).cancelledAt).not.toBeNull();
    });
  }, 300000);

  it("the cancelled competition takes no results or registrations", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildFreeWorkspace(tx, "Lomba Selesai Batal");
      const staffId = await seedStaff(tx);
      const at = await registrationNowOf(tx, competitionId);
      const registrant = await registerOn(tx, competitionId, at);
      await freezeCompetitionOnReport(tx, staffId, competitionId, new Date(at.getTime() + HOUR_MS));
      const cancelledAt = new Date(at.getTime() + DAY_MS);
      await fraud(tx, staffId, competitionId, [], cancelledAt);

      const resultOutcome = await settle(
        upsertResultDraft(
          owner.institutionId,
          competitionId,
          registrant.registrationId,
          owner.ownerId,
          { resultLabel: "Juara 1" },
          tx,
        ),
      );
      const results = await tx
        .select({ id: schema.competitionResults.id })
        .from(schema.competitionResults)
        .where(eq(schema.competitionResults.registrationId, registrant.registrationId));
      expect(results).toHaveLength(0);
      expectRefusal(resultOutcome, ResultError, {
        code: "result_competition_cancelled",
        httpStatus: 409,
      });

      const newCandidateId = await signUpCandidate(tx);
      const registrationOutcome = await settle(
        createIndividualRegistration(
          newCandidateId,
          competitionId,
          tx,
          new Date(cancelledAt.getTime() + HOUR_MS),
        ),
      );
      const newRegistrations = await tx
        .select({ id: schema.competitionRegistrations.id })
        .from(schema.competitionRegistrations)
        .where(eq(schema.competitionRegistrations.studentId, newCandidateId));
      expect(newRegistrations).toHaveLength(0);
      expectRefusal(registrationOutcome, RegistrationError, {
        code: "competition_not_published",
        status: 409,
      });
    });
  }, 300000);

  it("participants are told Lombakita cancelled it", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);

      const { owner: paidOwner, pc } = await buildPaidWorkspace(tx);
      const paidAt = await registrationNowOf(tx, pc);
      const payer = await registerPayerOn(tx, pc, paidAt);
      const proof = await fileProof(tx, payer, "bukti.jpg", paidAt);
      await verifyManualPaymentProof(
        paidOwner.institutionId,
        paidOwner.ownerId,
        proof.id,
        tx,
        new Date(paidAt.getTime() + HOUR_MS),
      );
      await freezeCompetitionOnReport(tx, staffId, pc, new Date(paidAt.getTime() + 2 * HOUR_MS));
      const paidCancelledAt = new Date(paidAt.getTime() + DAY_MS);
      await fraud(tx, staffId, pc, [], paidCancelledAt);

      const free = await buildFreeWorkspace(tx, "Lomba Gratis Batal");
      const freeAt = await registrationNowOf(tx, free.competitionId);
      const freeRegistrant = await registerOn(tx, free.competitionId, freeAt);
      await freezeCompetitionOnReport(
        tx,
        staffId,
        free.competitionId,
        new Date(freeAt.getTime() + HOUR_MS),
      );
      const freeCancelledAt = new Date(freeAt.getTime() + DAY_MS);
      await fraud(tx, staffId, free.competitionId, [], freeCancelledAt);

      const minimum = await buildPaidMinimumWorkspace(tx);
      const minimumAt = await registrationNowOf(tx, minimum.pc);
      const minimumPayer = await registerPayerOn(tx, minimum.pc, minimumAt);
      const minimumCancelledAt = new Date(
        (await registrationEndOf(tx, minimum.pc)).getTime() + HOUR_MS,
      );
      await cancelCompetitionForInsufficientParticipation(
        minimum.owner.ownerId,
        minimum.pc,
        tx,
        minimumCancelledAt,
      );

      cancelledEmailSpy.mockClear();
      await runCancelledJob(pc, paidCancelledAt);
      await runCancelledJob(free.competitionId, freeCancelledAt);
      await runCancelledJob(minimum.pc, minimumCancelledAt);

      const payerInbox = await inboxRowsOf(tx, payer.candidateId);
      expect(payerInbox).toHaveLength(1);
      expect(payerInbox[0]?.title).toBe("Lomba dibatalkan");
      expect(payerInbox[0]?.body).toBe(
        `${wordsIn(COMPETITION_NOTICE_WORDS, "id").canceled.byLombakita("Lomba Bayar")} ${wordsIn(COMPETITION_NOTICE_WORDS, "id").canceled.payerOfFraudCancel}`,
      );
      expect(payerInbox[0]?.body).not.toContain("Hubungi penyelenggara");
      expect(payerInbox[0]?.body).not.toContain("dibatalkan oleh penyelenggara");

      const freeRegistrantInbox = await inboxRowsOf(tx, freeRegistrant.candidateId);
      expect(freeRegistrantInbox[0]?.body).toBe(
        wordsIn(COMPETITION_NOTICE_WORDS, "id").canceled.byLombakita(
          (await competitionRowOf(tx, free.competitionId)).title,
        ),
      );

      const minimumInbox = await inboxRowsOf(tx, minimumPayer.candidateId);
      expect(minimumInbox[0]?.body).toBe(
        `"Lomba Minimum Bayar" dibatalkan oleh penyelenggara. Alasan: Minimum peserta tidak tercapai. ${TRANSFER_REFUND_NOTICE}`,
      );

      const minimumRow = await competitionRowOf(tx, minimum.pc);
      expect(cancelledEmailSpy.mock.calls.map((call) => call[0])).toEqual([
        {
          toEmail: await emailOfUser(tx, payer.candidateId),
          recipientId: payer.candidateId,
          competitionTitle: "Lomba Bayar",
          transferRefundNotice: true,
          cancelledForFraud: true,
          language: "id",
        },
        {
          toEmail: await emailOfUser(tx, freeRegistrant.candidateId),
          recipientId: freeRegistrant.candidateId,
          competitionTitle: (await competitionRowOf(tx, free.competitionId)).title,
          transferRefundNotice: false,
          cancelledForFraud: true,
          language: "id",
        },
        {
          toEmail: await emailOfUser(tx, minimumPayer.candidateId),
          recipientId: minimumPayer.candidateId,
          competitionTitle: "Lomba Minimum Bayar",
          cancellationReason: "Minimum peserta tidak tercapai.",
          transferRefundNotice: true,
          publicCompetition: {
            institutionSlug: minimum.owner.slug,
            competitionSlug: minimumRow.slug,
          },
          cancelledForFraud: false,
          language: "id",
        },
      ]);
    });
  }, 300000);

  it("only platform_ops with no tie to the workspace cancel for fraud", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildFreeWorkspace(tx, "Lomba Terjaga");
      const staffId = await seedStaff(tx);
      await freezeCompetitionOnReport(tx, staffId, competitionId);
      const tiedStaffId = await seedTiedStaff(tx, owner.institutionId);
      const candidateId = await signUpCandidate(tx);

      const tiedOutcome = await settle(fraud(tx, tiedStaffId, competitionId, []));
      const afterTied = await competitionRowOf(tx, competitionId);
      expect(afterTied.cancelledAt).toBeNull();
      expect(afterTied.frozenAt).not.toBeNull();
      expect((await institutionRowOf(tx, owner.institutionId)).suspendedAt).toBeNull();
      expect(await auditRowsOf(tx, owner.institutionId, FRAUD_EVENT)).toHaveLength(0);

      const candidateOutcome = await settle(fraud(tx, candidateId, competitionId, []));
      const afterCandidate = await competitionRowOf(tx, competitionId);
      expect(afterCandidate.cancelledAt).toBeNull();
      expect(afterCandidate.frozenAt).not.toBeNull();
      expect((await institutionRowOf(tx, owner.institutionId)).suspendedAt).toBeNull();
      expect(await auditRowsOf(tx, owner.institutionId, FRAUD_EVENT)).toHaveLength(0);

      expectRefusal(tiedOutcome, OperatorActorError, {
        code: "operator_actor_conflicted",
        status: 403,
      });
      expectRefusal(candidateOutcome, OperatorActorError, {
        code: "operator_actor_not_platform_ops",
        status: 403,
      });
    });
  }, 300000);

  it("the platform_ops actor is read before anything of the competition", async () => {
    await inRollback(async (tx) => {
      const candidateId = await signUpCandidate(tx);
      const unknownCompetitionId = randomUUID();

      const outcome = await settle(fraud(tx, candidateId, unknownCompetitionId, []));

      const fraudRows = await tx
        .select({ metadata: schema.platformOpsAuditLogs.metadata })
        .from(schema.platformOpsAuditLogs)
        .where(eq(schema.platformOpsAuditLogs.eventType, FRAUD_EVENT));
      expect(
        fraudRows.filter(
          (row) =>
            (row.metadata as { competitionId?: string } | null)?.competitionId ===
            unknownCompetitionId,
        ),
      ).toHaveLength(0);
      expectRefusal(outcome, OperatorActorError, {
        code: "operator_actor_not_platform_ops",
        status: 403,
      });
    });
  }, 300000);

  it("the operator's draft cancellation is unchanged", async () => {
    await inRollback(async (tx) => {
      const { pc } = await buildPaidWorkspace(tx);
      const staffId = await seedStaff(tx, "finance_ops");
      const at = await registrationNowOf(tx, pc);
      const payer = await registerPayerOn(tx, pc, at);
      await fileProof(tx, payer, "bukti.jpg", at);

      const outcome = await settle(
        cancelCompetitionAsOps(staffId, pc, "Dibatalkan untuk pengujian.", tx),
      );

      expect(await storedStatusOf(tx, pc)).toBe("published");
      expectRefusal(outcome, OpsPaymentError, {
        code: "ops_competition_payment_in_flight",
        status: 409,
      });
    });
  }, 300000);

  it("a fraud cancellation after the organizer confirmed participation", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildFreeWorkspace(tx, "Lomba Konfirmasi", {
        minimumParticipantEntries: 10,
      });
      const staffId = await seedStaff(tx);
      const at = await registrationNowOf(tx, competitionId);
      await registerOn(tx, competitionId, at);
      const closeAt = await registrationEndOf(tx, competitionId);
      await confirmCompetitionWillProceed(
        owner.ownerId,
        competitionId,
        tx,
        new Date(closeAt.getTime() + HOUR_MS),
      );
      const confirmedAt = (await competitionRowOf(tx, competitionId)).participationConfirmedAt;
      expect(confirmedAt).not.toBeNull();
      await freezeCompetitionOnReport(
        tx,
        staffId,
        competitionId,
        new Date(closeAt.getTime() + 2 * HOUR_MS),
      );
      const cancelledAt = new Date(closeAt.getTime() + 3 * HOUR_MS);

      const outcome = await settle(fraud(tx, staffId, competitionId, [], cancelledAt));

      expect(outcome.ok).toBe(true);
      const cancelled = await competitionRowOf(tx, competitionId);
      expect(cancelled.cancelledAt).toEqual(cancelledAt);
      expect(cancelled.cancellationReason).toBe("fraud");
      expect(cancelled.participationConfirmedAt).toBeNull();
      const fraudRows = await auditRowsOf(tx, owner.institutionId, FRAUD_EVENT);
      expect(fraudRows[0]?.metadata).toMatchObject({
        participationConfirmedAt: confirmedAt?.toISOString(),
      });
      expect(
        deriveCompetitionParticipationState({
          minimumParticipantEntries: cancelled.minimumParticipantEntries,
          registrationEndAt: cancelled.registrationEndAt,
          participationConfirmedAt: cancelled.participationConfirmedAt,
          eventStartAt: cancelled.eventStartAt,
          cancelledAt: cancelled.cancelledAt,
          participantEntryCount: 1,
        }),
      ).toBe("cancelled");
    });
  }, 300000);

  // Planted directly: no production path soft-deletes a published competition, because
  // softDeleteCompetitionDraft refuses one.
  it("a fraud cancellation freezes the workspace's other live competitions", async () => {
    await inRollback(async (tx) => {
      const clock = new Date();
      const staffId = await seedStaff(tx);
      const { owner, pc: paid } = await buildPaidWorkspace(tx);

      const insufficient = await buildFreeCompetition(tx, owner, "Lomba Minimum", {
        minimumParticipantEntries: 5,
      });
      const insufficientCancelledAt = new Date(
        (await registrationEndOf(tx, insufficient)).getTime() + HOUR_MS,
      );
      await cancelCompetitionForInsufficientParticipation(
        owner.ownerId,
        insufficient,
        tx,
        insufficientCancelledAt,
      );
      expect((await competitionRowOf(tx, insufficient)).cancelledAt).not.toBeNull();

      const target = await buildFreeCompetition(tx, owner, "Lomba Esai Nasional 2027", {
        allowCancellation: true,
        cancellationCutoffDays: 3,
      });
      const targetAt = await registrationNowOf(tx, target);
      const rina = await registerOn(tx, target, targetAt);
      const withdrawn = await registerOn(tx, target, targetAt);
      await cancelRegistration(
        withdrawn.candidateId,
        target,
        withdrawn.registrationId,
        "Berhalangan hadir.",
        tx,
        new Date(targetAt.getTime() + HOUR_MS),
      );
      const targetReportId = await freezeCompetitionOnReport(
        tx,
        staffId,
        target,
        new Date(targetAt.getTime() + 2 * HOUR_MS),
      );

      const alreadyFrozen = await buildFreeCompetition(tx, owner, "Lomba Cerpen");
      await freezeCompetitionOnReport(
        tx,
        staffId,
        alreadyFrozen,
        new Date(targetAt.getTime() + 2 * HOUR_MS),
      );

      const draft = await createPublishableDraft(tx, owner, "Draf Lomba");

      const ended = await buildFreeCompetition(tx, owner, "Lomba Selesai", {
        registrationStartAt: new Date(clock.getTime() + DAY_MS),
        registrationEndAt: new Date(clock.getTime() + 2 * DAY_MS),
        eventStartAt: new Date(clock.getTime() + 3 * DAY_MS),
        eventEndAt: new Date(clock.getTime() + 4 * DAY_MS),
        resultAnnouncementAt: new Date(clock.getTime() + 5 * DAY_MS),
      });
      const endedRegistrant = await registerOn(tx, ended, await registrationNowOf(tx, ended));

      const deleted = await buildFreeCompetition(tx, owner, "Lomba Terhapus");
      await tx
        .update(schema.competitions)
        .set({ deletedAt: new Date(clock.getTime() + HOUR_MS) })
        .where(eq(schema.competitions.id, deleted));

      const paidPayer = await registerPayerOn(tx, paid, await registrationNowOf(tx, paid));
      const otherWorkspace = await buildFreeWorkspace(tx, "Lomba Lain");

      const rowsBefore = {
        paid: await competitionRowOf(tx, paid),
        alreadyFrozen: await competitionRowOf(tx, alreadyFrozen),
        draft: await competitionRowOf(tx, draft),
        insufficient: await competitionRowOf(tx, insufficient),
        ended: await competitionRowOf(tx, ended),
        deleted: await competitionRowOf(tx, deleted),
        other: await competitionRowOf(tx, otherWorkspace.competitionId),
      };
      const withdrawnBefore = await registrationRowOf(tx, withdrawn.registrationId);
      clearEnqueueSpies();

      const cancelledAt = new Date(clock.getTime() + 8 * DAY_MS);
      const result = await fraud(tx, staffId, target, [targetReportId], cancelledAt);

      const targetAfter = await competitionRowOf(tx, target);
      expect(targetAfter.cancelledAt).toEqual(cancelledAt);
      expect(targetAfter.frozenAt).toBeNull();

      const paidAfter = await competitionRowOf(tx, paid);
      expect(paidAfter.frozenAt).toEqual(cancelledAt);
      expect(paidAfter.frozenReason).toBe(FRAUD_NOTE);
      expect(paidAfter.frozenByUserId).toBe(staffId);
      expect(paidAfter.updatedAt).toEqual(cancelledAt);

      const alreadyFrozenAfter = await competitionRowOf(tx, alreadyFrozen);
      expect(alreadyFrozenAfter.frozenAt).toEqual(rowsBefore.alreadyFrozen.frozenAt);
      expect(alreadyFrozenAfter.frozenReason).toBe(rowsBefore.alreadyFrozen.frozenReason);
      expect(alreadyFrozenAfter.cancelledAt).toBe(rowsBefore.alreadyFrozen.cancelledAt);

      const untouched = [
        [rowsBefore.draft, draft],
        [rowsBefore.insufficient, insufficient],
        [rowsBefore.ended, ended],
        [rowsBefore.deleted, deleted],
        [rowsBefore.other, otherWorkspace.competitionId],
      ] as const;
      for (const [before, competitionId] of untouched) {
        const after = await competitionRowOf(tx, competitionId);
        expect(after.frozenAt).toBeNull();
        expect(after.updatedAt).toEqual(before.updatedAt);
      }

      const rinaAfter = await registrationRowOf(tx, rina.registrationId);
      expect(rinaAfter.status).toBe("cancelled");
      expect(rinaAfter.cancellationReason).toBe(INSTITUTION_CANCELLATION_REASON);
      expect(rinaAfter.cancelledAt).toEqual(cancelledAt);
      expect(await registrationRowOf(tx, withdrawn.registrationId)).toEqual(withdrawnBefore);
      expect((await registrationRowOf(tx, paidPayer.registrationId)).status).toBe("confirmed");
      expect((await registrationRowOf(tx, endedRegistrant.registrationId)).status).toBe(
        "confirmed",
      );

      const cascadeRows = await auditRowsForCompetition(
        tx,
        owner.institutionId,
        FROZEN_EVENT,
        paid,
      );
      expect(cascadeRows).toHaveLength(1);
      expect(cascadeRows[0]?.reason).toBe(FRAUD_NOTE);
      expect(cascadeRows[0]?.metadata).toEqual({
        competitionId: paid,
        guidelineItem: GUIDELINE_ITEM,
        reportIds: [],
        fraudCompetitionId: target,
      });
      const ownFreezeRows = await auditRowsForCompetition(
        tx,
        owner.institutionId,
        FROZEN_EVENT,
        alreadyFrozen,
      );
      expect(ownFreezeRows).toHaveLength(1);
      expect(ownFreezeRows[0]?.metadata).not.toHaveProperty("fraudCompetitionId");

      const fraudRows = await auditRowsOf(tx, owner.institutionId, FRAUD_EVENT);
      expect(fraudRows[0]?.metadata).toMatchObject({
        frozenCompetitionIds: [paid],
        reportIds: [],
      });
      expect(freezeNoticeCalls()).toEqual([
        {
          competitionId: target,
          kind: "cancelled_for_fraud",
          audience: "organizer",
          guidelineItem: GUIDELINE_ITEM,
          note: FRAUD_NOTE,
          frozenCompetitionTitles: ["Lomba Bayar"],
          epoch: cancelledAt.getTime(),
        },
        {
          competitionId: paid,
          kind: "frozen",
          audience: "participants",
          epoch: cancelledAt.getTime(),
        },
      ]);
      expect(vi.mocked(enqueueCompetitionSearchSync).mock.calls).toEqual([
        [{ competitionId: target, action: "upsert" }],
        [{ competitionId: paid, action: "upsert" }],
      ]);
      expect(result.frozenCompetitionIds).toEqual([paid]);

      const queue = await listReportQueue(staffId, tx, new Date(cancelledAt.getTime() + HOUR_MS));
      const paidEntry = queue.frozen.find((entry) => entry.competitionId === paid);
      expect(paidEntry?.workspaceSuspended).toBe(true);
      expect(paidEntry?.frozenWithFraudOf).toEqual({
        competitionId: target,
        title: "Lomba Esai Nasional 2027",
      });
      const alreadyFrozenEntry = queue.frozen.find(
        (entry) => entry.competitionId === alreadyFrozen,
      );
      expect(alreadyFrozenEntry?.workspaceSuspended).toBe(true);
      expect(alreadyFrozenEntry?.frozenWithFraudOf).toBeNull();

      clearEnqueueSpies();
      const liftOutcome = await settle(
        liftCompetitionFreeze(
          staffId,
          paid,
          { note: LIFT_NOTE },
          tx,
          new Date(cancelledAt.getTime() + 2 * HOUR_MS),
        ),
      );
      expect((await competitionRowOf(tx, paid)).frozenAt).toEqual(cancelledAt);
      expect(
        await auditRowsForCompetition(tx, owner.institutionId, LIFTED_EVENT, paid),
      ).toHaveLength(0);
      expect(freezeNoticeCalls()).toHaveLength(0);
      expectRefusal(liftOutcome, CompetitionFreezeError, {
        code: "freeze_lift_workspace_suspended",
        status: 409,
      });

      const secondFraud = await fraud(
        tx,
        staffId,
        alreadyFrozen,
        [],
        new Date(cancelledAt.getTime() + 3 * HOUR_MS),
      );
      expect(secondFraud.frozenCompetitionIds).toEqual([]);
      expect((await institutionRowOf(tx, owner.institutionId)).suspendedAt).toEqual(cancelledAt);
      expect(await auditRowsOf(tx, owner.institutionId, SUSPENDED_EVENT)).toHaveLength(1);
      expect((await competitionRowOf(tx, alreadyFrozen)).cancelledAt).toEqual(
        new Date(cancelledAt.getTime() + 3 * HOUR_MS),
      );

      await reinstateInstitution(
        staffId,
        owner.institutionId,
        "Dipulihkan setelah pemeriksaan.",
        tx,
      );
      await liftCompetitionFreeze(
        staffId,
        paid,
        { note: LIFT_NOTE },
        tx,
        new Date(clock.getTime() + 9 * DAY_MS),
      );
      const lifted = await competitionRowOf(tx, paid);
      expect(lifted.frozenAt).toBeNull();
      expect(lifted.dateCheckRequiredAt).toBeNull();
    });
  }, 300000);

  it("a fraud cancellation clears the waiting state of a competition frozen while waiting", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildFreeWorkspace(tx, "Lomba Menunggu");
      const staffId = await seedStaff(tx);
      const closeAt = await registrationEndOf(tx, competitionId);
      await freezeCompetitionOnReport(
        tx,
        staffId,
        competitionId,
        new Date(closeAt.getTime() - DAY_MS),
      );
      await liftCompetitionFreeze(
        staffId,
        competitionId,
        { note: LIFT_NOTE },
        tx,
        new Date(closeAt.getTime() + DAY_MS),
      );
      expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).not.toBeNull();
      await freezeCompetitionOnReport(
        tx,
        staffId,
        competitionId,
        new Date(closeAt.getTime() + DAY_MS + HOUR_MS),
      );

      await fraud(
        tx,
        staffId,
        competitionId,
        [],
        new Date(closeAt.getTime() + DAY_MS + 2 * HOUR_MS),
      );

      const after = await competitionRowOf(tx, competitionId);
      expect(after.dateCheckRequiredAt).toBeNull();
      expect(after.frozenAt).toBeNull();
      expect(after.cancelledAt).not.toBeNull();
    });
  }, 300000);

  it("staff tied to the workspace cannot suspend it", async () => {
    await inRollback(async (tx) => {
      const { owner } = await buildFreeWorkspace(tx, "Lomba Terjaga");
      const tiedStaffId = await seedTiedStaff(tx, owner.institutionId);
      const staffId = await seedStaff(tx);

      const outcome = await settle(
        suspendInstitution(tiedStaffId, owner.institutionId, "Uji penangguhan.", tx),
      );

      const refused = await institutionRowOf(tx, owner.institutionId);
      expect(refused.suspendedAt).toBeNull();
      expect(refused.suspensionReason).toBeNull();
      expect(await auditRowsOf(tx, owner.institutionId, SUSPENDED_EVENT)).toHaveLength(0);
      expectRefusal(outcome, OperatorActorError, {
        code: "operator_actor_conflicted",
        status: 403,
      });

      await suspendInstitution(staffId, owner.institutionId, "Uji penangguhan.", tx);
      expect((await institutionRowOf(tx, owner.institutionId)).suspendedAt).not.toBeNull();
      expect(await auditRowsOf(tx, owner.institutionId, SUSPENDED_EVENT)).toHaveLength(1);
    });
  }, 300000);

  it("staff tied to the workspace cannot reinstate a workspace a fraud cancellation suspended", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildFreeWorkspace(tx, "Lomba Terjaga");
      const staffId = await seedStaff(tx);
      await freezeCompetitionOnReport(tx, staffId, competitionId);
      await fraud(tx, staffId, competitionId, []);
      const before = await institutionRowOf(tx, owner.institutionId);
      const tiedStaffId = await seedTiedStaff(tx, owner.institutionId);

      const outcome = await settle(
        reinstateInstitution(
          tiedStaffId,
          owner.institutionId,
          "Dipulihkan setelah pemeriksaan.",
          tx,
        ),
      );

      expect(await institutionRowOf(tx, owner.institutionId)).toEqual(before);
      expect(await auditRowsOf(tx, owner.institutionId, REINSTATED_EVENT)).toHaveLength(0);
      expectRefusal(outcome, OperatorActorError, {
        code: "operator_actor_conflicted",
        status: 403,
      });

      await reinstateInstitution(
        staffId,
        owner.institutionId,
        "Dipulihkan setelah pemeriksaan.",
        tx,
      );
      expect((await institutionRowOf(tx, owner.institutionId)).suspendedAt).toBeNull();
      expect(await auditRowsOf(tx, owner.institutionId, REINSTATED_EVENT)).toHaveLength(1);
    });
  }, 300000);

  it("a fraud cancellation with report ids that are not a list is refused before anything is written", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildFreeWorkspace(tx, "Lomba Terjaga");
      const staffId = await seedStaff(tx);
      const reportId = await freezeCompetitionOnReport(tx, staffId, competitionId);

      const outcomes = [];
      for (const reportIds of [reportId, 5, [reportId, 5]]) {
        const input = { reportIds, guidelineItem: GUIDELINE_ITEM, note: FRAUD_NOTE };
        outcomes.push(await settle(cancelCompetitionForFraud(staffId, competitionId, input, tx)));
      }

      const competition = await competitionRowOf(tx, competitionId);
      expect(competition.cancelledAt).toBeNull();
      expect(competition.frozenAt).not.toBeNull();
      expect((await institutionRowOf(tx, owner.institutionId)).suspendedAt).toBeNull();
      expect(await auditRowsOf(tx, owner.institutionId, FRAUD_EVENT)).toHaveLength(0);
      for (const outcome of outcomes) {
        expectRefusal(outcome, CompetitionFreezeError, { code: "report_ids_invalid", status: 400 });
      }

      await fraud(tx, staffId, competitionId, []);
      expect((await competitionRowOf(tx, competitionId)).cancelledAt).not.toBeNull();
    });
  }, 300000);
});
