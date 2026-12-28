// @vitest-environment node

// What a frozen or waiting competition refuses its participants, against real rows: a new
// registration, team, team submission, invite and invite acceptance, the paused document and entry
// uploads, and the withdrawal cutoff that does not apply during a freeze. Accounts come through the
// real sign-up and host step services, the Email organisasi through its real code services,
// workspaces, invitations and drafts through their services, publishing through the real publish
// route, registrations and teams through their services, reports through the report service, and the
// freeze and the lift through their services. A row is planted directly only where no production
// path reaches it, and each such place says so. Every test runs in a transaction that is rolled back.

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
// bytes answer the type the stored key's folder holds: a JPEG for a document, a PDF for an entry.
const storage = vi.hoisted(() => ({
  presign: vi.fn(async (key: string) => `https://r2.test/${key}`),
  jpegHead: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
  pdfHead: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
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
    readObjectHead: async (key: string) =>
      key.startsWith("submissions/") ? storage.pdfHead : storage.jpegHead,
    listObjects: async () => [],
    deleteObject: async () => undefined,
  };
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
import { confirmCompetitionWillProceed } from "@/server/competitions/competition-participation-service";
import {
  freezeCompetition,
  liftCompetitionFreeze,
} from "@/server/competitions/competition-freeze-service";
import { createCompetitionReport } from "@/server/competitions/competition-report-service";
import { RegistrationError } from "@/server/registrations/registration-core";
import {
  cancelRegistration,
  createIndividualRegistration,
} from "@/server/registrations/registration-service";
import { TeamError } from "@/server/teams/team-core";
import {
  acceptTeamInvitationForUser,
  createTeam,
  inviteTeamMember,
} from "@/server/teams/team-service";
import {
  cancelTeamRegistration,
  submitTeamRegistration,
} from "@/server/teams/team-registration-service";
import {
  RegistrationDocumentError,
  buildRequestObjectPrefix,
} from "@/server/registration-documents/registration-document-core";
import {
  createDocumentRequest,
  deleteRequestDocumentFile,
  finalizeRequestDocumentUpload,
  listDocumentRequestsForRegistration,
  prepareRequestDocumentUpload,
} from "@/server/registration-documents/registration-document-service";
import { SubmissionError } from "@/server/submissions/submission-core";
import { buildSubmissionRegistrationPrefix } from "@/server/submissions/submission-constants";
import {
  createOrReplaceSubmission,
  generateSubmissionUploadUrl,
} from "@/server/submissions/submission-service";
import {
  generateManualProofUploadUrl,
  submitManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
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
const REPORT_INPUT = { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" };
const WITHDRAWAL_REASON = "Berhalangan hadir.";
const TEAM_DRAFT: CompetitionDraftFields = { mode: "team", minTeamSize: 2, maxTeamSize: 4 };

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

type StoredDates = { closeAt: Date; eventStartAt: Date };

// A draft field beyond the defaults is set by one updateCompetitionDraft call on the draft, before
// publish. The patch is built from the dates the draft stored, so it can name an offset of them.
type DraftPatchOf = (dates: StoredDates) => CompetitionDraftFields;

// The competition PATCH refuses a cabang-owned field on a hosted competition, so those fields go
// through the cabang save. Registration and team flows still read mode, team sizes and minimum
// from the competition row, so that row is planted with the values the patch used to write.
const applyDraftPatch = async (
  tx: Database,
  owner: Owner,
  competitionId: string,
  patch: CompetitionDraftFields,
): Promise<void> => {
  const {
    registrationEndAt,
    mode,
    minTeamSize,
    maxTeamSize,
    minimumParticipantEntries,
    ...competitionPatch
  } = patch;
  const cabangChange = {
    ...(registrationEndAt instanceof Date
      ? { registrationEnd: dateAndTimeOf(registrationEndAt, true) }
      : {}),
    ...(mode ? { mode } : {}),
    ...(minTeamSize !== undefined ? { minTeamSize } : {}),
    ...(maxTeamSize !== undefined ? { maxTeamSize } : {}),
    ...(minimumParticipantEntries !== undefined ? { minimumParticipantEntries } : {}),
  };
  if (Object.keys(cabangChange).length > 0) {
    const [first] = await loadHostedCategories(tx, competitionId);
    await setHostedCategoriesForEditor(
      owner.ownerId,
      competitionId,
      { categories: [{ ...first!, ...cabangChange }] },
      tx,
    );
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
  }
  if (Object.keys(competitionPatch).length > 0) {
    await updateCompetitionDraft(owner.ownerId, competitionId, competitionPatch, tx);
  }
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
  patchOf?: DraftPatchOf,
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
  if (patchOf) {
    await applyDraftPatch(tx, owner, draft.id, patchOf(await storedDatesOf(tx, draft.id)));
  }
  return draft.id;
};

const createPaidDraft = async (
  tx: Database,
  owner: Owner,
  title: string,
  patchOf?: DraftPatchOf,
): Promise<string> => {
  await preparePaidSelling(tx, owner);
  const competitionId = await createPublishableDraft(tx, owner, title, patchOf);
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

// A published competition: the draft is published through the publish route, and the stored status
// is the precondition every test reads.
const buildPublishedCompetition = async (
  tx: Database,
  title: string,
  patchOf?: DraftPatchOf,
  owner?: Owner,
): Promise<{ owner: Owner; competitionId: string }> => {
  const competitionOwner = owner ?? (await buildUntickedOwner(tx));
  const competitionId = await createPublishableDraft(tx, competitionOwner, title, patchOf);
  await pressPublish(tx, competitionOwner, competitionId);
  expect(await storedStatusOf(tx, competitionId)).toBe("published");
  return { owner: competitionOwner, competitionId };
};

// A paid competition: the workspace is ticked by its organization email, staff check the name, and
// the draft is published through the publish route.
const buildPublishedPaidCompetition = async (
  tx: Database,
  title: string,
  patchOf?: DraftPatchOf,
): Promise<{ owner: Owner; competitionId: string }> => {
  const owner = await buildPathATick(tx);
  const competitionId = await createPaidDraft(tx, owner, title, patchOf);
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

// The registration close and the event start, as the draft stored them.
const storedDatesOf = async (tx: Database, competitionId: string): Promise<StoredDates> => {
  const row = await competitionRowOf(tx, competitionId);
  if (!row.registrationEndAt || !row.eventStartAt) throw new Error("A date is missing");
  return {
    closeAt: row.registrationEndAt,
    eventStartAt: row.eventStartAt,
  };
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
  liftCompetitionFreeze(staffId, competitionId, { note: "Tidak terbukti." }, tx, now);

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

const refusalOf = async (promise: Promise<unknown>): Promise<unknown> => {
  const outcome = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  if (outcome === null) throw new Error("Expected a refusal, but the call resolved");
  return outcome;
};

const expectRefusal = (
  error: unknown,
  errorClass: new (...args: never[]) => Error,
  code: string,
  status: number,
) => {
  expect(error).toBeInstanceOf(errorClass);
  expect(error).toMatchObject({ code, status });
};

// ── Participants and teams ───────────────────────────────────────────────────────────────────

type FormedTeam = { teamId: string; captainId: string; memberIds: string[] };

// A team of the captain and the members, each joined through an invite and its acceptance, with the
// clock the caller names.
const formTeam = async (
  tx: Database,
  competitionId: string,
  name: string,
  memberCount: number,
  now: Date,
): Promise<FormedTeam> => {
  const captainId = await signUpCandidate(tx);
  const team = await createTeam(captainId, competitionId, { name }, tx, now);
  const memberIds: string[] = [];
  for (let index = 0; index < memberCount; index += 1) {
    const memberId = await signUpCandidate(tx);
    const invitation = await inviteTeamMember(
      captainId,
      team.id,
      { invitedIdentifier: await usernameOf(tx, memberId) },
      tx,
      now,
    );
    await acceptTeamInvitationForUser(invitation.id, memberId, tx, now);
    memberIds.push(memberId);
  }
  return { teamId: team.id, captainId, memberIds };
};

const invitationRowsOf = async (tx: Database, teamId: string) =>
  tx
    .select()
    .from(schema.teamInvitations)
    .where(eq(schema.teamInvitations.teamId, teamId))
    .orderBy(asc(schema.teamInvitations.createdAt));

const registrationRowsOf = async (tx: Database, competitionId: string, studentId: string) =>
  tx
    .select()
    .from(schema.competitionRegistrations)
    .where(
      and(
        eq(schema.competitionRegistrations.competitionId, competitionId),
        eq(schema.competitionRegistrations.studentId, studentId),
      ),
    );

const teamRegistrationRowsOf = async (tx: Database, teamId: string) =>
  tx
    .select()
    .from(schema.competitionRegistrations)
    .where(eq(schema.competitionRegistrations.teamId, teamId));

const teamStatusOf = async (tx: Database, teamId: string) => {
  const [row] = await tx
    .select({ status: schema.teams.status })
    .from(schema.teams)
    .where(eq(schema.teams.id, teamId));
  if (!row) throw new Error("No team row");
  return row.status;
};

const paymentIdOfRegistration = async (tx: Database, registrationId: string): Promise<string> => {
  const [row] = await tx
    .select({ id: schema.financePayments.id })
    .from(schema.financePayments)
    .where(eq(schema.financePayments.competitionRegistrationId, registrationId));
  if (!row) throw new Error("No payment row");
  return row.id;
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("participant paths under a freeze (real database)", () => {
  it("a frozen competition refuses a new individual registration", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildPublishedCompetition(tx, "Lomba Beku");
      const staffId = await seedStaff(tx);
      const registrationAt = await registrationNowOf(tx, competitionId);
      await freezeCompetitionOnReport(tx, staffId, competitionId, registrationAt);
      const candidateId = await signUpCandidate(tx);

      const error = await refusalOf(
        createIndividualRegistration(
          candidateId,
          competitionId,
          tx,
          new Date(registrationAt.getTime() + HOUR_MS),
        ),
      );

      expectRefusal(error, RegistrationError, "competition_frozen", 409);
      expect(await registrationRowsOf(tx, competitionId, candidateId)).toEqual([]);
    });
  }, 300_000);

  it("a competition waiting for the date check refuses a new individual registration as paused", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Tunggu");
      const staffId = await seedStaff(tx);
      await makeCompetitionWait(tx, staffId, competitionId);
      const dates = await storedDatesOf(tx, competitionId);
      const [first] = await loadHostedCategories(tx, competitionId);
      const laterClose = new Date(dates.closeAt.getTime() + 3 * DAY_MS);
      await setHostedCategoriesForEditor(
        owner.ownerId,
        competitionId,
        { categories: [{ ...first!, registrationEnd: dateAndTimeOf(laterClose, true) }] },
        tx,
      );
      const candidateId = await signUpCandidate(tx);

      const error = await refusalOf(
        createIndividualRegistration(
          candidateId,
          competitionId,
          tx,
          new Date(dates.closeAt.getTime() + DAY_MS + HOUR_MS),
        ),
      );

      expectRefusal(error, RegistrationError, "competition_registration_paused", 409);
      expect(await registrationRowsOf(tx, competitionId, candidateId)).toEqual([]);
    });
  }, 300_000);

  it("a frozen competition refuses a new team", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildPublishedCompetition(tx, "Lomba Tim", () => TEAM_DRAFT);
      const staffId = await seedStaff(tx);
      const teamAt = await registrationNowOf(tx, competitionId);
      await freezeCompetitionOnReport(tx, staffId, competitionId, teamAt);
      const captainId = await signUpCandidate(tx);

      const error = await refusalOf(
        createTeam(
          captainId,
          competitionId,
          { name: "Tim Baru" },
          tx,
          new Date(teamAt.getTime() + HOUR_MS),
        ),
      );

      expectRefusal(error, TeamError, "competition_frozen", 409);
      const teamsOfCaptain = await tx
        .select({ id: schema.teams.id })
        .from(schema.teams)
        .where(eq(schema.teams.captainId, captainId));
      expect(teamsOfCaptain).toEqual([]);
    });
  }, 300_000);

  it("a frozen competition refuses an invite to a forming team", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildPublishedCompetition(tx, "Lomba Tim", () => TEAM_DRAFT);
      const staffId = await seedStaff(tx);
      const teamAt = await registrationNowOf(tx, competitionId);
      const team = await formTeam(tx, competitionId, "Tim Satu", 0, teamAt);
      const inviteeId = await signUpCandidate(tx);
      const invitationsBefore = await invitationRowsOf(tx, team.teamId);
      await freezeCompetitionOnReport(tx, staffId, competitionId, teamAt);

      const error = await refusalOf(
        inviteTeamMember(
          team.captainId,
          team.teamId,
          { invitedIdentifier: await usernameOf(tx, inviteeId) },
          tx,
          new Date(teamAt.getTime() + HOUR_MS),
        ),
      );

      expectRefusal(error, TeamError, "competition_frozen", 409);
      expect(await invitationRowsOf(tx, team.teamId)).toEqual(invitationsBefore);
    });
  }, 300_000);

  it("a frozen competition refuses an invite acceptance", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildPublishedCompetition(tx, "Lomba Tim", () => TEAM_DRAFT);
      const staffId = await seedStaff(tx);
      const teamAt = await registrationNowOf(tx, competitionId);
      const team = await formTeam(tx, competitionId, "Tim Dua", 0, teamAt);
      const inviteeId = await signUpCandidate(tx);
      const invitation = await inviteTeamMember(
        team.captainId,
        team.teamId,
        { invitedIdentifier: await usernameOf(tx, inviteeId) },
        tx,
        teamAt,
      );
      await freezeCompetitionOnReport(tx, staffId, competitionId, teamAt);

      const error = await refusalOf(
        acceptTeamInvitationForUser(
          invitation.id,
          inviteeId,
          tx,
          new Date(teamAt.getTime() + HOUR_MS),
        ),
      );

      expectRefusal(error, TeamError, "competition_frozen", 409);
      const memberships = await tx
        .select({ id: schema.teamMemberships.id })
        .from(schema.teamMemberships)
        .where(
          and(
            eq(schema.teamMemberships.teamId, team.teamId),
            eq(schema.teamMemberships.userId, inviteeId),
          ),
        );
      expect(memberships).toEqual([]);
      const [invitationRow] = await tx
        .select({ status: schema.teamInvitations.status })
        .from(schema.teamInvitations)
        .where(eq(schema.teamInvitations.id, invitation.id));
      expect(invitationRow?.status).toBe("pending");
    });
  }, 300_000);

  it("a frozen competition refuses a team submission", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildPublishedCompetition(tx, "Lomba Tim", () => TEAM_DRAFT);
      const staffId = await seedStaff(tx);
      const teamAt = await registrationNowOf(tx, competitionId);
      const team = await formTeam(tx, competitionId, "Tim Tiga", 0, teamAt);
      const inviteeId = await signUpCandidate(tx);
      await inviteTeamMember(
        team.captainId,
        team.teamId,
        { invitedIdentifier: await usernameOf(tx, inviteeId) },
        tx,
        teamAt,
      );
      await freezeCompetitionOnReport(tx, staffId, competitionId, teamAt);

      const error = await refusalOf(
        submitTeamRegistration(
          team.captainId,
          competitionId,
          team.teamId,
          tx,
          new Date(teamAt.getTime() + HOUR_MS),
        ),
      );

      expectRefusal(error, TeamError, "competition_frozen", 409);
      expect(await teamStatusOf(tx, team.teamId)).toBe("forming");
      expect(await teamRegistrationRowsOf(tx, team.teamId)).toEqual([]);
    });
  }, 300_000);

  it("a frozen competition refuses an invite to a registered team", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildPublishedCompetition(tx, "Lomba Tim", () => TEAM_DRAFT);
      const staffId = await seedStaff(tx);
      const teamAt = await registrationNowOf(tx, competitionId);
      const team = await formTeam(tx, competitionId, "Tim Empat", 1, teamAt);
      await submitTeamRegistration(team.captainId, competitionId, team.teamId, tx, teamAt);
      const inviteeId = await signUpCandidate(tx);
      const invitationsBefore = await invitationRowsOf(tx, team.teamId);
      await freezeCompetitionOnReport(tx, staffId, competitionId, teamAt);

      const error = await refusalOf(
        inviteTeamMember(
          team.captainId,
          team.teamId,
          { invitedIdentifier: await usernameOf(tx, inviteeId) },
          tx,
          new Date(teamAt.getTime() + HOUR_MS),
        ),
      );

      expectRefusal(error, TeamError, "competition_frozen", 409);
      expect(await invitationRowsOf(tx, team.teamId)).toEqual(invitationsBefore);
    });
  }, 300_000);

  it("document uploads pause during a freeze and the sent file stays", async () => {
    await inRollback(async (tx) => {
      const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Berkas");
      const staffId = await seedStaff(tx);
      const dates = await storedDatesOf(tx, competitionId);
      const registrationAt = await registrationNowOf(tx, competitionId);
      const actionAt = new Date(registrationAt.getTime() + 2 * HOUR_MS);
      const candidateId = await signUpCandidate(tx);
      const registration = await createIndividualRegistration(
        candidateId,
        competitionId,
        tx,
        registrationAt,
      );
      const { requestId } = await createDocumentRequest(
        owner.institutionId,
        competitionId,
        owner.ownerId,
        registration.id,
        { title: "Kartu pelajar", instructions: null, dueAt: dates.closeAt },
        tx,
        registrationAt,
      );
      const grant = await prepareRequestDocumentUpload(
        candidateId,
        requestId,
        { originalFileName: "ktp.jpg", contentType: "image/jpeg", fileSizeBytes: 1024 },
        tx,
      );
      const sentFile = await finalizeRequestDocumentUpload(
        candidateId,
        requestId,
        { r2Key: grant.r2Key, originalFileName: "ktp.jpg" },
        tx,
        registrationAt,
      );
      await freezeCompetitionOnReport(
        tx,
        staffId,
        competitionId,
        new Date(registrationAt.getTime() + HOUR_MS),
      );
      storage.presign.mockClear();

      const prepareError = await refusalOf(
        prepareRequestDocumentUpload(
          candidateId,
          requestId,
          { originalFileName: "ktp-2.jpg", contentType: "image/jpeg", fileSizeBytes: 1024 },
          tx,
        ),
      );
      const newKey = `${buildRequestObjectPrefix(competitionId, registration.id, requestId)}${randomUUID()}`;
      const finalizeError = await refusalOf(
        finalizeRequestDocumentUpload(
          candidateId,
          requestId,
          { r2Key: newKey, originalFileName: "ktp-2.jpg" },
          tx,
          actionAt,
        ),
      );
      const deleteError = await refusalOf(
        deleteRequestDocumentFile(candidateId, sentFile.id, tx, actionAt),
      );

      expect(prepareError).toBeInstanceOf(RegistrationDocumentError);
      expect(prepareError).toMatchObject({ code: "competition_frozen", httpStatus: 409 });
      expect(storage.presign).not.toHaveBeenCalled();
      expect(finalizeError).toBeInstanceOf(RegistrationDocumentError);
      expect(finalizeError).toMatchObject({ code: "competition_frozen", httpStatus: 409 });
      const fileRows = await tx
        .select({ id: schema.competitionDocumentRequestFiles.id })
        .from(schema.competitionDocumentRequestFiles)
        .where(eq(schema.competitionDocumentRequestFiles.requestId, requestId));
      expect(fileRows).toEqual([{ id: sentFile.id }]);
      expect(deleteError).toBeInstanceOf(RegistrationDocumentError);
      expect(deleteError).toMatchObject({ code: "competition_frozen", httpStatus: 409 });
      const [stillThere] = await tx
        .select({ id: schema.competitionDocumentRequestFiles.id })
        .from(schema.competitionDocumentRequestFiles)
        .where(eq(schema.competitionDocumentRequestFiles.id, sentFile.id));
      expect(stillThere).toEqual({ id: sentFile.id });
      const listed = await listDocumentRequestsForRegistration(
        candidateId,
        registration.id,
        tx,
        actionAt,
      );
      expect(listed.flatMap((request) => request.files.map((file) => file.id))).toEqual([
        sentFile.id,
      ]);
    });
  }, 300_000);

  it("entry uploads pause during a freeze and the saved entry stays", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildPublishedCompetition(tx, "Lomba Karya");
      const staffId = await seedStaff(tx);
      const dates = await storedDatesOf(tx, competitionId);
      const candidateId = await signUpCandidate(tx);
      const registration = await createIndividualRegistration(
        candidateId,
        competitionId,
        tx,
        await registrationNowOf(tx, competitionId),
      );
      const entryAt = new Date(dates.eventStartAt.getTime() + HOUR_MS);
      const grant = await generateSubmissionUploadUrl(
        competitionId,
        registration.id,
        candidateId,
        { fileName: "karya.pdf", sizeBytes: 1024 },
        tx,
        entryAt,
      );
      const saved = await createOrReplaceSubmission(
        competitionId,
        registration.id,
        candidateId,
        { fileKey: grant.fileKey, fileName: "karya.pdf", fileSizeBytes: null },
        tx,
        entryAt,
      );
      expect(saved.version).toBe(1);
      await freezeCompetitionOnReport(
        tx,
        staffId,
        competitionId,
        new Date(dates.eventStartAt.getTime() + 2 * HOUR_MS),
      );
      storage.presign.mockClear();
      const actionAt = new Date(dates.eventStartAt.getTime() + 3 * HOUR_MS);

      const grantError = await refusalOf(
        generateSubmissionUploadUrl(
          competitionId,
          registration.id,
          candidateId,
          { fileName: "karya-2.pdf", sizeBytes: 1024 },
          tx,
          actionAt,
        ),
      );
      const newKey = `${buildSubmissionRegistrationPrefix(competitionId, registration.id)}${randomUUID()}`;
      const saveError = await refusalOf(
        createOrReplaceSubmission(
          competitionId,
          registration.id,
          candidateId,
          { fileKey: newKey, fileName: "karya-2.pdf", fileSizeBytes: null },
          tx,
          actionAt,
        ),
      );
      expectRefusal(grantError, SubmissionError, "competition_frozen", 409);
      expect(storage.presign).not.toHaveBeenCalled();
      expectRefusal(saveError, SubmissionError, "competition_frozen", 409);
      const [row] = await tx
        .select()
        .from(schema.competitionSubmissions)
        .where(eq(schema.competitionSubmissions.registrationId, registration.id));
      expect(row?.fileKey).toBe(grant.fileKey);
      expect(row?.version).toBe(1);
    });
  }, 300_000);

  // The withdrawal tests share one build: a competition that allows withdrawal with a cutoff of 3
  // days, a registrant, and a free team of two that submitted, all inside the registration window.
  type WithdrawalBuild = {
    owner: Owner;
    competitionId: string;
    staffId: string;
    dates: StoredDates;
    registrationId: string;
    candidateId: string;
    team: FormedTeam;
  };

  const buildWithdrawalCompetition = async (
    tx: Database,
    options: {
      allowCancellation: boolean;
      cancellationCutoffDays: number | null;
      minimumParticipantEntries?: number;
    },
  ): Promise<WithdrawalBuild> => {
    const { owner, competitionId } = await buildPublishedCompetition(
      tx,
      "Lomba Mundur",
      (dates) => ({
        mode: "both",
        minTeamSize: 2,
        maxTeamSize: 4,
        allowCancellation: options.allowCancellation,
        cancellationCutoffDays: options.cancellationCutoffDays,
        registrationEndAt: new Date(dates.eventStartAt.getTime() - DAY_MS),
        ...(options.minimumParticipantEntries === undefined
          ? {}
          : { minimumParticipantEntries: options.minimumParticipantEntries }),
      }),
    );
    const staffId = await seedStaff(tx);
    const dates = await storedDatesOf(tx, competitionId);
    const registrationAt = await registrationNowOf(tx, competitionId);
    const candidateId = await signUpCandidate(tx);
    const registration = await createIndividualRegistration(
      candidateId,
      competitionId,
      tx,
      registrationAt,
    );
    const team = await formTeam(tx, competitionId, "Tim Mundur", 1, registrationAt);
    await submitTeamRegistration(team.captainId, competitionId, team.teamId, tx, registrationAt);
    return {
      owner,
      competitionId,
      staffId,
      dates,
      registrationId: registration.id,
      candidateId,
      team,
    };
  };

  const withdrawIndividual = (tx: Database, build: WithdrawalBuild, now: Date) =>
    cancelRegistration(
      build.candidateId,
      build.competitionId,
      build.registrationId,
      WITHDRAWAL_REASON,
      tx,
      now,
    );

  const withdrawTeam = (tx: Database, build: WithdrawalBuild, now: Date) =>
    cancelTeamRegistration(
      build.team.captainId,
      build.competitionId,
      build.team.teamId,
      WITHDRAWAL_REASON,
      tx,
      now,
    );

  const expectBothWithdrawalsRefused = async (
    tx: Database,
    build: WithdrawalBuild,
    now: Date,
    code: string,
  ) => {
    const individualError = await refusalOf(withdrawIndividual(tx, build, now));
    const teamError = await refusalOf(withdrawTeam(tx, build, now));
    expectRefusal(individualError, RegistrationError, code, 422);
    expectRefusal(teamError, TeamError, code, 422);
    const [registration] = await registrationRowsOf(tx, build.competitionId, build.candidateId);
    expect(registration?.status).toBe("confirmed");
    const teamRegistrations = await teamRegistrationRowsOf(tx, build.team.teamId);
    expect(teamRegistrations.map((row) => row.status)).toEqual(["confirmed", "confirmed"]);
  };

  it("outside a freeze the withdrawal cutoff still refuses", async () => {
    await inRollback(async (tx) => {
      const build = await buildWithdrawalCompetition(tx, {
        allowCancellation: true,
        cancellationCutoffDays: 3,
      });

      await expectBothWithdrawalsRefused(
        tx,
        build,
        new Date(build.dates.eventStartAt.getTime() - 2 * DAY_MS),
        "cancellation_window_closed",
      );
    });
  }, 300_000);

  it("during a freeze the withdrawal cutoff does not refuse", async () => {
    await inRollback(async (tx) => {
      const build = await buildWithdrawalCompetition(tx, {
        allowCancellation: true,
        cancellationCutoffDays: 3,
      });
      const withdrawAt = new Date(build.dates.eventStartAt.getTime() - 2 * DAY_MS);
      await freezeCompetitionOnReport(tx, build.staffId, build.competitionId, withdrawAt);

      await withdrawIndividual(tx, build, withdrawAt);
      await withdrawTeam(tx, build, withdrawAt);

      const [registration] = await registrationRowsOf(tx, build.competitionId, build.candidateId);
      expect(registration?.status).toBe("cancelled");
      const teamRegistrations = await teamRegistrationRowsOf(tx, build.team.teamId);
      expect(teamRegistrations.map((row) => row.status)).toEqual(["cancelled", "cancelled"]);
    });
  }, 300_000);

  it("during a freeze a withdrawal after a sent transfer proof is still refused", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await buildPublishedPaidCompetition(tx, "Lomba Bayar", (dates) => ({
        allowCancellation: true,
        cancellationCutoffDays: 3,
        registrationEndAt: new Date(dates.eventStartAt.getTime() - DAY_MS),
      }));
      const staffId = await seedStaff(tx);
      const dates = await storedDatesOf(tx, competitionId);
      const registrationAt = await registrationNowOf(tx, competitionId);
      const candidateId = await signUpCandidate(tx);
      const registration = await createIndividualRegistration(
        candidateId,
        competitionId,
        tx,
        registrationAt,
      );
      const paymentId = await paymentIdOfRegistration(tx, registration.id);
      const grant = await generateManualProofUploadUrl(
        paymentId,
        candidateId,
        { fileName: "bukti.jpg", sizeBytes: 2048 },
        tx,
        registrationAt,
      );
      await submitManualPaymentProof(
        {
          paymentId,
          submittedByUserId: candidateId,
          r2Key: grant.r2Key,
          originalFileName: "bukti.jpg",
        },
        tx,
      );
      const withdrawAt = new Date(dates.eventStartAt.getTime() - 2 * DAY_MS);
      await freezeCompetitionOnReport(tx, staffId, competitionId, withdrawAt);

      const error = await refusalOf(
        cancelRegistration(
          candidateId,
          competitionId,
          registration.id,
          WITHDRAWAL_REASON,
          tx,
          withdrawAt,
        ),
      );

      expectRefusal(error, RegistrationError, "cancellation_not_supported_for_paid", 422);
      const [row] = await registrationRowsOf(tx, competitionId, candidateId);
      expect(row?.status).toBe("confirmed");
    });
  }, 300_000);

  it("during a freeze a withdrawal is still refused when the organizer turned withdrawals off", async () => {
    await inRollback(async (tx) => {
      const build = await buildWithdrawalCompetition(tx, {
        allowCancellation: false,
        cancellationCutoffDays: null,
      });
      const withdrawAt = new Date(build.dates.eventStartAt.getTime() - 2 * DAY_MS);
      await freezeCompetitionOnReport(tx, build.staffId, build.competitionId, withdrawAt);

      await expectBothWithdrawalsRefused(
        tx,
        build,
        withdrawAt,
        "cancellation_disabled_by_institution",
      );
    });
  }, 300_000);

  it("during a freeze a withdrawal after the registration close is still refused", async () => {
    await inRollback(async (tx) => {
      const build = await buildWithdrawalCompetition(tx, {
        allowCancellation: true,
        cancellationCutoffDays: 3,
        minimumParticipantEntries: 5,
      });
      const closeAt = build.dates.closeAt;
      await confirmCompetitionWillProceed(
        build.owner.ownerId,
        build.competitionId,
        tx,
        new Date(closeAt.getTime() + HOUR_MS),
      );
      await freezeCompetitionOnReport(
        tx,
        build.staffId,
        build.competitionId,
        new Date(closeAt.getTime() + 2 * HOUR_MS),
      );

      await expectBothWithdrawalsRefused(
        tx,
        build,
        new Date(closeAt.getTime() + 3 * HOUR_MS),
        "cancellation_window_closed",
      );
    });
  }, 300_000);

  it("during a freeze a withdrawal after the event start is still refused", async () => {
    await inRollback(async (tx) => {
      const build = await buildWithdrawalCompetition(tx, {
        allowCancellation: true,
        cancellationCutoffDays: 3,
      });
      const eventStartAt = build.dates.eventStartAt;
      await freezeCompetitionOnReport(
        tx,
        build.staffId,
        build.competitionId,
        new Date(eventStartAt.getTime() - HOUR_MS),
      );

      await expectBothWithdrawalsRefused(
        tx,
        build,
        new Date(eventStartAt.getTime() + HOUR_MS),
        "cancellation_window_closed",
      );
    });
  }, 300_000);
});
