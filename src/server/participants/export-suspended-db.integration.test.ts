// @vitest-environment node

// What a suspended workspace's owners and staff export and read, against real rows. Accounts come
// through the real sign-up and host step services, the Email organisasi through its real code
// services, workspaces, invitations and drafts through their services, publishing through the real
// publish route, registrations through their services, a transfer proof and an entry through their
// services, results through the result service, the suspension through the moderation service, and
// the exports and the participants list through their route handlers. A row is planted directly only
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
// bytes answer the type the stored key's folder holds: a JPEG for a proof, a PDF for an entry.
const storage = vi.hoisted(() => ({
  presign: vi.fn(async (key: string) => `https://r2.test/${key}`),
  jpegHead: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
  pdfHead: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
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
    readObjectHead: async (key: string) =>
      key.startsWith("submissions/") ? storage.pdfHead : storage.jpegHead,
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
import { CompetitionError } from "@/server/competitions/competition-core";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { loadOrganiserPaymentQueue } from "@/server/finance/organiser-payment-review";
import {
  generateManualProofUploadUrl,
  submitManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { reinstateInstitution, suspendInstitution } from "@/server/moderation/moderation-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import {
  ExportOwnershipError,
  exportRegistrantsAsCsv,
  exportResultsAsCsv,
  exportSubmissionsAsCsv,
} from "@/server/participants/export-service";
import { upsertResultDraft } from "@/server/participants/result-service";
import { getSubmissionForInstitution } from "@/server/participants/submission-file-service";
import {
  createOrReplaceSubmission,
  generateSubmissionUploadUrl,
} from "@/server/submissions/submission-service";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { GET as participantsRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/participants/route";
import { GET as registrantsExportRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/export/registrants/route";
import { GET as submissionsExportRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/export/submissions/route";
import { GET as resultsExportRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/export/results/route";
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
const SUSPENSION_REASON = "Penipuan terbukti.";
const REINSTATEMENT_REASON = "Dipulihkan setelah pemeriksaan.";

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

const phoneNumberOf = async (tx: Database, userId: string): Promise<string> => {
  const [row] = await tx
    .select({ phoneNumber: schema.candidateProfiles.phoneNumber })
    .from(schema.candidateProfiles)
    .where(eq(schema.candidateProfiles.userId, userId));
  if (!row?.phoneNumber) throw new Error("No candidate profile phone number");
  return row.phoneNumber;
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
      email: `ops_export_${suffix}@example.test`,
      username: `ops_export_${suffix}`,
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

const addStaffMember = async (tx: Database, owner: Owner): Promise<string> => {
  const userId = await signUpHost(tx, "rekan");
  const invitation = await createInstitutionInvitation(
    owner.ownerId,
    owner.slug,
    { invitedIdentifier: await usernameOf(tx, userId), invitedRole: "institution_staff" },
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

const createPaidDraft = async (tx: Database, owner: Owner, title: string): Promise<string> => {
  await preparePaidSelling(tx, owner);
  const competitionId = await createPublishableDraft(tx, owner, title);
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
  return competitionId;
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

// A free published competition: the draft is published through the publish route, and the stored
// status is the precondition every test reads.
const buildPublishedFreeCompetition = async (
  tx: Database,
  title: string,
): Promise<{ owner: Owner; competitionId: string }> => {
  const owner = await buildUntickedOwner(tx);
  const competitionId = await createPublishableDraft(tx, owner, title);
  await pressPublish(tx, owner, competitionId);
  expect(await storedStatusOf(tx, competitionId)).toBe("published");
  return { owner, competitionId };
};

// A paid competition: the workspace is ticked by its organization email, staff check the name, and
// the draft is published through the publish route.
const buildPublishedPaidCompetition = async (
  tx: Database,
  title: string,
): Promise<{ owner: Owner; competitionId: string }> => {
  const owner = await buildPathATick(tx);
  const competitionId = await createPaidDraft(tx, owner, title);
  const staffId = await seedStaff(tx);
  await decideNameCheck(staffId, owner.institutionId, { decision: "name_ok" }, tx);
  await pressPublish(tx, owner, competitionId);
  expect(await storedStatusOf(tx, competitionId)).toBe("published");
  return { owner, competitionId };
};

const competitionRowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

// ── The workspace every test reads ───────────────────────────────────────────────────────────

type Registrant = { userId: string; registrationId: string; username: string; email: string };

type ExportWorkspace = {
  owner: Owner;
  staffMemberId: string;
  competitionId: string;
  rina: Registrant;
  andi: Registrant;
};

const paymentIdOfRegistration = async (tx: Database, registrationId: string): Promise<string> => {
  const [row] = await tx
    .select({ id: schema.financePayments.id })
    .from(schema.financePayments)
    .where(eq(schema.financePayments.competitionRegistrationId, registrationId));
  if (!row) throw new Error("No payment row");
  return row.id;
};

const registerParticipant = async (
  tx: Database,
  name: string,
  competitionId: string,
  registrationAt: Date,
): Promise<Registrant> => {
  const userId = await signUpParticipant(tx, `${name}.${freshPart()}@peserta.local`);
  const registration = await createIndividualRegistration(
    userId,
    competitionId,
    tx,
    registrationAt,
  );
  return {
    userId,
    registrationId: registration.id,
    username: await usernameOf(tx, userId),
    email: await emailOf(tx, userId),
  };
};

// A paid competition with its owner and a staff member of the workspace, two registrants, a transfer
// proof of the first, an entry of the second and a draft result of the first.
const buildExportWorkspace = async (tx: Database): Promise<ExportWorkspace> => {
  const { owner, competitionId } = await buildPublishedPaidCompetition(tx, "Lomba Esai");
  const staffMemberId = await addStaffMember(tx, owner);
  const { registrationEndAt, eventStartAt } = await competitionRowOf(tx, competitionId);
  if (!registrationEndAt || !eventStartAt) throw new Error("A date is missing");
  const registrationAt = new Date(registrationEndAt.getTime() - DAY_MS);

  const rina = await registerParticipant(tx, "rina", competitionId, registrationAt);
  const andi = await registerParticipant(tx, "andi", competitionId, registrationAt);

  const paymentId = await paymentIdOfRegistration(tx, rina.registrationId);
  const proofGrant = await generateManualProofUploadUrl(
    paymentId,
    rina.userId,
    { fileName: "bukti.jpg", sizeBytes: 2048 },
    tx,
    registrationAt,
  );
  await submitManualPaymentProof(
    {
      paymentId,
      submittedByUserId: rina.userId,
      r2Key: proofGrant.r2Key,
      originalFileName: "bukti.jpg",
    },
    tx,
  );

  const entryAt = new Date(eventStartAt.getTime() + HOUR_MS);
  const entryGrant = await generateSubmissionUploadUrl(
    competitionId,
    andi.registrationId,
    andi.userId,
    { fileName: "karya.pdf", sizeBytes: 1024 },
    tx,
    entryAt,
  );
  await createOrReplaceSubmission(
    competitionId,
    andi.registrationId,
    andi.userId,
    { fileKey: entryGrant.fileKey, fileName: "karya.pdf", fileSizeBytes: null },
    tx,
    entryAt,
  );

  await upsertResultDraft(
    owner.institutionId,
    competitionId,
    rina.registrationId,
    owner.ownerId,
    { resultLabel: "Juara 1" },
    tx,
  );

  return { owner, staffMemberId, competitionId, rina, andi };
};

// ── Route calls ──────────────────────────────────────────────────────────────────────────────

type ExportKind = "registrants" | "submissions" | "results";

const exportRoutes = {
  registrants: registrantsExportRoute,
  submissions: submissionsExportRoute,
  results: resultsExportRoute,
};

type RouteAnswer = { status: number; text: string; errorCode: string | null };

const readAnswer = async (response: Response): Promise<RouteAnswer> => {
  const text = await response.text();
  let errorCode: string | null = null;
  try {
    errorCode = (JSON.parse(text) as { error?: { code?: string } }).error?.code ?? null;
  } catch {
    errorCode = null;
  }
  return { status: response.status, text, errorCode };
};

const callExportRoute = async (
  tx: Database,
  actorUserId: string,
  kind: ExportKind,
  slug: string,
  competitionId: string,
): Promise<RouteAnswer> => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
  const response = await exportRoutes[kind](
    new Request(
      `http://localhost/api/v1/institutions/${slug}/competitions/${competitionId}/export/${kind}`,
      { method: "GET" },
    ),
    { params: Promise.resolve({ institutionSlug: slug, competitionId }) },
  );
  return readAnswer(response);
};

const callParticipantsRoute = async (
  tx: Database,
  actorUserId: string,
  slug: string,
  competitionId: string,
): Promise<RouteAnswer> => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
  const response = await participantsRoute(
    new Request(
      `http://localhost/api/v1/institutions/${slug}/competitions/${competitionId}/participants`,
      { method: "GET" },
    ),
    { params: Promise.resolve({ institutionSlug: slug, competitionId }) },
  );
  return readAnswer(response);
};

type Settled = { fulfilled: true } | { fulfilled: false; error: unknown };

// A call a test expects to be refused is captured as data, so the answer it gave is asserted next.
const settle = (promise: Promise<unknown>): Promise<Settled> =>
  promise.then(
    () => ({ fulfilled: true as const }),
    (error: unknown) => ({ fulfilled: false as const, error }),
  );

const exportsOf = (
  tx: Database,
  actorUserId: string,
  institutionId: string,
  competitionId: string,
) => [
  exportRegistrantsAsCsv(institutionId, actorUserId, competitionId, tx),
  exportSubmissionsAsCsv(institutionId, actorUserId, competitionId, tx),
  exportResultsAsCsv(institutionId, actorUserId, competitionId, tx),
];

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("exports of a suspended workspace (real database)", () => {
  it("a suspended workspace exports nothing", async () => {
    await inRollback(async (tx) => {
      const workspace = await buildExportWorkspace(tx);
      const { owner, staffMemberId, competitionId, rina } = workspace;
      const staffId = await seedStaff(tx);
      const { institutionId, slug } = owner;

      const exportBefore = await callExportRoute(
        tx,
        owner.ownerId,
        "registrants",
        slug,
        competitionId,
      );
      expect(exportBefore.status).toBe(200);
      expect(exportBefore.text).toContain(rina.email);

      await suspendInstitution(staffId, institutionId, SUSPENSION_REASON, tx);

      for (const actorId of [owner.ownerId, staffMemberId]) {
        for (const kind of ["registrants", "submissions", "results"] as const) {
          const answer = await callExportRoute(tx, actorId, kind, slug, competitionId);
          expect(answer.status, `${kind} by ${actorId}`).toBe(403);
          expect(answer.errorCode, `${kind} by ${actorId}`).toBe("institution_suspended");
        }
      }

      const directCalls = await Promise.all(
        exportsOf(tx, owner.ownerId, institutionId, competitionId).map((call) => settle(call)),
      );
      for (const outcome of directCalls) {
        if (outcome.fulfilled) throw new Error("Expected a refusal, but the export resolved");
        expect(outcome.error).toBeInstanceOf(CompetitionError);
        expect(outcome.error).toMatchObject({ code: "institution_suspended", httpStatus: 403 });
      }

      await reinstateInstitution(staffId, institutionId, REINSTATEMENT_REASON, tx);

      const exportAfter = await callExportRoute(
        tx,
        owner.ownerId,
        "registrants",
        slug,
        competitionId,
      );
      expect(exportAfter.status).toBe(200);
    });
  }, 300_000);

  it("organizer reads while suspended carry no participant email or phone", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId, rina, andi } = await buildExportWorkspace(tx);
      const staffId = await seedStaff(tx);
      await suspendInstitution(staffId, owner.institutionId, SUSPENSION_REASON, tx);

      const participants = await callParticipantsRoute(
        tx,
        owner.ownerId,
        owner.slug,
        competitionId,
      );
      const paymentQueue = await loadOrganiserPaymentQueue(owner.institutionId, competitionId, tx);
      const submission = await getSubmissionForInstitution(
        owner.institutionId,
        owner.ownerId,
        competitionId,
        andi.registrationId,
        tx,
      );

      expect(participants.status).toBe(200);
      const listed = (
        JSON.parse(participants.text) as {
          participants: Array<{ status: string; candidate: { username: string } | null }>;
        }
      ).participants;
      for (const registrant of [rina, andi]) {
        const [stored] = await tx
          .select({ status: schema.competitionRegistrations.status })
          .from(schema.competitionRegistrations)
          .where(eq(schema.competitionRegistrations.id, registrant.registrationId));
        const item = listed.find((entry) => entry.candidate?.username === registrant.username);
        expect(item?.status).toBe(stored?.status);
      }
      expect(paymentQueue).toHaveLength(1);
      expect(paymentQueue[0]?.payer.userId).toBe(rina.userId);
      expect(paymentQueue[0]?.status).toBe("pending_review");
      expect(submission).not.toBeNull();
      expect(submission?.fileName).toBe("karya.pdf");

      const phones = [await phoneNumberOf(tx, rina.userId), await phoneNumberOf(tx, andi.userId)];
      const answers = [participants.text, JSON.stringify(paymentQueue), JSON.stringify(submission)];
      for (const answer of answers) {
        for (const forbidden of [rina.email, andi.email, ...phones]) {
          expect(answer).not.toContain(forbidden);
        }
      }
    });
  }, 300_000);

  it("ownership answers before the suspension", async () => {
    await inRollback(async (tx) => {
      const { owner } = await buildExportWorkspace(tx);
      const { competitionId: otherCompetitionId } = await buildPublishedFreeCompetition(
        tx,
        "Lomba Lain",
      );
      const staffId = await seedStaff(tx);
      await suspendInstitution(staffId, owner.institutionId, SUSPENSION_REASON, tx);

      const answer = await callExportRoute(
        tx,
        owner.ownerId,
        "registrants",
        owner.slug,
        otherCompetitionId,
      );
      const directCalls = await Promise.all(
        exportsOf(tx, owner.ownerId, owner.institutionId, otherCompetitionId).map((call) =>
          settle(call),
        ),
      );

      expect(answer.status).toBe(404);
      expect(answer.errorCode).toBe("not_found");
      for (const outcome of directCalls) {
        if (outcome.fulfilled) throw new Error("Expected a refusal, but the export resolved");
        expect(outcome.error).toBeInstanceOf(ExportOwnershipError);
      }
    });
  }, 300_000);
});
