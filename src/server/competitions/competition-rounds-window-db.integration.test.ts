// @vitest-environment node
//
// A STAGE IS DATED BETWEEN PENDAFTARAN TUTUP AND ACARA BERAKHIR, AGAINST A REAL POSTGRES.
//
// The test calls setCompetitionRoundsForEditor, the function the rounds endpoint calls, with a
// transaction that is always rolled back, so nothing it seeds survives it.

import { afterAll, describe, expect, it } from "vitest";
import { TransactionRollbackError, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionRounds,
  competitions,
  institutionMemberships,
  institutions,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import type { Database } from "@/server/db/client";
import { setCompetitionRoundsForEditor } from "@/server/competitions/competition-rounds-service";
import { CompetitionRoundsInputError } from "@/server/competitions/competition-rounds-core";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const dayFromNow = (days: number): Date => new Date(NOW + days * DAY_MS);

// The cabang closes on day 14 and the event ends on day 31.
type Seed = { ownerId: string; competitionId: string; cabangId: string };

const seedHostedDraft = async (tx: Database): Promise<Seed> => {
  const id = uniqueSuffix();
  const [owner] = await tx
    .insert(users)
    .values({
      email: `rounds_owner_${id}@example.test`,
      username: `rounds_owner_${id}`,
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
      slug: `rounds-inst-${id}`,
      institutionType: "company",
      displayName: `Tahapan ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: owner!.id,
    membershipRole: "institution_owner",
    status: "active",
  });
  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `rounds-comp-${id}`,
      title: "Kompetisi tahapan",
      description: "Deskripsi kompetisi untuk pengujian.",
      mode: "individual",
      minTeamSize: 1,
      maxTeamSize: 1,
      location: "online",
      audience: ["mahasiswa"],
      status: "draft",
      registrationStartAt: dayFromNow(1),
      registrationEndAt: dayFromNow(14),
      eventStartAt: dayFromNow(20),
      eventEndAt: dayFromNow(31),
      resultAnnouncementAt: dayFromNow(40),
    })
    .returning({ id: competitions.id });
  const cabangId = await plantCabangFromCompetition(tx, competition!.id);
  return { ownerId: owner!.id, competitionId: competition!.id, cabangId };
};

const stage = (title: string, startsAt: Date, endsAt: Date | null = null) => ({
  title,
  startsAt: startsAt.toISOString(),
  endsAt: endsAt?.toISOString() ?? null,
});

const storedStageTitles = async (tx: Database, competitionId: string): Promise<string[]> => {
  const rows = await tx
    .select({ title: competitionRounds.title })
    .from(competitionRounds)
    .where(eq(competitionRounds.competitionId, competitionId))
    .orderBy(asc(competitionRounds.sortOrder));
  return rows.map((row) => row.title);
};

const refusalOf = async (save: Promise<unknown>): Promise<CompetitionRoundsInputError> => {
  const error = await save.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  if (!(error instanceof CompetitionRoundsInputError)) {
    throw new Error(`expected a rounds refusal, got ${String(error)}`);
  }
  return error;
};

describe.skipIf(skipWithoutDatabase)("the dates of a stage against the Linimasa", () => {
  it("stores a stage dated between the cabang close and the event end", async () => {
    await inRollback(async (tx) => {
      const seed = await seedHostedDraft(tx);

      await setCompetitionRoundsForEditor(
        seed.ownerId,
        seed.competitionId,
        { rounds: [stage("Babak penyisihan", dayFromNow(16), dayFromNow(18)), { title: "Final" }] },
        tx,
      );

      expect(await storedStageTitles(tx, seed.competitionId)).toEqual([
        "Babak penyisihan",
        "Final",
      ]);
    });
  });

  it("refuses a stage before the cabang close or after the event end and keeps the stored stages", async () => {
    await inRollback(async (tx) => {
      const seed = await seedHostedDraft(tx);
      await setCompetitionRoundsForEditor(
        seed.ownerId,
        seed.competitionId,
        { rounds: [stage("Tersimpan", dayFromNow(16))] },
        tx,
      );

      const early = await refusalOf(
        setCompetitionRoundsForEditor(
          seed.ownerId,
          seed.competitionId,
          { rounds: [stage("Terlalu awal", dayFromNow(10))] },
          tx,
        ),
      );
      const late = await refusalOf(
        setCompetitionRoundsForEditor(
          seed.ownerId,
          seed.competitionId,
          {
            rounds: [
              stage("Dalam rentang", dayFromNow(16)),
              stage("Lewat", dayFromNow(25), dayFromNow(33)),
            ],
          },
          tx,
        ),
      );

      expect({
        early: { code: early.code, fields: early.details?.fields },
        late: { code: late.code, fields: late.details?.fields },
        stored: await storedStageTitles(tx, seed.competitionId),
      }).toEqual({
        early: { code: "competition_rounds_outside_schedule", fields: ["rounds.0.startsAt"] },
        late: { code: "competition_rounds_outside_schedule", fields: ["rounds.1.endsAt"] },
        stored: ["Tersimpan"],
      });
    });
  });

  it("measures from the first close of a running cabang, not the competition's latest close", async () => {
    await inRollback(async (tx) => {
      const seed = await seedHostedDraft(tx);
      await tx
        .update(competitionCategories)
        .set({ registrationEndAt: dayFromNow(8) })
        .where(eq(competitionCategories.id, seed.cabangId));

      await setCompetitionRoundsForEditor(
        seed.ownerId,
        seed.competitionId,
        { rounds: [stage("Sesudah cabang ditutup", dayFromNow(10))] },
        tx,
      );

      expect(await storedStageTitles(tx, seed.competitionId)).toEqual(["Sesudah cabang ditutup"]);
    });
  });
});
