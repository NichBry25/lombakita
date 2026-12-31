// @vitest-environment node
//
// Who counts as managing an institution, against real rows. The rows are planted directly, because
// the read depends on the membership row alone. Every test runs in a transaction that is rolled back.

import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { skipWithoutDatabase } from "@/server/testing/database-url";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "candidate" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  scheduled: [] as Array<() => unknown>,
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

import {
  listManagedInstitutions,
  managesAnInstitution,
} from "@/server/institution-workspace/managed-institution-check";
import {
  bindRouteState,
  closeFixtureDatabase,
  inRollback,
  seedUser,
} from "@/server/testing/open-competition-fixtures";

bindRouteState(routeState);
afterAll(closeFixtureDatabase);

type MembershipInsert = typeof schema.institutionMemberships.$inferInsert;
type Membership = Pick<MembershipInsert, "membershipRole" | "status">;

type InstitutionValues = { displayName?: string; suspendedAt?: Date };

const seedMembership = async (
  tx: Database,
  userId: string,
  membership: Membership,
  { displayName, suspendedAt }: InstitutionValues = {},
) => {
  const suffix = randomUUID().slice(0, 8);
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      slug: `managed-${suffix}`,
      displayName: displayName ?? `Institusi ${suffix}`,
      suspendedAt,
      institutionType: "company",
    })
    .returning({
      id: schema.institutions.id,
      slug: schema.institutions.slug,
      displayName: schema.institutions.displayName,
      suspendedAt: schema.institutions.suspendedAt,
    });
  await tx
    .insert(schema.institutionMemberships)
    .values({ institutionId: institution!.id, userId, ...membership });
  return institution!;
};

describe.skipIf(skipWithoutDatabase)("whether an account manages an institution", () => {
  it.each([
    ["institution_owner", "active", true],
    ["institution_staff", "active", true],
    ["institution_member", "active", false],
    ["institution_owner", "revoked", false],
    ["institution_owner", "inactive", false],
    ["institution_staff", "invited", false],
  ] as const)(
    "reads a %s whose membership is %s as %s",
    async (membershipRole, status, manages) => {
      await inRollback(async (tx) => {
        const userId = await seedUser(tx, "managed", "candidate");
        await seedMembership(tx, userId, { membershipRole, status });

        expect(await managesAnInstitution(userId)).toBe(manages);
      });
    },
  );

  it("reads nobody else's membership as the account's own", async () => {
    await inRollback(async (tx) => {
      const ownerId = await seedUser(tx, "owner", "candidate");
      const userId = await seedUser(tx, "outsider", "candidate");
      await seedMembership(tx, ownerId, { membershipRole: "institution_owner", status: "active" });

      expect(await managesAnInstitution(userId)).toBe(false);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the institutions an account manages", () => {
  const OWNER = { membershipRole: "institution_owner", status: "active" } as const;
  const STAFF = { membershipRole: "institution_staff", status: "active" } as const;

  it("lists those of an owner and of a staff member by name, and no others", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "lists", "candidate");
      const otherId = await seedUser(tx, "other", "candidate");
      const staffed = await seedMembership(tx, userId, STAFF, { displayName: "Zeta" });
      const owned = await seedMembership(tx, userId, OWNER, { displayName: "Alfa" });
      await seedMembership(tx, userId, {
        membershipRole: "institution_member",
        status: "active",
      });
      await seedMembership(tx, userId, {
        membershipRole: "institution_owner",
        status: "revoked",
      });
      await seedMembership(tx, otherId, OWNER);

      expect(await listManagedInstitutions(userId, tx)).toEqual([owned, staffed]);
    });
  });

  it("lists a suspended institution with the time of its suspension", async () => {
    await inRollback(async (tx) => {
      const userId = await seedUser(tx, "suspended", "candidate");
      const suspendedAt = new Date("2026-12-01T03:00:00.000Z");
      const institution = await seedMembership(tx, userId, OWNER, { suspendedAt });

      const listed = await listManagedInstitutions(userId, tx);

      expect(listed).toEqual([institution]);
      expect(listed[0]!.suspendedAt).toEqual(suspendedAt);
    });
  });
});
