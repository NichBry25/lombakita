// @vitest-environment node

// What a repost shows to its readers, and what staff may do to the house workspace, on real rows.
// Accounts, workspaces and hosted drafts go through their real services, and the staff routes are
// the real handlers with the session and the connection staged per request. A row is planted
// directly only where no production path reaches it, and each such place says so. Every test runs
// in a transaction that is rolled back, so no row outlives a test.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, desc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const mocks = vi.hoisted(() => ({
  sentCodes: [] as Array<{ email: string; code: string }>,
  windowCounts: new Map<string, number>(),
}));

// The routes read the pooled connection and the session cookie, and this process has neither. Both
// are staged per request and reset before each test.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
}));

const approvedEmailSpy = vi.hoisted(() => vi.fn(async () => {}));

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

vi.mock("@/server/notifications/notification-email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/notifications/notification-email")>();
  return { ...actual, sendRecruiterVerificationApprovedEmail: approvedEmailSpy };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSessionRole: async () => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "platform_ops" },
    } as unknown as AuthenticatedSession;
  },
}));

import {
  registerUserWithCredentials,
  verifyEmailCodeAndSetPassword,
} from "@/server/auth/credentials-auth";
import { createInstitutionWorkspaceForUser } from "@/server/institution-workspace/institution-service";
import {
  createCompetitionDraft,
  getCompetitionForReader,
  listCompetitionsForMember,
  transitionCompetitionStatus,
  unpublishCompetition,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { publishOrOpenHostCheck } from "@/server/host-trust/host-check-service";
import { suspendInstitution } from "@/server/moderation/moderation-service";
import {
  listInstitutionsForPlatformOps,
  verifyInstitution,
} from "@/server/institution-verification/verification-service";
import { VerificationError } from "@/server/institution-verification/verification-core";
import {
  processRecruiterVerificationApprovedJob,
  type RecruiterVerificationApprovedJob,
} from "@/server/async/jobs/recruiter-verification-approved";
import { PATCH as identityRoute } from "@/app/api/platform-ops/institutions/[institutionId]/identity/route";
import { POST as nameCheckRoute } from "@/app/api/platform-ops/institutions/[institutionId]/name-check/route";
import { PATCH as verifyRoute } from "@/app/api/admin/institutions/[id]/verify/route";

const PASSWORD = "fresh-pass-3";

const CANDIDATE_DETAILS = {
  name: "Rina Pratama",
  signupRole: "candidate",
  fullName: "Rina Pratama",
  phoneNumber: "0812345678",
  occupation: "college_student",
  dateOfBirth: "2000-01-15",
};

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUSE_LOCKED = "house_workspace_locked";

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
  routeState.transaction = null;
  routeState.actorUserId = null;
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

// Planted directly: the host step trusts a confirmed sign-in email on an organization domain at
// once, so only an older account holds the host role on such a domain without trust.
const signUpLegacyHost = async (tx: Database): Promise<string> => {
  const address = `budi.${freshPart()}@acme.example`;
  await registerUserWithCredentials(
    { ...CANDIDATE_DETAILS, email: address, password: PASSWORD },
    tx,
  );
  await verifyEmailCodeAndSetPassword(
    { ...CANDIDATE_DETAILS, email: address, code: latestCode(), password: PASSWORD },
    tx,
  );
  const userId = await userIdOfAddress(tx, address);
  await tx
    .update(schema.users)
    .set({ recruiterVerifiedAt: new Date(), recruiterVerificationTier: "minimal" })
    .where(eq(schema.users.id, userId));
  return userId;
};

// Planted directly: no sign-up path creates a platform_ops account.
const seedStaff = async (tx: Database): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `ops_house_${suffix}@example.test`,
      username: `ops_house_${suffix}`,
      role: "platform_ops",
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

const buildHost = async (tx: Database): Promise<Host> => {
  const ownerId = await signUpLegacyHost(tx);
  const workspace = await createInstitutionWorkspaceForUser(
    ownerId,
    { displayName: `Ruang Kerja ${ownerId.slice(0, 8)}`, institutionType: "personal" },
    tx,
  );
  return { ownerId, institutionId: workspace.institutionId, slug: workspace.slug };
};

const houseWorkspaceIdOf = async (tx: Database): Promise<string> => {
  const [row] = await tx
    .select({ id: schema.institutions.id })
    .from(schema.institutions)
    .where(eq(schema.institutions.isHouseWorkspace, true));
  if (!row) throw new Error("No house workspace row");
  return row.id;
};

const houseWorkspaceRowOf = async (tx: Database, institutionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.institutions)
    .where(eq(schema.institutions.id, institutionId));
  if (!row) throw new Error("No institution row");
  return row;
};

// ── Competitions ─────────────────────────────────────────────────────────────────────────────

type RepostPlant = {
  institutionId: string;
  posterId: string;
  status: "draft" | "published";
  createdAt?: Date;
};

// Planted directly: no repost service exists yet. A published one carries every field the public
// reads need, and a draft carries only what a draft needs.
const plantRepost = async (tx: Database, plant: RepostPlant): Promise<string> => {
  const suffix = freshPart();
  const draftFields = {
    institutionId: plant.institutionId,
    createdByUserId: plant.posterId,
    slug: `repost-${suffix}`,
    title: `Repost ${suffix}`,
    description: "Deskripsi repost.",
    channel: "staff_repost" as const,
    ...(plant.createdAt ? { createdAt: plant.createdAt } : {}),
  };
  const closeAt = new Date(Date.now() + 14 * DAY_MS);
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
  if (plant.status === "published") await plantCompleteCategory(tx, row.id, closeAt);
  return row.id;
};

// Planted directly: the cabang a published repost carries, one complete cabang that closes with it.
const plantCompleteCategory = async (
  tx: Database,
  competitionId: string,
  closeAt: Date,
): Promise<void> => {
  const [category] = await tx
    .insert(schema.competitionCategories)
    .values({
      competitionId,
      position: 0,
      title: "Cabang utama",
      mode: "individual",
      registrationEndAt: closeAt,
      registrationEndHasTime: true,
      audience: ["umum"],
      feeState: "free",
    })
    .returning({ id: schema.competitionCategories.id });
  if (!category) throw new Error("No cabang row");
  await tx
    .insert(schema.competitionCategoryTopics)
    .values({ categoryId: category.id, topic: "design", position: 0 });
};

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

// A hosted draft that passes every publish check, through the real draft services.
const createPublishableHostedDraft = async (
  tx: Database,
  host: Host,
  title: string,
): Promise<string> => {
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.slug,
      title,
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["hackathon"],
      mode: "individual",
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

const buildPublishedHostedCompetition = async (
  tx: Database,
  host: Host,
  title: string,
): Promise<string> => {
  const competitionId = await createPublishableHostedDraft(tx, host, title);
  const pressed = await publishOrOpenHostCheck(host.ownerId, competitionId, tx);
  expect(pressed.outcome).toBe("published");
  return competitionId;
};

const rowOfCompetition = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

// ── The poster id of a repost ────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("the poster id of a repost (real database)", () => {
  it("getCompetitionForReader omits the poster id of a repost for a member and keeps it for staff", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const staffId = await seedStaff(tx);
      const posterId = await plantPoster(tx);
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        posterId,
        status: "published",
      });

      const memberView = await getCompetitionForReader(host.ownerId, "recruiter", repostId, tx);
      const staffView = await getCompetitionForReader(staffId, "platform_ops", repostId, tx);

      expect(memberView.id).toBe(repostId);
      expect("createdByUserId" in memberView).toBe(false);
      expect(JSON.stringify(memberView)).not.toContain(posterId);
      expect(staffView.createdByUserId).toBe(posterId);
    });
  });

  it("getCompetitionForReader keeps the creator id of a hosted competition", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const competitionId = await createPublishableHostedDraft(tx, host, "Lomba Terbuka");

      const memberView = await getCompetitionForReader(
        host.ownerId,
        "recruiter",
        competitionId,
        tx,
      );

      expect(memberView.createdByUserId).toBe(host.ownerId);
    });
  });

  it("listCompetitionsForMember omits the poster id of a repost and keeps the creator id of a hosted row", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const posterId = await plantPoster(tx);
      const hostedId = await createPublishableHostedDraft(tx, host, "Lomba Terbuka");
      const repostId = await plantRepost(tx, {
        institutionId: host.institutionId,
        posterId,
        status: "draft",
      });

      const listed = await listCompetitionsForMember(
        host.ownerId,
        { institutionSlug: host.slug },
        tx,
      );

      const repostRow = listed.competitions.find((row) => row.id === repostId);
      const hostedRow = listed.competitions.find((row) => row.id === hostedId);
      expect(repostRow).toBeDefined();
      expect("createdByUserId" in (repostRow ?? {})).toBe(false);
      expect(JSON.stringify(listed.competitions)).not.toContain(posterId);
      expect(hostedRow?.createdByUserId).toBe(host.ownerId);
    });
  });

  it("transitionCompetitionStatus keeps the creator id of a hosted competition it publishes", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const competitionId = await buildPublishedHostedCompetition(tx, host, "Lomba Terbuka");
      await unpublishCompetition(host.ownerId, competitionId, tx);

      const result = await transitionCompetitionStatus(
        host.ownerId,
        competitionId,
        "published",
        tx,
      );

      expect(result.competition.createdByUserId).toBe(host.ownerId);
    });
  });

  it("unpublishCompetition keeps the creator id of a hosted competition it unpublishes", async () => {
    await inRollback(async (tx) => {
      const host = await buildHost(tx);
      const competitionId = await buildPublishedHostedCompetition(tx, host, "Lomba Ditarik");

      const result = await unpublishCompetition(host.ownerId, competitionId, tx);

      expect(result.competition.createdByUserId).toBe(host.ownerId);
    });
  });

  it("the newest-draft link in an approval notice skips a repost draft", async () => {
    await inRollback(async (tx) => {
      routeState.transaction = tx;
      const host = await buildHost(tx);
      const hostedId = await createPublishableHostedDraft(tx, host, "Lomba Terbuka");
      const hostedRow = await rowOfCompetition(tx, hostedId);
      await plantRepost(tx, {
        institutionId: host.institutionId,
        posterId: host.ownerId,
        status: "draft",
        createdAt: new Date(hostedRow.createdAt.getTime() + DAY_MS),
      });
      const [newestRow] = await tx
        .select({ channel: schema.competitions.channel })
        .from(schema.competitions)
        .where(
          and(
            eq(schema.competitions.createdByUserId, host.ownerId),
            eq(schema.competitions.status, "draft"),
          ),
        )
        .orderBy(desc(schema.competitions.createdAt))
        .limit(1);
      expect(newestRow?.channel).toBe("staff_repost");

      await processRecruiterVerificationApprovedJob({
        id: "job-repost-draft",
        data: { userId: host.ownerId, epoch: 1 },
      } as unknown as RecruiterVerificationApprovedJob);

      expect(approvedEmailSpy).toHaveBeenCalledOnce();
      expect(approvedEmailSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          path: `/institution/${host.slug}/competitions/${hostedRow.slug}/edit?langkah=5`,
        }),
      );
    });
  });
});

// ── The house workspace ──────────────────────────────────────────────────────────────────────

const jsonRequest = (method: string, body: unknown): Request =>
  new Request("http://localhost/api/test", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const stageStaffRoute = (tx: Database, staffId: string): void => {
  routeState.transaction = tx;
  routeState.actorUserId = staffId;
};

const expectHouseLockedResponse = async (response: Response): Promise<void> => {
  expect(response.status).toBe(409);
  const body = (await response.json()) as { error: { code: string } };
  expect(body.error.code).toBe(HOUSE_LOCKED);
};

describe.skipIf(skipWithoutDatabase)("staff and the house workspace (real database)", () => {
  it("the identity route refuses to rename or re-slug the house workspace", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const houseId = await houseWorkspaceIdOf(tx);
      const before = await houseWorkspaceRowOf(tx, houseId);
      stageStaffRoute(tx, staffId);

      const response = await identityRoute(
        jsonRequest("PATCH", {
          displayName: "Nama Baru",
          slug: `alamat-baru-${freshPart()}`,
          reason: "Alasan uji",
        }),
        { params: Promise.resolve({ institutionId: houseId }) },
      );

      await expectHouseLockedResponse(response);
      expect(await houseWorkspaceRowOf(tx, houseId)).toEqual(before);
    });
  });

  it("the name-check route refuses to decide the name of the house workspace", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const houseId = await houseWorkspaceIdOf(tx);
      const before = await houseWorkspaceRowOf(tx, houseId);
      stageStaffRoute(tx, staffId);

      const response = await nameCheckRoute(jsonRequest("POST", { decision: "name_ok" }), {
        params: Promise.resolve({ institutionId: houseId }),
      });

      await expectHouseLockedResponse(response);
      expect(await houseWorkspaceRowOf(tx, houseId)).toEqual(before);
    });
  });

  it("the admin verify route refuses to tick the house workspace", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const houseId = await houseWorkspaceIdOf(tx);
      const before = await houseWorkspaceRowOf(tx, houseId);
      stageStaffRoute(tx, staffId);

      // A direct tick needs a reason, so one is sent and the refusal is the house lock's own.
      const tickRequest = { targetStatus: "verified", reason: "Centang untuk institusi rumah." };
      const response = await verifyRoute(jsonRequest("PATCH", tickRequest), {
        params: Promise.resolve({ id: houseId }),
      });

      await expectHouseLockedResponse(response);
      expect(await houseWorkspaceRowOf(tx, houseId)).toEqual(before);
    });
  });

  it("verifyInstitution refuses the house workspace with house_workspace_locked", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const houseId = await houseWorkspaceIdOf(tx);

      const error = await verifyInstitution({
        institutionId: houseId,
        targetStatus: "verified",
        actorUserId: staffId,
        db: tx,
      }).then(
        () => null,
        (thrown: unknown) => thrown,
      );

      expect(error).toBeInstanceOf(VerificationError);
      expect(error).toMatchObject({ code: HOUSE_LOCKED, status: 409 });
    });
  });

  it("suspend stays allowed on the house workspace", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const houseId = await houseWorkspaceIdOf(tx);
      expect((await houseWorkspaceRowOf(tx, houseId)).suspendedAt).toBeNull();

      await suspendInstitution(staffId, houseId, "Alasan uji", tx);

      expect((await houseWorkspaceRowOf(tx, houseId)).suspendedAt).not.toBeNull();
    });
  });

  it("listInstitutionsForPlatformOps leaves the house workspace out", async () => {
    await inRollback(async (tx) => {
      const houseId = await houseWorkspaceIdOf(tx);
      const [counted] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.institutions)
        .where(eq(schema.institutions.isHouseWorkspace, false));

      const listed = await listInstitutionsForPlatformOps({ actorRole: "platform_ops", db: tx });

      expect(listed.institutions.map((item) => item.id)).not.toContain(houseId);
      expect(listed.total).toBe(counted?.count);
    });
  });
});
