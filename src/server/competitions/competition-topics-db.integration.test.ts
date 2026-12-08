// @vitest-environment node
//
// A TOPIC SAVE REACHES THE SEARCH INDEX, AGAINST A REAL POSTGRES.
//
// The test calls setCompetitionTopicsForEditor, the function the topics endpoint calls, with a
// transaction that is always rolled back, so nothing it seeds survives it. The queue is the only
// thing mocked: the question is whether the save asks for a re-sync, and for which competitions.

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import { competitions, institutionMemberships, institutions, users } from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import type { Database } from "@/server/db/client";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const inRollback = async (body: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const enqueueSpies = vi.hoisted(() => ({
  enqueueCompetitionSearchSync: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

import { setCompetitionTopicsForEditor } from "@/server/competitions/competition-topics-service";

beforeEach(() => {
  enqueueSpies.enqueueCompetitionSearchSync.mockReset();
  enqueueSpies.enqueueCompetitionSearchSync.mockResolvedValue({});
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;

type Seed = { ownerId: string; competitionId: string };

const seedCompetition = async (tx: Tx, status: "draft" | "published"): Promise<Seed> => {
  const id = uniqueSuffix();
  const [owner] = await tx
    .insert(users)
    .values({
      email: `topics_owner_${id}@example.test`,
      username: `topics_owner_${id}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `topics-inst-${id}`,
      institutionType: "company",
      displayName: `Topik ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: owner!.id,
    membershipRole: "institution_owner",
    status: "active",
  });

  const now = Date.now();
  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `topics-comp-${id}`,
      title: "Kompetisi topik",
      description: "Deskripsi kompetisi untuk pengujian.",
      mode: "individual",
      minTeamSize: 1,
      maxTeamSize: 1,
      location: "online",
      audience: ["mahasiswa"],
      status,
      ...(status === "published" ? { publishedAt: new Date(now) } : {}),
      registrationStartAt: new Date(now - 7 * DAY_MS),
      registrationEndAt: new Date(now + 14 * DAY_MS),
      eventStartAt: new Date(now + 30 * DAY_MS),
      eventEndAt: new Date(now + 31 * DAY_MS),
      resultAnnouncementAt: new Date(now + 40 * DAY_MS),
    })
    .returning({ id: competitions.id });
  await tx.insert(schema.competitionContacts).values({
    competitionId: competition!.id,
    name: "Panitia Uji",
    phone: "6281234567890",
    roleLabel: "Panitia",
  });
  await tx
    .insert(schema.competitionTopics)
    .values({ competitionId: competition!.id, topic: "hackathon", position: 0 });

  return { ownerId: owner!.id, competitionId: competition!.id };
};

describe.skipIf(skipWithoutDatabase)("a topic save and the search index", () => {
  it("a topic save on a published competition re-syncs its search document", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, "published");

      await setCompetitionTopicsForEditor(
        seed.ownerId,
        seed.competitionId,
        { topics: ["hackathon", "essay"] },
        tx as unknown as Database,
      );

      expect(enqueueSpies.enqueueCompetitionSearchSync).toHaveBeenCalledTimes(1);
      expect(enqueueSpies.enqueueCompetitionSearchSync).toHaveBeenCalledWith({
        competitionId: seed.competitionId,
        action: "upsert",
      });
    });
  });

  it("a topic save on a draft does not touch search", async () => {
    await inRollback(async (tx) => {
      const seed = await seedCompetition(tx, "draft");

      await setCompetitionTopicsForEditor(
        seed.ownerId,
        seed.competitionId,
        { topics: ["hackathon", "essay"] },
        tx as unknown as Database,
      );

      expect(enqueueSpies.enqueueCompetitionSearchSync).not.toHaveBeenCalled();
    });
  });
});
