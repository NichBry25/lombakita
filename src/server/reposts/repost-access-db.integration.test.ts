// @vitest-environment node

// canEditRepost against real rows: the house workspace flag, the claim and the memberships are read
// from the database, not passed in. Every test runs in a transaction that is rolled back. Rows are
// planted directly because no claim, workspace-move or manual-repost service exists yet, and each
// such place says so.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { canEditRepost, type RepostForEditCheck } from "@/server/reposts/repost-access";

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

const freshPart = (): string => randomUUID().slice(0, 8);

const seedUser = async (tx: Database, label: string, role: "candidate" | "platform_ops") => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `${label}_${suffix}@example.test`,
      username: `${label}_${suffix}`,
      role,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

const houseWorkspaceIdOf = async (tx: Database): Promise<string> => {
  const [row] = await tx
    .select({ id: schema.institutions.id })
    .from(schema.institutions)
    .where(eq(schema.institutions.isHouseWorkspace, true));
  if (!row) throw new Error("No house workspace row");
  return row.id;
};

// Planted directly: a workspace a claim would move a repost into.
const seedWorkspace = async (tx: Database): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.institutions)
    .values({
      displayName: `Penyelenggara ${suffix}`,
      slug: `penyelenggara-${suffix}`,
      institutionType: "company",
    })
    .returning({ id: schema.institutions.id });
  if (!row) throw new Error("No workspace row");
  return row.id;
};

const seedMember = async (
  tx: Database,
  institutionId: string,
  membershipRole: "institution_owner" | "institution_staff" | "institution_member",
  status: "active" | "revoked" = "active",
): Promise<string> => {
  const userId = await seedUser(tx, "anggota", "candidate");
  await tx
    .insert(schema.institutionMemberships)
    .values({ institutionId, userId, membershipRole, status });
  return userId;
};

const repostOf = (
  fields: Partial<RepostForEditCheck> & Pick<RepostForEditCheck, "institutionId">,
) =>
  ({
    channel: "staff_repost",
    claimedAt: null,
    createdByUserId: null,
    ...fields,
  }) satisfies RepostForEditCheck;

describe.skipIf(skipWithoutDatabase)("canEditRepost (real database)", () => {
  it("lets platform_ops edit an unclaimed staff repost in the house workspace", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedUser(tx, "staf", "platform_ops");
      const repost = repostOf({
        institutionId: await houseWorkspaceIdOf(tx),
        createdByUserId: staffId,
      });

      const verdict = await canEditRepost(tx, { userId: staffId, role: "platform_ops" }, repost);

      expect(verdict).toEqual({ allowed: true });
    });
  });

  it("lets the poster edit an unclaimed manual repost in the house workspace", async () => {
    await inRollback(async (tx) => {
      const posterId = await seedUser(tx, "pengunggah", "candidate");
      const repost = repostOf({
        channel: "manual_repost",
        institutionId: await houseWorkspaceIdOf(tx),
        createdByUserId: posterId,
      });

      const verdict = await canEditRepost(tx, { userId: posterId, role: "candidate" }, repost);

      expect(verdict).toEqual({ allowed: true });
    });
  });

  it("refuses everyone else on an unclaimed repost", async () => {
    await inRollback(async (tx) => {
      const house = await houseWorkspaceIdOf(tx);
      const staffId = await seedUser(tx, "staf", "platform_ops");
      const posterId = await seedUser(tx, "pengunggah", "candidate");
      const strangerId = await seedUser(tx, "orang_lain", "candidate");
      const staffRepost = repostOf({ institutionId: house, createdByUserId: staffId });
      const manualRepost = repostOf({
        channel: "manual_repost",
        institutionId: house,
        createdByUserId: posterId,
      });

      const strangerOnStaff = await canEditRepost(
        tx,
        { userId: strangerId, role: "candidate" },
        staffRepost,
      );
      const posterOnStaff = await canEditRepost(
        tx,
        { userId: posterId, role: "candidate" },
        staffRepost,
      );
      const staffOnManual = await canEditRepost(
        tx,
        { userId: staffId, role: "platform_ops" },
        manualRepost,
      );
      const strangerOnManual = await canEditRepost(
        tx,
        { userId: strangerId, role: "candidate" },
        manualRepost,
      );

      const refused = { allowed: false, reason: "forbidden" };
      expect(strangerOnStaff).toEqual(refused);
      expect(posterOnStaff).toEqual(refused);
      expect(staffOnManual).toEqual(refused);
      expect(strangerOnManual).toEqual(refused);
    });
  });

  it("lets an active owner or staff member of the claiming workspace edit a claimed repost", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedWorkspace(tx);
      const ownerId = await seedMember(tx, institutionId, "institution_owner");
      const staffMemberId = await seedMember(tx, institutionId, "institution_staff");
      const repost = repostOf({ institutionId, claimedAt: new Date() });

      const owner = await canEditRepost(tx, { userId: ownerId, role: "recruiter" }, repost);
      const staffMember = await canEditRepost(
        tx,
        { userId: staffMemberId, role: "recruiter" },
        repost,
      );

      expect(owner).toEqual({ allowed: true });
      expect(staffMember).toEqual({ allowed: true });
    });
  });

  it("refuses a plain member, a revoked member and a stranger on a claimed repost", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedWorkspace(tx);
      const plainMemberId = await seedMember(tx, institutionId, "institution_member");
      const revokedOwnerId = await seedMember(tx, institutionId, "institution_owner", "revoked");
      const strangerId = await seedUser(tx, "orang_lain", "candidate");
      const repost = repostOf({ institutionId, claimedAt: new Date() });

      const plain = await canEditRepost(tx, { userId: plainMemberId, role: "recruiter" }, repost);
      const revoked = await canEditRepost(
        tx,
        { userId: revokedOwnerId, role: "recruiter" },
        repost,
      );
      const stranger = await canEditRepost(tx, { userId: strangerId, role: "candidate" }, repost);

      for (const verdict of [plain, revoked, stranger]) {
        expect(verdict).toEqual({ allowed: false, reason: "repost_claimed" });
      }
    });
  });

  it("refuses the staff on a claimed repost with repost_claimed, also while it still sits in the house workspace", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedUser(tx, "staf", "platform_ops");
      const claimedMoved = repostOf({
        institutionId: await seedWorkspace(tx),
        claimedAt: new Date(),
      });
      const claimedInPlace = repostOf({
        institutionId: await houseWorkspaceIdOf(tx),
        createdByUserId: staffId,
        claimedAt: new Date(),
      });

      const moved = await canEditRepost(
        tx,
        { userId: staffId, role: "platform_ops" },
        claimedMoved,
      );
      const inPlace = await canEditRepost(
        tx,
        { userId: staffId, role: "platform_ops" },
        claimedInPlace,
      );

      expect(moved).toEqual({ allowed: false, reason: "repost_claimed" });
      expect(inPlace).toEqual({ allowed: false, reason: "repost_claimed" });
    });
  });
});
