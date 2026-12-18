// @vitest-environment node

// The hosted-only paths against a repost, on real rows. A repost has no production path yet, so it
// is planted directly, in the house workspace for the staff and candidate paths and in an ordinary
// workspace with an active owner and staff member for the host paths. Accounts, workspaces, drafts,
// publishing, reports and the hosted comparisons go through their real services. Every test runs in
// a transaction that is rolled back, so no row outlives a test.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const mocks = vi.hoisted(() => ({
  sentCodes: [] as Array<{ email: string; code: string }>,
  windowCounts: new Map<string, number>(),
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

import {
  registerUserWithCredentials,
  verifyEmailCodeAndSetPassword,
} from "@/server/auth/credentials-auth";
import { markRoleAsVerified } from "@/server/auth/role-verification";
import { createInstitutionWorkspaceForUser } from "@/server/institution-workspace/institution-service";
import {
  createCompetitionDraft,
  softDeleteCompetitionDraft,
  unpublishCompetition,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import {
  setCompetitionFee,
  setCompetitionPaymentWindow,
} from "@/server/competitions/competition-fee-service";
import {
  listCompetitionContacts,
  replaceCompetitionContactsForEditor,
} from "@/server/competitions/competition-contacts-service";
import {
  cancelCompetitionForInsufficientParticipation,
  confirmCompetitionWillProceed,
} from "@/server/competitions/competition-participation-service";
import { setCompetitionPrizesForEditor } from "@/server/competitions/competition-prizes-service";
import { setCompetitionRequiredDocumentsForEditor } from "@/server/competitions/competition-required-documents-service";
import { setCompetitionRoundsForEditor } from "@/server/competitions/competition-rounds-service";
import { setCompetitionTopicsForEditor } from "@/server/competitions/competition-topics-service";
import { upsertMyReview } from "@/server/competitions/competition-reviews-service";
import { CompetitionReviewError } from "@/server/competitions/competition-reviews-core";
import { CompetitionError } from "@/server/competitions/competition-core";
import { CompetitionFreezeError } from "@/server/competitions/competition-freeze-core";
import {
  cancelCompetitionForFraud,
  freezeCompetition,
  liftCompetitionFreeze,
  showCompetitionAgain,
} from "@/server/competitions/competition-freeze-service";
import { createCompetitionReport } from "@/server/competitions/competition-report-service";
import {
  getPublicCompetitionDetail,
  listPublicCompetitions,
} from "@/server/competitions/competition-public-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import { RegistrationError } from "@/server/registrations/registration-core";
import { createTeam } from "@/server/teams/team-service";
import { TeamError } from "@/server/teams/team-core";
import { createDocumentRequestsForRegistrations } from "@/server/registration-documents/registration-document-service";
import { RegistrationDocumentError } from "@/server/registration-documents/registration-document-core";
import { cancelCompetitionAsOps, OpsPaymentError } from "@/server/finance/ops-payment-service";
import {
  FeaturedPlacementError,
  setFeaturedPlacement,
} from "@/server/featured/featured-placement-service";
import { publishOrOpenHostCheck } from "@/server/host-trust/host-check-service";
import { wouldTrustHostAutomatically } from "@/server/host-trust/host-trust-service";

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
const FRAUD_NOTE = "Penipuan terbukti: rekening penampung bukan milik penyelenggara.";
const LIFT_NOTE = "Tidak terbukti.";
const REPORT_INPUT = { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" };
const NOT_HOSTED = "competition_not_hosted";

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
  vi.clearAllMocks();
  mocks.sentCodes.length = 0;
  mocks.windowCounts.clear();
});

// ── Accounts, workspaces and staff ───────────────────────────────────────────────────────────

const freshPart = (): string => randomUUID().slice(0, 8);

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

const signUpCandidate = (tx: Database): Promise<string> =>
  signUpParticipant(tx, `peserta.${freshPart()}@peserta.local`);

const signUpHost = async (tx: Database, label: string): Promise<string> => {
  const userId = await signUpParticipant(tx, `${label}.${freshPart()}@pemilik.local`);
  await markRoleAsVerified(userId, "recruiter", null, tx);
  return userId;
};

// Planted directly: the host step trusts a confirmed sign-in email on an organization domain at
// once, so only an older account holds the host role on such a domain without trust.
const signUpLegacyHost = async (tx: Database): Promise<string> => {
  const userId = await signUpParticipant(tx, `budi.${freshPart()}@acme.example`);
  await tx
    .update(schema.users)
    .set({ recruiterVerifiedAt: new Date(), recruiterVerificationTier: "minimal" })
    .where(eq(schema.users.id, userId));
  return userId;
};

// Planted directly: no sign-up path creates a platform_ops account.
const seedStaff = async (
  tx: Database,
  role: "platform_ops" | "finance_ops" = "platform_ops",
): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `ops_repost_${suffix}@example.test`,
      username: `ops_repost_${suffix}`,
      role,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No staff row");
  return row.id;
};

// Planted directly: the poster of a repost is an account row, and no repost service exists yet.
const plantPoster = async (tx: Database): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `poster_${suffix}@example.test`,
      username: `poster_${suffix}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No poster row");
  return row.id;
};

type Host = { ownerId: string; institutionId: string; slug: string };

// An owner the publish press trusts automatically, and the workspace they own.
const buildHost = async (tx: Database): Promise<Host> => {
  const ownerId = await signUpLegacyHost(tx);
  const workspace = await createInstitutionWorkspaceForUser(
    ownerId,
    { displayName: `Ruang Kerja ${ownerId.slice(0, 8)}`, institutionType: "personal" },
    tx,
  );
  return { ownerId, institutionId: workspace.institutionId, slug: workspace.slug };
};

// Planted directly: a membership row, as the host-check tests plant it.
const addStaffMember = async (tx: Database, host: Host): Promise<string> => {
  const userId = await signUpHost(tx, "rekan");
  await tx.insert(schema.institutionMemberships).values({
    institutionId: host.institutionId,
    userId,
    membershipRole: "institution_staff",
    status: "active",
  });
  return userId;
};

const houseWorkspaceIdOf = async (tx: Database): Promise<string> => {
  const [row] = await tx
    .select({ id: schema.institutions.id })
    .from(schema.institutions)
    .where(eq(schema.institutions.isHouseWorkspace, true));
  if (!row) throw new Error("No house workspace row");
  return row.id;
};

// ── Competitions ─────────────────────────────────────────────────────────────────────────────

type RepostPlant = {
  institutionId: string;
  status: "draft" | "published";
  mode?: "individual" | "team";
  posterId?: string;
  createdAt?: Date;
};

// Planted directly: a repost with every field a published one needs, and none a draft needs.
const plantRepost = async (tx: Database, plant: RepostPlant): Promise<string> => {
  const suffix = freshPart();
  const posterId = plant.posterId ?? (await plantPoster(tx));
  const mode = plant.mode ?? "individual";
  const closeAt = new Date(Date.now() + 14 * DAY_MS);
  const draftFields = {
    institutionId: plant.institutionId,
    createdByUserId: posterId,
    slug: `repost-${suffix}`,
    title: `Repost ${suffix}`,
    description: "Deskripsi repost.",
    channel: "staff_repost" as const,
    ...(plant.createdAt ? { createdAt: plant.createdAt } : {}),
  };
  const publishedFields =
    plant.status === "published"
      ? {
          status: "published" as const,
          publishedAt: new Date(),
          location: "online" as const,
          organizerDisplayName: "Penyelenggara Contoh",
          sourcePlatform: "instagram" as const,
          sourceAccount: "@penyelenggara",
          sourceTakenOn: "2026-12-01",
          originalPostUrl: `https://example.test/post/${suffix}`,
          originalPostUrlKey: `example.test/post/${suffix}`,
          registrationUrl: `https://example.test/daftar/${suffix}`,
          registrationUrlKey: `example.test/daftar/${suffix}`,
          registrationEndAt: closeAt,
          registrationEndHasTime: true,
        }
      : { status: "draft" as const };
  const [row] = await tx
    .insert(schema.competitions)
    .values({ ...draftFields, ...publishedFields })
    .returning({ id: schema.competitions.id });
  if (!row) throw new Error("No repost row");
  await plantCategory(tx, row.id, { mode, closeAt, complete: plant.status === "published" });
  return row.id;
};

// Planted directly: the cabang of a repost, because no hosted path writes one. The mode and the team
// sizes of a repost live here, and a complete one carries what a published repost needs.
const plantCategory = async (
  tx: Database,
  competitionId: string,
  plant: { mode: "individual" | "team"; closeAt: Date; complete: boolean },
): Promise<void> => {
  const [category] = await tx
    .insert(schema.competitionCategories)
    .values({
      competitionId,
      position: 0,
      title: "Cabang utama",
      mode: plant.mode,
      ...(plant.mode === "team" ? { minTeamSize: 2, maxTeamSize: 4 } : {}),
      ...(plant.complete
        ? {
            registrationEndAt: plant.closeAt,
            registrationEndHasTime: true,
            audience: ["umum" as const],
            feeState: "free" as const,
          }
        : {}),
    })
    .returning({ id: schema.competitionCategories.id });
  if (!category) throw new Error("No cabang row");
  if (!plant.complete) return;
  await tx
    .insert(schema.competitionCategoryTopics)
    .values({ categoryId: category.id, topic: "design", position: 0 });
};

const plantHouseRepost = async (
  tx: Database,
  plant: Omit<RepostPlant, "institutionId">,
): Promise<string> => plantRepost(tx, { ...plant, institutionId: await houseWorkspaceIdOf(tx) });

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
  host: Host,
  title: string,
  mode: "individual" | "team" = "individual",
): Promise<string> => {
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.slug,
      title,
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["hackathon"],
      mode,
      ...(mode === "team" ? { minTeamSize: 2, maxTeamSize: 4 } : {}),
      ...validTimeline(),
    },
    tx,
  );
  await updateCompetitionDraft(host.ownerId, draft.id, { location: "online" }, tx);
  await setCompetitionEligibilityForEditor(host.ownerId, draft.id, { audience: ["umum"] }, tx);
  await completeFirstCabang(tx, host.ownerId, draft.id);
  await replaceCompetitionContactsForEditor(
    host.ownerId,
    draft.id,
    { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
    tx,
  );
  return draft.id;
};

// A hosted competition published through the real publish press.
const buildPublishedHostedCompetition = async (
  tx: Database,
  host: Host,
  title: string,
): Promise<string> => {
  const competitionId = await createPublishableDraft(tx, host, title);
  const pressed = await publishOrOpenHostCheck(host.ownerId, competitionId, tx);
  expect(pressed.outcome).toBe("published");
  return competitionId;
};

const competitionRowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

const registrationCountOf = async (tx: Database, competitionId: string): Promise<number> => {
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.competitionRegistrations)
    .where(eq(schema.competitionRegistrations.competitionId, competitionId));
  return row?.count ?? 0;
};

const reportOn = async (tx: Database, competitionId: string): Promise<string> => {
  const reporterId = await signUpCandidate(tx);
  const report = await createCompetitionReport(reporterId, competitionId, REPORT_INPUT, tx);
  return report.id;
};

const refusalOf = async (promise: Promise<unknown>): Promise<unknown> => {
  const outcome = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  if (outcome === null) throw new Error("Expected a refusal, but the call resolved");
  return outcome;
};

const expectNotHosted = (error: unknown, errorClass: new (...args: never[]) => Error): void => {
  expect(error).toBeInstanceOf(errorClass);
  expect(error).toMatchObject({ code: NOT_HOSTED });
  const status = (error as { status?: number; httpStatus?: number }).status;
  const httpStatus = (error as { status?: number; httpStatus?: number }).httpStatus;
  expect(status ?? httpStatus).toBe(409);
};

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("the hosted flow refuses a repost (real database)", () => {
  it("a fraud cancel of a hosted competition freezes only the hosted siblings and leaves a repost of the workspace alone", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const cancelledId = await buildPublishedHostedCompetition(tx, host, "Lomba Dibatalkan");
      const siblingId = await buildPublishedHostedCompetition(tx, host, "Lomba Saudara");
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "published",
      });
      const repostBefore = await competitionRowOf(tx, repostId);
      expect(repostBefore.eventEndAt).toBeNull();
      const staffId = await seedStaff(tx);
      const reportId = await reportOn(tx, cancelledId);
      await freezeCompetition(
        staffId,
        cancelledId,
        { reportIds: [reportId], guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
        tx,
      );

      const result = await cancelCompetitionForFraud(
        staffId,
        cancelledId,
        { reportIds: [], guidelineItem: GUIDELINE_ITEM, note: FRAUD_NOTE },
        tx,
      );

      expect(result.frozenCompetitionIds).toEqual([siblingId]);
      expect((await competitionRowOf(tx, cancelledId)).cancelledAt).not.toBeNull();
      expect((await competitionRowOf(tx, siblingId)).frozenAt).not.toBeNull();
      expect(await competitionRowOf(tx, repostId)).toEqual(repostBefore);
      const [workspace] = await tx
        .select({ suspendedAt: schema.institutions.suspendedAt })
        .from(schema.institutions)
        .where(eq(schema.institutions.id, host.institutionId));
      expect(workspace?.suspendedAt).not.toBeNull();
      const listed = await listPublicCompetitions({ institutionSlug: host.slug }, tx);
      expect(listed.data.map((item) => item.id)).not.toContain(repostId);
      const detail = await getPublicCompetitionDetail(host.slug, repostBefore.slug, tx);
      expect(detail).toBeNull();
    });
  });

  it("entry 1 refuses a repost: registration create", async () => {
    await inRollback(async (tx) => {
      const candidateId = await signUpCandidate(tx);
      const repostId = await plantHouseRepost(tx, { status: "published", mode: "individual" });

      const error = await refusalOf(createIndividualRegistration(candidateId, repostId, tx));

      expect(error).toBeInstanceOf(RegistrationError);
      expect(error).toMatchObject({ code: NOT_HOSTED });
      expect(await registrationCountOf(tx, repostId)).toBe(0);
    });
  });

  it("entry 1 still serves a hosted competition", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const competitionId = await buildPublishedHostedCompetition(tx, host, "Lomba Terbuka");
      const candidateId = await signUpCandidate(tx);

      const registration = await createIndividualRegistration(candidateId, competitionId, tx);

      expect(registration).toMatchObject({
        competitionId,
        studentId: candidateId,
        registrationType: "individual",
        status: "confirmed",
      });
    });
  });

  it("entry 6 refuses a repost: team create", async () => {
    await inRollback(async (tx) => {
      const candidateId = await signUpCandidate(tx);
      const repostId = await plantHouseRepost(tx, { status: "published", mode: "team" });

      const error = await refusalOf(createTeam(candidateId, repostId, { name: "Tim Uji" }, tx));

      expect(error).toBeInstanceOf(TeamError);
      expect(error).toMatchObject({ code: NOT_HOSTED });
      const teamRows = await tx
        .select({ id: schema.teams.id })
        .from(schema.teams)
        .where(eq(schema.teams.competitionId, repostId));
      expect(teamRows).toEqual([]);
    });
  });

  it("entry 22 refuses a repost: doc request create (batch)", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });

      const registrationId = randomUUID();

      const error = await refusalOf(
        createDocumentRequestsForRegistrations(
          host.institutionId,
          repostId,
          host.ownerId,
          [registrationId],
          {
            title: "Surat izin",
            instructions: null,
            dueAt: new Date(Date.now() + 7 * DAY_MS),
          },
          tx,
        ),
      );

      expectNotHosted(error, RegistrationDocumentError);
      const requestRows = await tx
        .select({ id: schema.competitionDocumentRequests.id })
        .from(schema.competitionDocumentRequests)
        .where(eq(schema.competitionDocumentRequests.registrationId, registrationId));
      expect(requestRows).toEqual([]);
    });
  });

  it("entry 32 refuses a repost: required documents set with an empty list", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });

      const error = await refusalOf(
        setCompetitionRequiredDocumentsForEditor(host.ownerId, repostId, { documents: [] }, tx),
      );

      expectNotHosted(error, CompetitionError);
      const documentRows = await tx
        .select({ id: schema.competitionRequiredDocuments.id })
        .from(schema.competitionRequiredDocuments)
        .where(eq(schema.competitionRequiredDocuments.competitionId, repostId));
      expect(documentRows).toEqual([]);
    });
  });

  it("entry 32 refuses a repost: required documents set with documents", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });

      const error = await refusalOf(
        setCompetitionRequiredDocumentsForEditor(
          host.ownerId,
          repostId,
          { documents: [{ title: "Surat izin", note: null, scope: "each_member" }] },
          tx,
        ),
      );

      expectNotHosted(error, CompetitionError);
      const documentRows = await tx
        .select({ id: schema.competitionRequiredDocuments.id })
        .from(schema.competitionRequiredDocuments)
        .where(eq(schema.competitionRequiredDocuments.competitionId, repostId));
      expect(documentRows).toEqual([]);
    });
  });

  it("entry 43 refuses a repost: rating create/edit (candidate)", async () => {
    await inRollback(async (tx) => {
      const candidateId = await signUpCandidate(tx);
      const repostId = await plantHouseRepost(tx, { status: "published" });

      const error = await refusalOf(
        upsertMyReview(candidateId, repostId, { stars: 5, body: null }, tx),
      );

      expectNotHosted(error, CompetitionReviewError);
      const reviewRows = await tx
        .select({ id: schema.competitionReviews.id })
        .from(schema.competitionReviews)
        .where(eq(schema.competitionReviews.competitionId, repostId));
      expect(reviewRows).toEqual([]);
    });
  });

  it("entry 53 refuses a repost: fee set", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });
      const before = await competitionRowOf(tx, repostId);

      const error = await refusalOf(
        setCompetitionFee(
          host.ownerId,
          repostId,
          { feeAmount: 0, feeCurrency: null, paymentWindowDays: 14 },
          tx,
        ),
      );

      expectNotHosted(error, CompetitionError);
      const after = await competitionRowOf(tx, repostId);
      expect(after.paymentWindowDays).toBe(before.paymentWindowDays);
      expect(after.updatedAt).toEqual(before.updatedAt);
    });
  });

  it("entry 53 still serves a hosted competition", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const competitionId = await createPublishableDraft(tx, host, "Lomba Gratis");
      const before = await competitionRowOf(tx, competitionId);
      expect(before.paymentWindowDays).not.toBe(14);

      await setCompetitionFee(
        host.ownerId,
        competitionId,
        { feeAmount: 0, feeCurrency: null, paymentWindowDays: 14 },
        tx,
      );

      const after = await competitionRowOf(tx, competitionId);
      expect(after.paymentWindowDays).toBe(14);
      expect(after.feeAmount).toBeNull();
    });
  });

  it("entry 54 refuses a repost: payment window set", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const staffId = await addStaffMember(tx, host);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });

      const error = await refusalOf(setCompetitionPaymentWindow(staffId, repostId, 14, tx));

      expectNotHosted(error, CompetitionError);
    });
  });

  it("entry 58 refuses a repost: payment cancel competition (staff)", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx, "finance_ops");
      const repostId = await plantHouseRepost(tx, { status: "published" });

      const error = await refusalOf(cancelCompetitionAsOps(staffId, repostId, "Alasan uji", tx));

      expectNotHosted(error, OpsPaymentError);
      expect((await competitionRowOf(tx, repostId)).status).toBe("published");
    });
  });

  it("entry 60 refuses a repost: host check open / publish press", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });
      expect(await wouldTrustHostAutomatically(tx, host.ownerId)).toBe(true);

      const error = await refusalOf(publishOrOpenHostCheck(host.ownerId, repostId, tx));

      expectNotHosted(error, CompetitionError);
      const [owner] = await tx
        .select({ tier: schema.users.recruiterVerificationTier })
        .from(schema.users)
        .where(eq(schema.users.id, host.ownerId));
      expect(owner?.tier).toBe("minimal");
      const organizationEmails = await tx
        .select({ email: schema.hostOrganizationEmails.email })
        .from(schema.hostOrganizationEmails)
        .where(eq(schema.hostOrganizationEmails.userId, host.ownerId));
      expect(organizationEmails).toEqual([]);
    });
  });

  it("entry 63 refuses a repost: unpublish", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "published",
      });

      const error = await refusalOf(unpublishCompetition(host.ownerId, repostId, tx));

      expectNotHosted(error, CompetitionError);
      expect((await competitionRowOf(tx, repostId)).status).toBe("published");
    });
  });

  it("entry 63 still serves a hosted competition", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const competitionId = await buildPublishedHostedCompetition(tx, host, "Lomba Ditarik");

      const result = await unpublishCompetition(host.ownerId, competitionId, tx);

      expect(result.cancelledCount).toBe(0);
      expect((await competitionRowOf(tx, competitionId)).status).toBe("draft");
    });
  });

  it("entry 64 refuses a repost: edit draft/published (PATCH)", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });
      const before = await competitionRowOf(tx, repostId);

      const error = await refusalOf(
        updateCompetitionDraft(host.ownerId, repostId, { title: "Judul Baru" }, tx),
      );

      expectNotHosted(error, CompetitionError);
      expect((await competitionRowOf(tx, repostId)).title).toBe(before.title);
    });
  });

  it("entry 65 refuses a repost: delete draft (DELETE)", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });

      const error = await refusalOf(softDeleteCompetitionDraft(host.ownerId, repostId, tx));

      expectNotHosted(error, CompetitionError);
      expect((await competitionRowOf(tx, repostId)).deletedAt).toBeNull();
    });
  });

  it("entry 68 refuses a repost: topics set", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });

      const error = await refusalOf(
        setCompetitionTopicsForEditor(host.ownerId, repostId, { topics: ["hackathon"] }, tx),
      );

      expectNotHosted(error, CompetitionError);
      const topicRows = await tx
        .select({ topic: schema.competitionTopics.topic })
        .from(schema.competitionTopics)
        .where(eq(schema.competitionTopics.competitionId, repostId));
      expect(topicRows).toEqual([]);
    });
  });

  it("entry 69 refuses a repost: prizes set", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });

      const error = await refusalOf(
        setCompetitionPrizesForEditor(
          host.ownerId,
          repostId,
          { prizes: [{ title: "Juara 1", cashAmount: 1000000 }] },
          tx,
        ),
      );

      expectNotHosted(error, CompetitionError);
      const prizeRows = await tx
        .select({ id: schema.competitionPrizes.id })
        .from(schema.competitionPrizes)
        .where(eq(schema.competitionPrizes.competitionId, repostId));
      expect(prizeRows).toEqual([]);
    });
  });

  it("entry 70 refuses a repost: rounds set", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });

      const error = await refusalOf(
        setCompetitionRoundsForEditor(
          host.ownerId,
          repostId,
          { rounds: [{ title: "Penyisihan" }] },
          tx,
        ),
      );

      expectNotHosted(error, CompetitionError);
      const roundRows = await tx
        .select({ id: schema.competitionRounds.id })
        .from(schema.competitionRounds)
        .where(eq(schema.competitionRounds.competitionId, repostId));
      expect(roundRows).toEqual([]);
    });
  });

  it("entry 71 refuses a repost: eligibility note set", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });

      const error = await refusalOf(
        setCompetitionEligibilityForEditor(
          host.ownerId,
          repostId,
          { eligibilityNote: "Catatan uji", audience: ["umum"] },
          tx,
        ),
      );

      expectNotHosted(error, CompetitionError);
      expect((await competitionRowOf(tx, repostId)).eligibilityNote).toBeNull();
    });
  });

  it("entry 72 refuses a repost: organizer contact set", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });

      const error = await refusalOf(
        replaceCompetitionContactsForEditor(
          host.ownerId,
          repostId,
          { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
          tx,
        ),
      );

      expectNotHosted(error, CompetitionError);
      expect(await listCompetitionContacts(repostId, tx)).toEqual([]);
    });
  });

  it("entry 73 refuses a repost: participation decision: cancel (min entries)", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });

      const error = await refusalOf(
        cancelCompetitionForInsufficientParticipation(host.ownerId, repostId, tx),
      );

      expectNotHosted(error, CompetitionError);
      expect((await competitionRowOf(tx, repostId)).cancelledAt).toBeNull();
    });
  });

  it("entry 74 refuses a repost: participation decision: proceed", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });

      const error = await refusalOf(confirmCompetitionWillProceed(host.ownerId, repostId, tx));

      expectNotHosted(error, CompetitionError);
      expect((await competitionRowOf(tx, repostId)).participationConfirmedAt).toBeNull();
    });
  });

  it("entry 75 refuses a repost: show again (after date check)", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        status: "draft",
      });
      const before = await competitionRowOf(tx, repostId);

      const error = await refusalOf(showCompetitionAgain(host.ownerId, repostId, tx));

      expectNotHosted(error, CompetitionFreezeError);
      expect((await competitionRowOf(tx, repostId)).updatedAt).toEqual(before.updatedAt);
    });
  });

  it("entry 76 refuses a repost: freeze (staff)", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const repostId = await plantHouseRepost(tx, { status: "published" });
      const reportId = await reportOn(tx, repostId);

      const error = await refusalOf(
        freezeCompetition(
          staffId,
          repostId,
          { reportIds: [reportId], guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
          tx,
        ),
      );

      expectNotHosted(error, CompetitionFreezeError);
      expect((await competitionRowOf(tx, repostId)).frozenAt).toBeNull();
    });
  });

  it("entry 76 still serves a hosted competition", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const competitionId = await buildPublishedHostedCompetition(tx, host, "Lomba Dibekukan");
      const staffId = await seedStaff(tx);
      const reportId = await reportOn(tx, competitionId);

      const result = await freezeCompetition(
        staffId,
        competitionId,
        { reportIds: [reportId], guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
        tx,
      );

      expect(result.actionedReportIds).toEqual([reportId]);
      expect((await competitionRowOf(tx, competitionId)).frozenAt).not.toBeNull();
    });
  });

  it("entry 77 refuses a repost: unfreeze (staff)", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const repostId = await plantHouseRepost(tx, { status: "published" });

      const error = await refusalOf(
        liftCompetitionFreeze(staffId, repostId, { note: LIFT_NOTE }, tx),
      );

      expectNotHosted(error, CompetitionFreezeError);
    });
  });

  it("entry 78 refuses a repost: fraud cancel (staff)", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const houseId = await houseWorkspaceIdOf(tx);
      const repostId = await plantHouseRepost(tx, { status: "published" });
      const before = await competitionRowOf(tx, repostId);

      const error = await refusalOf(
        cancelCompetitionForFraud(
          staffId,
          repostId,
          { reportIds: [], guidelineItem: GUIDELINE_ITEM, note: FRAUD_NOTE },
          tx,
        ),
      );

      expectNotHosted(error, CompetitionFreezeError);
      expect(await competitionRowOf(tx, repostId)).toEqual(before);
      const [house] = await tx
        .select({ suspendedAt: schema.institutions.suspendedAt })
        .from(schema.institutions)
        .where(eq(schema.institutions.id, houseId));
      expect(house?.suspendedAt).toBeNull();
    });
  });

  it("entry 85 refuses a repost: featured placement with isFeatured true", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const repostId = await plantHouseRepost(tx, { status: "published" });

      const error = await refusalOf(
        setFeaturedPlacement(staffId, repostId, { isFeatured: true, featuredOrder: 1 }, tx),
      );

      expectNotHosted(error, FeaturedPlacementError);
      expect((await competitionRowOf(tx, repostId)).isFeatured).toBe(false);
    });
  });

  it("entry 85 refuses a repost: featured placement with isFeatured false", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const repostId = await plantHouseRepost(tx, { status: "published" });
      const before = await competitionRowOf(tx, repostId);

      const error = await refusalOf(
        setFeaturedPlacement(staffId, repostId, { isFeatured: false, featuredOrder: null }, tx),
      );

      expectNotHosted(error, FeaturedPlacementError);
      expect((await competitionRowOf(tx, repostId)).updatedAt).toEqual(before.updatedAt);
    });
  });
});
