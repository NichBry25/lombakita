// @vitest-environment node

// What a frozen competition refuses its organizer, what the organizer still reads, and Tampilkan lagi,
// against real rows. Accounts come through the real sign-up and host step services, the Email
// organisasi through its real code services, workspaces, invitations and drafts through their
// services, publishing through the real publish route, registrations through their services, reports
// through the report service, the freeze and the lift through their services, and Tampilkan lagi
// through its route handler. A row is planted directly only where no production path reaches it, and
// each such place says so. Every test runs in a transaction that is rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { AccessError, type AuthenticatedSession } from "@/server/auth/access-core";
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

// The search engine stub: whether it is configured, the hits a query returns, and the two writes the
// sync job makes.
const searchState = vi.hoisted(() => ({
  available: false,
  hits: [] as Array<{ id: string }>,
  addDocuments: vi.fn(async (..._args: unknown[]) => ({})),
  deleteDocument: vi.fn(async (..._args: unknown[]) => ({})),
}));

// The published edit judges a change, then writes it. A test sets this hook to run something between
// the two, on the same transaction. Only the edit-race test sets it.
const editRace = vi.hoisted(() => ({
  beforeEditWrite: null as (() => Promise<void>) | null,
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

vi.mock("@/server/competitions/competition-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/competitions/competition-access")>();
  return {
    ...actual,
    assertPublicFieldsUnchangedByRemovedHost: async (
      ...args: Parameters<typeof actual.assertPublicFieldsUnchangedByRemovedHost>
    ) => {
      const hook = editRace.beforeEditWrite;
      if (hook) {
        editRace.beforeEditWrite = null;
        await hook();
      }
      return actual.assertPublicFieldsUnchangedByRemovedHost(...args);
    },
  };
});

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
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import {
  confirmOrganizationEmailCode,
  issueOrganizationEmailCode,
} from "@/server/host-trust/organization-email-service";
import { savePaymentInstructions } from "@/server/institutions/payment-instructions-service";
import { decideNameCheck } from "@/server/institution-verification/name-check-service";
import { tickByOrganizationDomain } from "@/server/institution-verification/tick-service";
import {
  createCompetitionDraft,
  unpublishCompetition,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { CompetitionError } from "@/server/competitions/competition-core";
import {
  getCompetitionEligibilityForEditor,
  setCompetitionEligibilityForEditor,
} from "@/server/competitions/competition-eligibility-service";
import {
  getCompetitionContactsForEditor,
  listCompetitionContacts,
  replaceCompetitionContactsForEditor,
} from "@/server/competitions/competition-contacts-service";
import {
  getCompetitionRoundsForEditor,
  setCompetitionRoundsForEditor,
} from "@/server/competitions/competition-rounds-service";
import {
  getCompetitionTopicsForEditor,
  setCompetitionTopicsForEditor,
} from "@/server/competitions/competition-topics-service";
import {
  getCompetitionPrizesForEditor,
  setCompetitionPrizesForEditor,
} from "@/server/competitions/competition-prizes-service";
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import { dateAndTimeOf } from "@/server/reposts/repost-category-store";
import {
  setCompetitionFee,
  setCompetitionPaymentWindow,
} from "@/server/competitions/competition-fee-service";
import {
  cancelCompetitionForInsufficientParticipation,
  confirmCompetitionWillProceed,
} from "@/server/competitions/competition-participation-service";
import { listPublicCompetitions } from "@/server/competitions/competition-public-service";
import {
  freezeCompetition,
  liftCompetitionFreeze,
  showCompetitionAgain,
} from "@/server/competitions/competition-freeze-service";
import {
  createCompetitionReport,
  getOrganizerFreezeNotice,
  listReportQueue,
} from "@/server/competitions/competition-report-service";
import { suspendInstitution } from "@/server/moderation/moderation-service";
import { cancelCompetitionAsOps } from "@/server/finance/ops-payment-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import { RegistrationDocumentError } from "@/server/registration-documents/registration-document-core";
import {
  cancelDocumentRequest,
  createDocumentRequest,
  createDocumentRequestsForRegistrations,
  extendDocumentRequestDeadline,
  reviewDocumentRequest,
} from "@/server/registration-documents/registration-document-service";
import { ReviewError, updateRegistrationReview } from "@/server/participants/review-service";
import {
  ResultError,
  publishResult,
  unpublishResult,
  upsertResultDraft,
} from "@/server/participants/result-service";
import {
  CSV_BOM,
  exportRegistrantsAsCsv,
  exportResultsAsCsv,
  exportSubmissionsAsCsv,
} from "@/server/participants/export-service";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { POST as showAgainRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/show-again/route";
import { enqueueCompetitionSearchSync } from "@/server/async/enqueue";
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
const REPORT_INPUT = { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" };
const ORIGINAL_DESCRIPTION = "Deskripsi lomba untuk pengujian.";
const DOCUMENT_INPUT_TITLE = "Kartu pelajar";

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
  editRace.beforeEditWrite = null;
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
const seedStaff = async (
  tx: Database,
  role: "platform_ops" | "finance_ops" = "platform_ops",
): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `ops_freeze_${suffix}@example.test`,
      username: `ops_freeze_${suffix}`,
      role,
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
  extraDraftInput: ExtraDraftInput = {},
): Promise<string> => {
  const draft = await createCompetitionDraft(
    owner.ownerId,
    {
      institutionSlug: owner.slug,
      title,
      description: ORIGINAL_DESCRIPTION,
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

// A report and the freeze of its competition, by staff, with the clock the test names.
const freezeOnReport = async (
  tx: Database,
  staffId: string,
  competitionId: string,
  now?: Date,
): Promise<void> => {
  const reportId = await fileReport(tx, competitionId);
  await freeze(tx, staffId, competitionId, [reportId], now);
};

// A competition waiting for the date check: a report, a freeze a day before the close and a lift a
// day after it, with the precondition asserted.
const makeCompetitionWait = async (
  tx: Database,
  staffId: string,
  competitionId: string,
): Promise<void> => {
  const dates = await storedDatesOf(tx, competitionId);
  await freezeOnReport(tx, staffId, competitionId, new Date(dates.closeAt.getTime() - DAY_MS));
  await lift(tx, staffId, competitionId, new Date(dates.closeAt.getTime() + DAY_MS));
  expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).not.toBeNull();
};

// The after-publish edit that moves the registration close three days past its stored value.
const moveCloseLater = async (tx: Database, owner: Owner, competitionId: string): Promise<void> => {
  const dates = await storedDatesOf(tx, competitionId);
  const [first] = await loadHostedCategories(tx, competitionId);
  const newClose = new Date(dates.closeAt.getTime() + 3 * DAY_MS);
  await setHostedCategoriesForEditor(
    owner.ownerId,
    competitionId,
    { categories: [{ ...first!, registrationEnd: dateAndTimeOf(newClose, true) }] },
    tx,
  );
};

// ── Refusals ─────────────────────────────────────────────────────────────────────────────────

type Settled = { fulfilled: true } | { fulfilled: false; error: unknown };

// A call a test expects to be refused is captured as data, so the post-state it could have changed
// is asserted before the refusal is.
const settle = (promise: Promise<unknown>): Promise<Settled> =>
  promise.then(
    () => ({ fulfilled: true as const }),
    (error: unknown) => ({ fulfilled: false as const, error }),
  );

const expectRefused = (
  outcome: Settled,
  errorClass: new (...args: never[]) => Error,
  code: string,
  httpStatus: number,
): void => {
  if (outcome.fulfilled) throw new Error("Expected a refusal, but the call resolved");
  expect(outcome.error).toBeInstanceOf(errorClass);
  expect(outcome.error).toMatchObject({ code, httpStatus });
};

// ── Row readers ──────────────────────────────────────────────────────────────────────────────

const registrationRowOf = async (tx: Database, competitionId: string, studentId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitionRegistrations)
    .where(
      and(
        eq(schema.competitionRegistrations.competitionId, competitionId),
        eq(schema.competitionRegistrations.studentId, studentId),
      ),
    );
  if (!row) throw new Error("No registration row");
  return row;
};

const documentRequestsOf = async (tx: Database, registrationId: string) =>
  tx
    .select()
    .from(schema.competitionDocumentRequests)
    .where(eq(schema.competitionDocumentRequests.registrationId, registrationId));

const documentRequestOf = async (tx: Database, requestId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitionDocumentRequests)
    .where(eq(schema.competitionDocumentRequests.id, requestId));
  if (!row) throw new Error("No document request row");
  return row;
};

const resultRowsOf = async (tx: Database, registrationId: string) =>
  tx
    .select()
    .from(schema.competitionResults)
    .where(eq(schema.competitionResults.registrationId, registrationId));

const roundRowsOf = async (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionRounds)
    .where(eq(schema.competitionRounds.competitionId, competitionId));

const topicRowsOf = async (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionTopics)
    .where(eq(schema.competitionTopics.competitionId, competitionId));

const prizeRowsOf = async (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionPrizes)
    .where(eq(schema.competitionPrizes.competitionId, competitionId));

const feeAcknowledgementRowsOf = async (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.financeFeeDisclosureAcknowledgements)
    .where(eq(schema.financeFeeDisclosureAcknowledgements.competitionId, competitionId));

const listedIdsOf = (data: Array<{ id: string }>, among: string[]): string[] =>
  data.map((item) => item.id).filter((id) => among.includes(id));

// ── Tampilkan lagi through its route ─────────────────────────────────────────────────────────

type RouteAnswer = {
  status: number;
  body: { competitionId?: string; error?: { code: string } };
};

const pressShowAgainRoute = async (
  tx: Database,
  sessionUserId: string,
  headerUserId: string,
  slug: string,
  competitionId: string,
): Promise<RouteAnswer> => {
  routeState.transaction = tx;
  routeState.actorUserId = sessionUserId;
  const response = await showAgainRoute(
    new Request(
      `http://localhost/api/v1/institutions/${slug}/competitions/${competitionId}/show-again`,
      { method: "POST", headers: { [SESSION_USER_HEADER]: headerUserId } },
    ),
    { params: Promise.resolve({ institutionSlug: slug, competitionId }) },
  );
  return { status: response.status, body: await response.json() };
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)(
  "organizer side of a frozen competition (real database)",
  () => {
    it("the organizer cannot edit a frozen competition but still reads it", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedPaidCompetition(tx, "Lomba Bayar");
        const member = await addMember(tx, owner, "institution_staff");
        const staffId = await seedStaff(tx);
        await freezeOnReport(tx, staffId, competitionId);
        const before = await competitionRowOf(tx, competitionId);
        expect(before.paymentWindowDays).toBe(3);
        const acknowledgementsBefore = await feeAcknowledgementRowsOf(tx, competitionId);
        expect(acknowledgementsBefore).toHaveLength(1);

        const ownerEdit = await settle(
          updateCompetitionDraft(
            owner.ownerId,
            competitionId,
            { description: "Deskripsi baru setelah pembekuan." },
            tx,
          ),
        );
        expect((await competitionRowOf(tx, competitionId)).description).toBe(ORIGINAL_DESCRIPTION);
        expectRefused(ownerEdit, CompetitionError, "competition_frozen", 409);

        const memberEdit = await settle(
          updateCompetitionDraft(
            member,
            competitionId,
            { description: "Deskripsi baru setelah pembekuan." },
            tx,
          ),
        );
        expect((await competitionRowOf(tx, competitionId)).description).toBe(ORIGINAL_DESCRIPTION);
        expectRefused(memberEdit, CompetitionError, "competition_frozen", 409);

        const contactsBefore = await listCompetitionContacts(competitionId, tx);
        const contactEdit = await settle(
          replaceCompetitionContactsForEditor(
            owner.ownerId,
            competitionId,
            { contacts: [{ name: "Panitia Baru", phone: "081298765400", roleLabel: "Panitia" }] },
            tx,
          ),
        );
        expect(await listCompetitionContacts(competitionId, tx)).toEqual(contactsBefore);
        expectRefused(contactEdit, CompetitionError, "competition_frozen", 409);

        const eligibilityEdit = await settle(
          setCompetitionEligibilityForEditor(
            owner.ownerId,
            competitionId,
            { eligibilityNote: "Terbuka untuk pelajar SMA." },
            tx,
          ),
        );
        expect((await competitionRowOf(tx, competitionId)).eligibilityNote).toBeNull();
        expectRefused(eligibilityEdit, CompetitionError, "competition_frozen", 409);

        const roundsEdit = await settle(
          setCompetitionRoundsForEditor(
            owner.ownerId,
            competitionId,
            { rounds: [{ title: "Babak penyisihan" }] },
            tx,
          ),
        );
        expect(await roundRowsOf(tx, competitionId)).toHaveLength(0);
        expectRefused(roundsEdit, CompetitionError, "competition_frozen", 409);

        const topicsEdit = await settle(
          setCompetitionTopicsForEditor(owner.ownerId, competitionId, { topics: ["essay"] }, tx),
        );
        expect((await topicRowsOf(tx, competitionId)).map((row) => row.topic)).toEqual([
          "hackathon",
        ]);
        expectRefused(topicsEdit, CompetitionError, "competition_frozen", 409);

        const [firstCabang] = await loadHostedCategories(tx, competitionId);
        const prizesEdit = await settle(
          setCompetitionPrizesForEditor(
            owner.ownerId,
            competitionId,
            {
              categoryId: firstCabang!.id,
              prizes: [
                {
                  rankLabel: "Juara 1",
                  title: "Uang tunai",
                  cashAmount: 1000000,
                  isCertificate: true,
                },
              ],
            },
            tx,
          ),
        );
        expect(await prizeRowsOf(tx, competitionId)).toHaveLength(0);
        expectRefused(prizesEdit, CompetitionError, "competition_frozen", 409);

        const feeEdit = await settle(
          setCompetitionFee(
            owner.ownerId,
            competitionId,
            {
              feeAmount: PAID_FEE_AMOUNT,
              feeCurrency: "IDR",
              paymentWindowDays: 5,
              feeDisclosureAcknowledged: true,
            },
            tx,
            new Date(),
          ),
        );
        expect((await competitionRowOf(tx, competitionId)).paymentWindowDays).toBe(3);
        expect(await feeAcknowledgementRowsOf(tx, competitionId)).toHaveLength(1);
        expectRefused(feeEdit, CompetitionError, "competition_frozen", 409);

        const windowEdit = await settle(setCompetitionPaymentWindow(member, competitionId, 7, tx));
        expect((await competitionRowOf(tx, competitionId)).paymentWindowDays).toBe(3);
        expectRefused(windowEdit, CompetitionError, "competition_frozen", 409);

        await expect(
          getCompetitionContactsForEditor(owner.ownerId, competitionId, tx),
        ).resolves.toBeDefined();
        await expect(
          getCompetitionEligibilityForEditor(owner.ownerId, competitionId, tx),
        ).resolves.toBeDefined();
        await expect(
          getCompetitionRoundsForEditor(owner.ownerId, competitionId, tx),
        ).resolves.toBeDefined();
        await expect(
          getCompetitionTopicsForEditor(owner.ownerId, competitionId, tx),
        ).resolves.toBeDefined();
        await expect(
          getCompetitionPrizesForEditor(owner.ownerId, competitionId, firstCabang!.id, tx),
        ).resolves.toBeDefined();
        for (const exportCsv of [
          exportRegistrantsAsCsv,
          exportSubmissionsAsCsv,
          exportResultsAsCsv,
        ]) {
          const csv = await exportCsv(owner.institutionId, owner.ownerId, competitionId, tx);
          expect(csv.startsWith(CSV_BOM)).toBe(true);
        }
      });
    }, 300_000);

    it("an edit judged before the freeze lands nowhere", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
        const staffId = await seedStaff(tx);
        const reportId = await fileReport(tx, competitionId);
        editRace.beforeEditWrite = async () => {
          await freeze(tx, staffId, competitionId, [reportId]);
        };

        let edit: Settled;
        try {
          edit = await settle(
            updateCompetitionDraft(
              owner.ownerId,
              competitionId,
              { description: "Deskripsi baru setelah pembekuan." },
              tx,
            ),
          );
        } finally {
          editRace.beforeEditWrite = null;
        }

        const row = await competitionRowOf(tx, competitionId);
        expect(row.description).toBe(ORIGINAL_DESCRIPTION);
        expect(row.frozenAt).not.toBeNull();
        expectRefused(edit, CompetitionError, "competition_changed_during_edit", 409);
      });
    }, 300_000);

    it("nobody withdraws a frozen competition", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
        const member = await addMember(tx, owner, "institution_staff");
        const staffId = await seedStaff(tx);
        const registrantId = await signUpCandidate(tx);
        const dates = await storedDatesOf(tx, competitionId);
        await createIndividualRegistration(
          registrantId,
          competitionId,
          tx,
          new Date(dates.closeAt.getTime() - DAY_MS),
        );
        await freezeOnReport(tx, staffId, competitionId);

        for (const actorId of [owner.ownerId, member]) {
          const withdrawal = await settle(unpublishCompetition(actorId, competitionId, tx));

          expect(await storedStatusOf(tx, competitionId)).toBe("published");
          const registration = await registrationRowOf(tx, competitionId, registrantId);
          expect(registration.status).toBe("confirmed");
          expect(registration.cancelledAt).toBeNull();
          expectRefused(withdrawal, CompetitionError, "competition_frozen", 409);
        }
      });
    }, 300_000);

    it("participation decisions, document requests, reviews and results wait for the lift", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai", {
          minimumParticipantEntries: 5,
        });
        const staffId = await seedStaff(tx);
        const dates = await storedDatesOf(tx, competitionId);
        const registrationAt = new Date(dates.closeAt.getTime() - DAY_MS);
        const registrantIds: string[] = [];
        const registrationIds: string[] = [];
        for (let index = 0; index < 4; index += 1) {
          const registrantId = await signUpCandidate(tx);
          const registration = await createIndividualRegistration(
            registrantId,
            competitionId,
            tx,
            registrationAt,
          );
          registrantIds.push(registrantId);
          registrationIds.push(registration.id);
        }
        const [r1, r2, r3, r4] = registrationIds as [string, string, string, string];
        const { actorMembershipId } = await requireAdminInstitutionBySlug(
          owner.ownerId,
          owner.slug,
          tx,
        );

        const documentInput = {
          title: DOCUMENT_INPUT_TITLE,
          instructions: null,
          dueAt: dates.closeAt,
        };
        const requestIds: string[] = [];
        for (const registrationId of [r1, r2, r3]) {
          const { requestId } = await createDocumentRequest(
            owner.institutionId,
            competitionId,
            owner.ownerId,
            registrationId,
            documentInput,
            tx,
            registrationAt,
          );
          requestIds.push(requestId);
        }
        const [q1, q2, q3] = requestIds as [string, string, string];
        await upsertResultDraft(
          owner.institutionId,
          competitionId,
          r1,
          owner.ownerId,
          { resultLabel: "Juara 1" },
          tx,
        );
        await publishResult(
          owner.institutionId,
          competitionId,
          r1,
          owner.ownerId,
          actorMembershipId,
          tx,
        );
        await upsertResultDraft(
          owner.institutionId,
          competitionId,
          r2,
          owner.ownerId,
          { resultLabel: "Juara 2" },
          tx,
        );
        const reviewBefore = (await registrationRowOf(tx, competitionId, registrantIds[0]!))
          .internalReviewStatus;
        await freezeOnReport(
          tx,
          staffId,
          competitionId,
          new Date(dates.closeAt.getTime() + HOUR_MS),
        );
        const decisionAt = new Date(dates.closeAt.getTime() + 2 * HOUR_MS);

        const cancelDecision = await settle(
          cancelCompetitionForInsufficientParticipation(
            owner.ownerId,
            competitionId,
            tx,
            decisionAt,
          ),
        );
        expect((await competitionRowOf(tx, competitionId)).cancelledAt).toBeNull();
        for (const registrantId of registrantIds) {
          expect((await registrationRowOf(tx, competitionId, registrantId)).status).toBe(
            "confirmed",
          );
        }
        expectRefused(cancelDecision, CompetitionError, "competition_frozen", 409);

        const confirmDecision = await settle(
          confirmCompetitionWillProceed(owner.ownerId, competitionId, tx, decisionAt),
        );
        expect((await competitionRowOf(tx, competitionId)).participationConfirmedAt).toBeNull();
        expectRefused(confirmDecision, CompetitionError, "competition_frozen", 409);

        const singleRequest = await settle(
          createDocumentRequest(
            owner.institutionId,
            competitionId,
            owner.ownerId,
            r4,
            documentInput,
            tx,
            registrationAt,
          ),
        );
        expect(await documentRequestsOf(tx, r4)).toHaveLength(0);
        expectRefused(singleRequest, RegistrationDocumentError, "competition_frozen", 409);

        const batchRequest = await settle(
          createDocumentRequestsForRegistrations(
            owner.institutionId,
            competitionId,
            owner.ownerId,
            [r4],
            documentInput,
            tx,
            registrationAt,
          ),
        );
        expect(await documentRequestsOf(tx, r4)).toHaveLength(0);
        expectRefused(batchRequest, RegistrationDocumentError, "competition_frozen", 409);

        const documentReview = await settle(
          reviewDocumentRequest(
            owner.institutionId,
            owner.ownerId,
            q1,
            { verdict: "reject", note: "Dokumen tidak sesuai.", allowReupload: false },
            tx,
          ),
        );
        const q1Row = await documentRequestOf(tx, q1);
        expect(q1Row.status).toBe("requested");
        expect(q1Row.reviewNote).toBeNull();
        expectRefused(documentReview, RegistrationDocumentError, "competition_frozen", 409);

        const deadlineExtension = await settle(
          extendDocumentRequestDeadline(
            owner.institutionId,
            owner.ownerId,
            q2,
            new Date(dates.closeAt.getTime() + 5 * DAY_MS),
            tx,
          ),
        );
        expect((await documentRequestOf(tx, q2)).dueAt).toEqual(dates.closeAt);
        expectRefused(deadlineExtension, RegistrationDocumentError, "competition_frozen", 409);

        const documentCancellation = await settle(
          cancelDocumentRequest(owner.institutionId, owner.ownerId, q3, tx),
        );
        expect((await documentRequestOf(tx, q3)).status).toBe("requested");
        expectRefused(documentCancellation, RegistrationDocumentError, "competition_frozen", 409);

        const registrationReview = await settle(
          updateRegistrationReview(
            owner.institutionId,
            competitionId,
            r1,
            { internalReviewStatus: "shortlisted" },
            owner.ownerId,
            actorMembershipId,
            tx,
          ),
        );
        expect(
          (await registrationRowOf(tx, competitionId, registrantIds[0]!)).internalReviewStatus,
        ).toBe(reviewBefore);
        expectRefused(registrationReview, ReviewError, "competition_frozen", 409);

        const resultDraft = await settle(
          upsertResultDraft(
            owner.institutionId,
            competitionId,
            r3,
            owner.ownerId,
            { resultLabel: "Juara 3" },
            tx,
          ),
        );
        expect(await resultRowsOf(tx, r3)).toHaveLength(0);
        expectRefused(resultDraft, ResultError, "competition_frozen", 409);

        const resultPublication = await settle(
          publishResult(
            owner.institutionId,
            competitionId,
            r2,
            owner.ownerId,
            actorMembershipId,
            tx,
          ),
        );
        expect((await resultRowsOf(tx, r2))[0]?.resultStatus).toBe("draft");
        expectRefused(resultPublication, ResultError, "competition_frozen", 409);

        const resultWithdrawal = await settle(
          unpublishResult(
            owner.institutionId,
            competitionId,
            r1,
            owner.ownerId,
            actorMembershipId,
            tx,
          ),
        );
        expect((await resultRowsOf(tx, r1))[0]?.resultStatus).toBe("published");
        expectRefused(resultWithdrawal, ResultError, "competition_frozen", 409);
      });
    }, 300_000);

    it("everything opens again after the lift", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
        const staffId = await seedStaff(tx);
        const registrantId = await signUpCandidate(tx);
        const dates = await storedDatesOf(tx, competitionId);
        const registration = await createIndividualRegistration(
          registrantId,
          competitionId,
          tx,
          new Date(dates.closeAt.getTime() - DAY_MS),
        );
        await freezeOnReport(tx, staffId, competitionId);
        await lift(tx, staffId, competitionId);
        expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).toBeNull();

        await updateCompetitionDraft(
          owner.ownerId,
          competitionId,
          { description: "Deskripsi baru setelah pemeriksaan." },
          tx,
        );
        await createDocumentRequest(
          owner.institutionId,
          competitionId,
          owner.ownerId,
          registration.id,
          { title: DOCUMENT_INPUT_TITLE, instructions: null, dueAt: dates.closeAt },
          tx,
        );

        expect((await competitionRowOf(tx, competitionId)).description).toBe(
          "Deskripsi baru setelah pemeriksaan.",
        );
        const requests = await documentRequestsOf(tx, registration.id);
        expect(requests).toHaveLength(1);
        expect(requests[0]?.status).toBe("requested");
      });
    }, 300_000);

    it("Tampilkan lagi returns a waiting competition once its close is in the future", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId: w1 } = await buildPublishedCompetition(tx, "Lomba W1");
        const { competitionId: w2 } = await buildPublishedCompetition(tx, "Lomba W2", {}, owner);
        const member = await addMember(tx, owner, "institution_staff");
        const staffId = await seedStaff(tx);
        await makeCompetitionWait(tx, staffId, w1);
        await makeCompetitionWait(tx, staffId, w2);
        await moveCloseLater(tx, owner, w2);
        const dates = await storedDatesOf(tx, w1);
        const firstDateCheck = (await competitionRowOf(tx, w1)).dateCheckRequiredAt;
        const secondDateCheck = (await competitionRowOf(tx, w2)).dateCheckRequiredAt;

        const refusedPress = await settle(
          showCompetitionAgain(
            owner.ownerId,
            w1,
            tx,
            new Date(dates.closeAt.getTime() + DAY_MS + HOUR_MS),
          ),
        );
        expect((await competitionRowOf(tx, w1)).dateCheckRequiredAt).toEqual(firstDateCheck);
        expectRefused(refusedPress, CompetitionError, "competition_dates_still_passed", 422);

        await moveCloseLater(tx, owner, w1);
        vi.mocked(enqueueCompetitionSearchSync).mockClear();
        const [shown] = await Promise.allSettled([
          showCompetitionAgain(
            member,
            w1,
            tx,
            new Date(dates.closeAt.getTime() + DAY_MS + 2 * HOUR_MS),
          ),
        ]);

        expect((await competitionRowOf(tx, w1)).dateCheckRequiredAt).toBeNull();
        expect((await competitionRowOf(tx, w2)).dateCheckRequiredAt).toEqual(secondDateCheck);
        expect(shown).toEqual({ status: "fulfilled", value: { competitionId: w1 } });
        expect(enqueueCompetitionSearchSync).toHaveBeenCalledTimes(1);
        expect(enqueueCompetitionSearchSync).toHaveBeenCalledWith({
          competitionId: w1,
          action: "upsert",
        });
        const listed = await listPublicCompetitions({ institutionSlug: owner.slug }, tx);
        expect(listedIdsOf(listed.data, [w1, w2])).toEqual([w1]);
        const newcomerId = await signUpCandidate(tx);
        const registration = await createIndividualRegistration(
          newcomerId,
          w1,
          tx,
          new Date(dates.closeAt.getTime() + DAY_MS + 3 * HOUR_MS),
        );
        expect(registration.status).toBe("confirmed");
      });
    }, 300_000);

    it("Tampilkan lagi refuses a live competition", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
        const before = await competitionRowOf(tx, competitionId);

        const press = await settle(showCompetitionAgain(owner.ownerId, competitionId, tx));

        const after = await competitionRowOf(tx, competitionId);
        expect(after.updatedAt).toEqual(before.updatedAt);
        expect(after.dateCheckRequiredAt).toBeNull();
        expectRefused(press, CompetitionError, "competition_not_waiting_for_date_check", 409);
      });
    }, 300_000);

    it("Tampilkan lagi refuses a competition frozen while waiting", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
        const staffId = await seedStaff(tx);
        await makeCompetitionWait(tx, staffId, competitionId);
        const { closeAt } = await storedDatesOf(tx, competitionId);
        await moveCloseLater(tx, owner, competitionId);
        await freezeOnReport(
          tx,
          staffId,
          competitionId,
          new Date(closeAt.getTime() + DAY_MS + 2 * HOUR_MS),
        );
        const before = await competitionRowOf(tx, competitionId);

        const press = await settle(
          showCompetitionAgain(
            owner.ownerId,
            competitionId,
            tx,
            new Date(closeAt.getTime() + DAY_MS + 3 * HOUR_MS),
          ),
        );

        const after = await competitionRowOf(tx, competitionId);
        expect(after.dateCheckRequiredAt).toEqual(before.dateCheckRequiredAt);
        expect(after.frozenAt).not.toBeNull();
        expectRefused(press, CompetitionError, "competition_not_waiting_for_date_check", 409);
      });
    }, 300_000);

    it("Tampilkan lagi accepts once the event has started", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
        const staffId = await seedStaff(tx);
        await makeCompetitionWait(tx, staffId, competitionId);
        const { eventStartAt } = await storedDatesOf(tx, competitionId);

        const shown = await showCompetitionAgain(
          owner.ownerId,
          competitionId,
          tx,
          new Date(eventStartAt.getTime() + HOUR_MS),
        );

        expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).toBeNull();
        expect(shown).toEqual({ competitionId });
      });
    }, 300_000);

    it("Tampilkan lagi refuses a waiting competition moved to draft", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
        const staffId = await seedStaff(tx);
        await makeCompetitionWait(tx, staffId, competitionId);
        const { closeAt } = await storedDatesOf(tx, competitionId);
        await moveCloseLater(tx, owner, competitionId);
        const financeStaffId = await seedStaff(tx, "finance_ops");
        await cancelCompetitionAsOps(
          financeStaffId,
          competitionId,
          "Dibatalkan untuk pengujian.",
          tx,
        );
        expect(await storedStatusOf(tx, competitionId)).toBe("draft");
        const before = await competitionRowOf(tx, competitionId);

        const press = await settle(
          showCompetitionAgain(
            owner.ownerId,
            competitionId,
            tx,
            new Date(closeAt.getTime() + DAY_MS + 2 * HOUR_MS),
          ),
        );

        expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).toEqual(
          before.dateCheckRequiredAt,
        );
        expectRefused(press, CompetitionError, "competition_not_waiting_for_date_check", 409);
      });
    }, 300_000);

    it("Tampilkan lagi refuses a waiting competition cancelled for too few participants", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai", {
          minimumParticipantEntries: 5,
        });
        const staffId = await seedStaff(tx);
        await makeCompetitionWait(tx, staffId, competitionId);
        const { closeAt } = await storedDatesOf(tx, competitionId);
        await cancelCompetitionForInsufficientParticipation(
          owner.ownerId,
          competitionId,
          tx,
          new Date(closeAt.getTime() + HOUR_MS),
        );
        const before = await competitionRowOf(tx, competitionId);
        expect(before.cancelledAt).not.toBeNull();

        const press = await settle(
          showCompetitionAgain(
            owner.ownerId,
            competitionId,
            tx,
            new Date(closeAt.getTime() + 2 * HOUR_MS),
          ),
        );

        expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).toEqual(
          before.dateCheckRequiredAt,
        );
        expectRefused(press, CompetitionError, "competition_not_waiting_for_date_check", 409);
      });
    }, 300_000);

    it("Tampilkan lagi checks the caller", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(tx, "Lomba Esai");
        const staffId = await seedStaff(tx);
        await makeCompetitionWait(tx, staffId, competitionId);
        await moveCloseLater(tx, owner, competitionId);
        const workspaceMember = await addMember(tx, owner, "institution_member");
        const otherOwner = await buildUntickedOwner(tx);
        const slug = await slugOf(tx, competitionId);
        expect(slug).not.toBe(owner.slug);
        const before = (await competitionRowOf(tx, competitionId)).dateCheckRequiredAt;
        expect(before).not.toBeNull();

        const memberPress = await pressShowAgainRoute(
          tx,
          workspaceMember,
          workspaceMember,
          owner.slug,
          competitionId,
        );
        expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).toEqual(before);
        expect(memberPress.status).toBe(403);
        expect(memberPress.body.error?.code).toBe("forbidden");

        const outsiderOwnSlugPress = await pressShowAgainRoute(
          tx,
          otherOwner.ownerId,
          otherOwner.ownerId,
          otherOwner.slug,
          competitionId,
        );
        expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).toEqual(before);
        expect(outsiderOwnSlugPress.status).toBe(404);
        expect(outsiderOwnSlugPress.body.error?.code).toBe("competition_not_found");

        const outsiderPress = await pressShowAgainRoute(
          tx,
          otherOwner.ownerId,
          otherOwner.ownerId,
          owner.slug,
          competitionId,
        );
        expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).toEqual(before);
        expect(outsiderPress.status).toBe(403);

        const staleHeaderPress = await pressShowAgainRoute(
          tx,
          owner.ownerId,
          workspaceMember,
          owner.slug,
          competitionId,
        );
        expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).toEqual(before);
        expect(staleHeaderPress.status).toBe(409);
        expect(staleHeaderPress.body.error?.code).toBe("session_user_mismatch");

        const ownerPress = await pressShowAgainRoute(
          tx,
          owner.ownerId,
          owner.ownerId,
          owner.slug,
          competitionId,
        );
        expect((await competitionRowOf(tx, competitionId)).dateCheckRequiredAt).toBeNull();
        expect(ownerPress.status).toBe(200);
        expect(ownerPress.body).toEqual({ competitionId });
      });
    }, 300_000);

    it("the owner and staff read the guideline, the staff note and the decision date of a frozen competition", async () => {
      await inRollback(async (tx) => {
        const frozenAt = new Date();
        const { owner, competitionId } = await buildPublishedCompetition(
          tx,
          "Lomba Esai Nasional 2027",
        );
        const workspaceStaff = await addMember(tx, owner, "institution_staff");
        const staffId = await seedStaff(tx);
        await freezeOnReport(tx, staffId, competitionId, frozenAt);

        const expectedNotice = {
          decisionDueAt: new Date(frozenAt.getTime() + 7 * DAY_MS),
          guidelineItem: GUIDELINE_ITEM,
          staffNote: FREEZE_NOTE,
        };

        expect(await getOrganizerFreezeNotice(owner.ownerId, competitionId, tx)).toEqual(
          expectedNotice,
        );
        expect(await getOrganizerFreezeNotice(workspaceStaff, competitionId, tx)).toEqual(
          expectedNotice,
        );
      });
    }, 300_000);

    it("the owner and staff read neither a note nor a date of a freeze that came with a suspension", async () => {
      await inRollback(async (tx) => {
        const suspensionReason = "Akun penyelenggara sedang kami periksa.";
        const { owner, competitionId } = await buildPublishedCompetition(
          tx,
          "Lomba Esai Nasional 2027",
        );
        const workspaceStaff = await addMember(tx, owner, "institution_staff");
        const staffId = await seedStaff(tx);
        await suspendInstitution(staffId, owner.institutionId, suspensionReason, tx);

        const expectedNotice = { decisionDueAt: null, guidelineItem: null, staffNote: null };

        expect(await getOrganizerFreezeNotice(owner.ownerId, competitionId, tx)).toEqual(
          expectedNotice,
        );
        expect(await getOrganizerFreezeNotice(workspaceStaff, competitionId, tx)).toEqual(
          expectedNotice,
        );

        const queue = await listReportQueue(staffId, tx);
        const entry = queue.frozen.find((frozen) => frozen.competitionId === competitionId);
        expect(entry).toMatchObject({
          frozenWithSuspension: true,
          frozenWithFraudOf: null,
          frozenReason: suspensionReason,
        });
      });
    }, 300_000);

    it("a competition that is not frozen has no freeze notice", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(
          tx,
          "Lomba Esai Nasional 2027",
        );
        const staffId = await seedStaff(tx);

        expect(await getOrganizerFreezeNotice(owner.ownerId, competitionId, tx)).toBeNull();

        await freezeOnReport(tx, staffId, competitionId);
        await lift(tx, staffId, competitionId);

        expect(await getOrganizerFreezeNotice(owner.ownerId, competitionId, tx)).toBeNull();
      });
    }, 300_000);

    it("only the workspace's owner and staff read the freeze notice", async () => {
      await inRollback(async (tx) => {
        const { owner, competitionId } = await buildPublishedCompetition(
          tx,
          "Lomba Esai Nasional 2027",
        );
        const workspaceMember = await addMember(tx, owner, "institution_member");
        const otherOwner = await buildUntickedOwner(tx);
        const staffId = await seedStaff(tx);
        await freezeOnReport(tx, staffId, competitionId);

        for (const readerId of [workspaceMember, otherOwner.ownerId, staffId]) {
          const outcome = await settle(getOrganizerFreezeNotice(readerId, competitionId, tx));

          if (outcome.fulfilled) throw new Error("Expected a refusal, but the read resolved");
          expect(outcome.error).toBeInstanceOf(AccessError);
          expect(outcome.error).toMatchObject({ code: "forbidden" });
        }
      });
    }, 300_000);
  },
);
