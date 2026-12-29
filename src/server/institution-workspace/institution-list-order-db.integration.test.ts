// @vitest-environment node

// The audit log API, the list of an institution's competitions and the list of a person's
// institutions, against real rows of one moment. The rows are written directly in descending id
// order, so the order of writing is not the order the lists must answer in. Every test runs in a
// transaction that is rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const state = vi.hoisted(() => ({
  transaction: null as unknown,
  actorUserId: "",
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => state.transaction ?? actual.getDb() };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => ({ user: { id: state.actorUserId } }),
}));

import { GET as auditLogRoute } from "@/app/api/v1/institutions/[institutionSlug]/audit-log/route";
import { listCompetitionsForMember } from "@/server/competitions/competition-service";
import { listUserInstitutionMemberships } from "@/server/institution-workspace/institution-service";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      state.transaction = tx;
      await test(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  } finally {
    state.transaction = null;
  }
};

const ONE_MOMENT = new Date("2026-12-01T00:00:00.000Z");

const seedOwnedInstitution = async (tx: Database) => {
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await tx
    .insert(schema.users)
    .values({
      email: `urutan_${suffix}@example.test`,
      username: `urutan_${suffix}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  const [institution] = await tx
    .insert(schema.institutions)
    .values({ displayName: "Ruang Urutan", slug: `urutan-${suffix}`, institutionType: "company" })
    .returning({ id: schema.institutions.id, slug: schema.institutions.slug });
  await tx.insert(schema.institutionMemberships).values({
    institutionId: institution!.id,
    userId: owner!.id,
    membershipRole: "institution_owner",
  });
  state.actorUserId = owner!.id;
  return { ownerId: owner!.id, institution: institution! };
};

const idsDescending = (): string[] =>
  Array.from({ length: 6 }, () => randomUUID())
    .sort()
    .reverse();

describe.skipIf(skipWithoutDatabase)("two rows of one moment keep one order", () => {
  it("in the audit log API", async () => {
    await inRollback(async (tx) => {
      const { ownerId, institution } = await seedOwnedInstitution(tx);
      const ids = idsDescending();
      for (const id of ids) {
        await tx.insert(schema.institutionAuditLogs).values({
          id,
          institutionId: institution.id,
          actorUserId: ownerId,
          action: "repost.updated",
          createdAt: ONE_MOMENT,
        });
      }

      const response = await auditLogRoute(new Request("http://localhost/api/audit-log"), {
        params: Promise.resolve({ institutionSlug: institution.slug }),
      });

      expect(response.status).toBe(200);
      const body = (await response.json()) as { events: { id: string }[] };
      expect(body.events.map((event) => event.id)).toEqual([...ids].sort());
    });
  });

  it("in the competition list of an institution", async () => {
    await inRollback(async (tx) => {
      const { ownerId, institution } = await seedOwnedInstitution(tx);
      const ids = idsDescending();
      for (const id of ids) {
        await tx.insert(schema.competitions).values({
          id,
          institutionId: institution.id,
          slug: `lomba-${id}`,
          title: `Lomba ${id}`,
          createdAt: ONE_MOMENT,
        });
      }

      const list = await listCompetitionsForMember(
        ownerId,
        { institutionSlug: institution.slug },
        tx,
      );

      expect(list.competitions.map((competition) => competition.id)).toEqual([...ids].sort());
    });
  });

  it("in the institution list of a person", async () => {
    await inRollback(async (tx) => {
      const { ownerId, institution } = await seedOwnedInstitution(tx);
      const ids = idsDescending();
      for (const id of ids) {
        await tx.insert(schema.institutions).values({
          id,
          displayName: "Ruang Urutan",
          slug: `urutan-${id}`,
          institutionType: "company",
          createdAt: ONE_MOMENT,
        });
        await tx.insert(schema.institutionMemberships).values({
          institutionId: id,
          userId: ownerId,
          membershipRole: "institution_owner",
        });
      }

      const memberships = await listUserInstitutionMemberships(ownerId, tx);

      const listed = memberships
        .map((membership) => membership.institutionId)
        .filter((id) => id !== institution.id);
      expect(listed).toEqual([...ids].sort());
    });
  });
});
