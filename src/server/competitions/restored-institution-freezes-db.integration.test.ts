// @vitest-environment node

// The competitions that stay frozen after staff restore their institution, against real rows.
// Accounts come through the real sign-up and host step services, the Email organisasi through its
// real code services, workspaces and drafts through their services, publishing through the real
// publish route, reports through their service, and the suspension, restore, freeze, lift and fraud
// cancellation through their services. A staff account is planted directly, because no production
// path creates one. Every test runs in a transaction that is rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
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
}));

// The publish route reads the pooled connection and the session cookie, and this process has
// neither. Both are staged per request and reset before each test.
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

// This process has no queue, so every enqueue is a no-op. Nothing under test reads one.
vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const noOpEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...noOpEnqueues };
});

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
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  cancelCompetitionForFraud,
  freezeCompetition,
  liftCompetitionFreeze,
} from "@/server/competitions/competition-freeze-service";
import { reinstateInstitution, suspendInstitution } from "@/server/moderation/moderation-service";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { createCompetitionReport, listStillFrozenCompetitions } from "./competition-report-service";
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

const DAY_MS = 24 * 60 * 60 * 1000;
const GUIDELINE_ITEM = "tanpa-kata-sandi";
const FREEZE_NOTE = "Diminta transfer di luar rekening yang tertulis.";
const SUSPENSION_REASON = "Akun penyelenggara sedang kami periksa.";
const RESTORE_REASON = "Pemeriksaan selesai.";
const LIFT_NOTE = "Tidak terbukti.";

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
});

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

const seedStaff = async (tx: Database): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `ops_still_frozen_${suffix}@example.test`,
      username: `ops_still_frozen_${suffix}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No staff row");
  return row.id;
};

type Owner = { institutionId: string; slug: string; displayName: string; ownerId: string };

// The owner signed up under .local and took the host step, confirmed an Email organisasi (which
// trusts the account), created the workspace and saved its website.
const buildOwner = async (tx: Database): Promise<Owner> => {
  const ownerId = await signUpParticipant(tx, `pemilik.${freshPart()}@pemilik.local`);
  await markRoleAsVerified(ownerId, "recruiter", null, tx);
  const address = `budi.${freshPart()}@students.acme.example`;
  await issueOrganizationEmailCode(ownerId, address, tx);
  const sent = mocks.organizationCodes.filter((entry) => entry.email === address).at(-1);
  if (!sent) throw new Error("No Email organisasi code was sent");
  await confirmOrganizationEmailCode(ownerId, sent.code, tx);
  const displayName = `Ruang Kerja ${freshPart()}`;
  const workspace = await createInstitutionWorkspaceForUser(
    ownerId,
    { displayName, institutionType: "company" },
    tx,
  );
  await updateInstitutionProfileForOwnerBySlug(
    ownerId,
    workspace.slug,
    { websiteUrl: "https://www.acme.example" },
    tx,
  );
  return { institutionId: workspace.institutionId, slug: workspace.slug, displayName, ownerId };
};

// ── Competitions ─────────────────────────────────────────────────────────────────────────────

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

const competitionRowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

const buildPublishedCompetition = async (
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

  routeState.transaction = tx;
  routeState.actorUserId = owner.ownerId;
  await publishRoute(
    new Request(
      `http://localhost/api/v1/institutions/${owner.slug}/competitions/${draft.id}/publish`,
      { method: "POST", headers: { [SESSION_USER_HEADER]: owner.ownerId } },
    ),
    { params: Promise.resolve({ institutionSlug: owner.slug, competitionId: draft.id }) },
  );
  expect((await competitionRowOf(tx, draft.id)).status).toBe("published");
  return draft.id;
};

// ── Staff actions ────────────────────────────────────────────────────────────────────────────

const suspend = (tx: Database, staffId: string, owner: Owner) =>
  suspendInstitution(staffId, owner.institutionId, SUSPENSION_REASON, tx);

const restore = (tx: Database, staffId: string, owner: Owner) =>
  reinstateInstitution(staffId, owner.institutionId, RESTORE_REASON, tx);

const freezeOnReport = async (
  tx: Database,
  staffId: string,
  competitionId: string,
): Promise<void> => {
  const reporterId = await signUpParticipant(tx, `pelapor.${freshPart()}@pelapor.local`);
  const report = await createCompetitionReport(
    reporterId,
    competitionId,
    { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" },
    tx,
  );
  await freezeCompetition(
    staffId,
    competitionId,
    { reportIds: [report.id], guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
    tx,
  );
};

const cancelForFraud = (tx: Database, staffId: string, competitionId: string) =>
  cancelCompetitionForFraud(
    staffId,
    competitionId,
    { reportIds: [], guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
    tx,
  );

// The list of the whole database, narrowed to the institutions of the running test.
const stillFrozenOf = async (tx: Database, staffId: string, ...owners: Owner[]) => {
  const listed = await listStillFrozenCompetitions(staffId, tx);
  const slugs = new Set(owners.map((owner) => owner.slug));
  return listed.filter((entry) => slugs.has(entry.institutionSlug));
};

const stillFrozenIdsOf = async (tx: Database, staffId: string, ...owners: Owner[]) => {
  const listed = await stillFrozenOf(tx, staffId, ...owners);
  return listed.map((entry) => entry.competitionId);
};

describe.skipIf(skipWithoutDatabase)("competitions still frozen after a restore", () => {
  it("lists nothing while the institution is suspended and every frozen competition after the restore", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const owner = await buildOwner(tx);
      const firstId = await buildPublishedCompetition(tx, owner, "Lomba Satu");
      const secondId = await buildPublishedCompetition(tx, owner, "Lomba Dua");
      await suspend(tx, staffId, owner);

      expect(await stillFrozenOf(tx, staffId, owner)).toEqual([]);

      await restore(tx, staffId, owner);

      const { frozenAt } = await competitionRowOf(tx, firstId);
      const entryOf = (competitionId: string, title: string) => ({
        competitionId,
        title,
        institutionSlug: owner.slug,
        institutionDisplayName: owner.displayName,
        frozenAt,
      });
      // Both froze in one suspension, so the id decides between them.
      const expected = [entryOf(firstId, "Lomba Satu"), entryOf(secondId, "Lomba Dua")].sort(
        (left, right) => (left.competitionId < right.competitionId ? -1 : 1),
      );
      expect(await stillFrozenOf(tx, staffId, owner)).toEqual(expected);
    });
  });

  it("puts the oldest freeze first across institutions", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const createdFirst = await buildOwner(tx);
      const createdSecond = await buildOwner(tx);
      const laterFrozenId = await buildPublishedCompetition(tx, createdFirst, "Lomba Baru Beku");
      const earlierFrozenId = await buildPublishedCompetition(tx, createdSecond, "Lomba Lama Beku");
      await suspend(tx, staffId, createdSecond);
      await suspend(tx, staffId, createdFirst);
      await restore(tx, staffId, createdFirst);
      await restore(tx, staffId, createdSecond);

      expect(await stillFrozenIdsOf(tx, staffId, createdFirst, createdSecond)).toEqual([
        earlierFrozenId,
        laterFrozenId,
      ]);
    });
  });

  it("drops a competition once staff lift its freeze", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const owner = await buildOwner(tx);
      const liftedId = await buildPublishedCompetition(tx, owner, "Lomba Dibuka");
      const keptId = await buildPublishedCompetition(tx, owner, "Lomba Tetap Beku");
      await suspend(tx, staffId, owner);
      await restore(tx, staffId, owner);

      await liftCompetitionFreeze(staffId, liftedId, { note: LIFT_NOTE }, tx);

      expect(await stillFrozenIdsOf(tx, staffId, owner)).toEqual([keptId]);
    });
  });

  it("lists the sister competitions of a fraud after the restore and drops the last one cancelled for fraud", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const owner = await buildOwner(tx);
      const fraudId = await buildPublishedCompetition(tx, owner, "Lomba Penipuan");
      const sisterId = await buildPublishedCompetition(tx, owner, "Lomba Saudara");
      await freezeOnReport(tx, staffId, fraudId);
      await cancelForFraud(tx, staffId, fraudId);
      await restore(tx, staffId, owner);

      expect(await stillFrozenIdsOf(tx, staffId, owner)).toEqual([sisterId]);

      await cancelForFraud(tx, staffId, sisterId);
      expect(await stillFrozenIdsOf(tx, staffId, owner)).toEqual([]);

      await restore(tx, staffId, owner);
      expect(await stillFrozenIdsOf(tx, staffId, owner)).toEqual([]);
    });
  });

  it("never lists a competition that staff froze for its reports", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const owner = await buildOwner(tx);
      const reportedId = await buildPublishedCompetition(tx, owner, "Lomba Dilaporkan");
      await freezeOnReport(tx, staffId, reportedId);

      expect(await stillFrozenIdsOf(tx, staffId, owner)).toEqual([]);

      await suspend(tx, staffId, owner);
      await restore(tx, staffId, owner);

      expect((await competitionRowOf(tx, reportedId)).frozenAt).not.toBeNull();
      expect(await stillFrozenIdsOf(tx, staffId, owner)).toEqual([]);
    });
  });

  it("refuses an account that is not staff", async () => {
    await inRollback(async (tx) => {
      const owner = await buildOwner(tx);

      const refusal = await listStillFrozenCompetitions(owner.ownerId, tx).then(
        () => null,
        (error: unknown) => error,
      );

      expect(refusal).toBeInstanceOf(OperatorActorError);
      expect(refusal).toMatchObject({ code: "operator_actor_not_platform_ops", status: 403 });
    });
  });
});
