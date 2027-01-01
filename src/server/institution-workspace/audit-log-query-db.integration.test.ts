// @vitest-environment node
//
// The audit log query against a real Postgres: every filter keeps only the rows it names, and no
// filter reaches another institution's rows. Two institutions share an actor and an event type,
// so a dropped institution scope shows up as a foreign row. Everything is planted inside a
// transaction that is always rolled back.

import { afterAll, describe, expect, it } from "vitest";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { eq, TransactionRollbackError } from "drizzle-orm";
import postgres from "postgres";
import { storedTextsShownHolding } from "@/lib/accounts/shown-stored-text";
import { DEIDENTIFIED_DISPLAY_NAME } from "@/server/accounts/deidentified-identity";
import { institutionAuditLogs, institutions, users } from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { NEW_INSTITUTION_DEFAULT_STATUS } from "@/server/institution-workspace/institution-service";
import {
  listAuditLogFilterChoices,
  listAuditLogPage,
  type AuditLogQuery,
} from "@/server/institution-workspace/audit-log-query";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<PostgresJsDatabase["transaction"]>[0]>[0];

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

const NO_QUERY: AuditLogQuery = {
  eventType: "",
  actorUserId: "",
  fromInclusive: null,
  toExclusive: null,
  text: "",
  eventTypesNamedByText: [],
  actorNamesNamedByText: [],
};

const PAGE = { limit: 50, offset: 0 };

type Planted = { ownId: string; foreignId: string; ani: string; budi: string };

// Own institution: Ani removes a member on 1 Des, Budi publishes a result on 3 Des, Ani publishes
// a result on 5 Des. Foreign institution: Ani publishes a result on 3 Des.
const plant = async (tx: Tx): Promise<Planted> => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const [own, foreign] = await tx
    .insert(institutions)
    .values([
      {
        slug: `audit-own-${suffix}`,
        institutionType: "company",
        displayName: `Audit Own ${suffix}`,
        status: NEW_INSTITUTION_DEFAULT_STATUS,
      },
      {
        slug: `audit-foreign-${suffix}`,
        institutionType: "company",
        displayName: `Audit Foreign ${suffix}`,
        status: NEW_INSTITUTION_DEFAULT_STATUS,
      },
    ])
    .returning({ id: institutions.id });
  const [ani, budi] = await tx
    .insert(users)
    .values([
      {
        email: `ani-${suffix}@audit.test`,
        username: `ani_${suffix}`,
        name: `Ani ${suffix}`,
        candidateVerifiedAt: new Date(),
      },
      {
        email: `budi-${suffix}@audit.test`,
        username: `budi_${suffix}`,
        name: `Budi ${suffix}`,
        candidateVerifiedAt: new Date(),
      },
    ])
    .returning({ id: users.id });
  await tx.insert(institutionAuditLogs).values([
    {
      institutionId: own!.id,
      actorUserId: ani!.id,
      action: "member_removed",
      createdAt: new Date("2026-12-01T03:00:00Z"),
    },
    {
      institutionId: own!.id,
      actorUserId: budi!.id,
      action: "result_published",
      createdAt: new Date("2026-12-03T03:00:00Z"),
    },
    {
      institutionId: own!.id,
      actorUserId: ani!.id,
      action: "result_published",
      createdAt: new Date("2026-12-05T03:00:00Z"),
    },
    {
      institutionId: foreign!.id,
      actorUserId: ani!.id,
      action: "result_published",
      createdAt: new Date("2026-12-03T03:00:00Z"),
    },
  ]);
  return { ownId: own!.id, foreignId: foreign!.id, ani: ani!.id, budi: budi!.id };
};

const actionsAndDays = (rows: { eventType: string; createdAt: Date }[]) =>
  rows.map((row) => `${row.eventType}@${row.createdAt.toISOString().slice(0, 10)}`);

describe.skipIf(skipWithoutDatabase)("the institution audit log query", () => {
  it("with no filter keeps the three own rows, newest first, and none of the foreign one", async () => {
    await inRollback(async (tx) => {
      const planted = await plant(tx);
      const { rows, total } = await listAuditLogPage(
        planted.ownId,
        planted.ani,
        NO_QUERY,
        PAGE,
        tx as unknown as Database,
      );
      expect(actionsAndDays(rows)).toEqual([
        "result_published@2026-12-05",
        "result_published@2026-12-03",
        "member_removed@2026-12-01",
      ]);
      expect(total).toBe(3);
    });
  });

  it("an event type filter keeps only that type, still inside the institution", async () => {
    await inRollback(async (tx) => {
      const planted = await plant(tx);
      const { rows, total } = await listAuditLogPage(
        planted.ownId,
        planted.ani,
        { ...NO_QUERY, eventType: "result_published" },
        PAGE,
        tx as unknown as Database,
      );
      expect(actionsAndDays(rows)).toEqual([
        "result_published@2026-12-05",
        "result_published@2026-12-03",
      ]);
      expect(total).toBe(2);
    });
  });

  it("an actor filter for an actor active in both institutions keeps only the own rows", async () => {
    await inRollback(async (tx) => {
      const planted = await plant(tx);
      const { rows, total } = await listAuditLogPage(
        planted.ownId,
        planted.ani,
        { ...NO_QUERY, actorUserId: planted.ani },
        PAGE,
        tx as unknown as Database,
      );
      expect(actionsAndDays(rows)).toEqual([
        "result_published@2026-12-05",
        "member_removed@2026-12-01",
      ]);
      expect(total).toBe(2);
    });
  });

  it("a date range keeps the rows from its first moment up to, not including, its end", async () => {
    await inRollback(async (tx) => {
      const planted = await plant(tx);
      const { rows } = await listAuditLogPage(
        planted.ownId,
        planted.ani,
        {
          ...NO_QUERY,
          fromInclusive: new Date("2026-12-03T03:00:00Z"),
          toExclusive: new Date("2026-12-05T03:00:00Z"),
        },
        PAGE,
        tx as unknown as Database,
      );
      expect(actionsAndDays(rows)).toEqual(["result_published@2026-12-03"]);
    });
  });

  it("Cari matches the actor's name or a named event type, and nothing foreign", async () => {
    await inRollback(async (tx) => {
      const planted = await plant(tx);
      const byName = await listAuditLogPage(
        planted.ownId,
        planted.ani,
        { ...NO_QUERY, text: "budi" },
        PAGE,
        tx as unknown as Database,
      );
      expect(actionsAndDays(byName.rows)).toEqual(["result_published@2026-12-03"]);

      const byEvent = await listAuditLogPage(
        planted.ownId,
        planted.ani,
        { ...NO_QUERY, text: "dihapus", eventTypesNamedByText: ["member_removed"] },
        PAGE,
        tx as unknown as Database,
      );
      expect(actionsAndDays(byEvent.rows)).toEqual(["member_removed@2026-12-01"]);
    });
  });

  it("Cari in English finds the rows of a deleted account, and nothing foreign", async () => {
    await inRollback(async (tx) => {
      const planted = await plant(tx);
      await tx
        .update(users)
        .set({ name: DEIDENTIFIED_DISPLAY_NAME })
        .where(eq(users.id, planted.ani));
      const typed = "Deleted account";
      const actorNamesNamedByText = storedTextsShownHolding(
        typed,
        [DEIDENTIFIED_DISPLAY_NAME],
        "en",
      );

      const { rows, total } = await listAuditLogPage(
        planted.ownId,
        planted.budi,
        { ...NO_QUERY, text: typed, actorNamesNamedByText },
        PAGE,
        tx as unknown as Database,
      );

      expect(actionsAndDays(rows)).toEqual([
        "result_published@2026-12-05",
        "member_removed@2026-12-01",
      ]);
      expect(total).toBe(2);
    });
  });

  it("Cari reads a typed % or _ as itself, not as a wildcard", async () => {
    await inRollback(async (tx) => {
      const planted = await plant(tx);
      const percent = await listAuditLogPage(
        planted.ownId,
        planted.ani,
        { ...NO_QUERY, text: "%" },
        PAGE,
        tx as unknown as Database,
      );
      const underscore = await listAuditLogPage(
        planted.ownId,
        planted.ani,
        { ...NO_QUERY, text: "_" },
        PAGE,
        tx as unknown as Database,
      );
      expect(percent.total).toBe(0);
      expect(underscore.total).toBe(0);
    });
  });

  it("lists as filter choices only the event types and actors of the institution's own log", async () => {
    await inRollback(async (tx) => {
      const planted = await plant(tx);
      const foreignOnlyActor = await tx
        .insert(users)
        .values({
          email: `carla-${planted.foreignId}@audit.test`,
          username: `carla_${planted.foreignId.slice(0, 8)}`,
          name: "Carla",
          candidateVerifiedAt: new Date(),
        })
        .returning({ id: users.id });
      await tx.insert(institutionAuditLogs).values({
        institutionId: planted.foreignId,
        actorUserId: foreignOnlyActor[0]!.id,
        action: "member_role_changed",
      });

      const choices = await listAuditLogFilterChoices(planted.ownId, tx as unknown as Database);
      expect([...choices.eventTypes].sort()).toEqual(["member_removed", "result_published"]);
      expect(choices.actors.map((actor) => actor.id).sort()).toEqual(
        [planted.ani, planted.budi].sort(),
      );
    });
  });

  describe("pages of a log whose entries share one time", () => {
    const SAME_TIME = new Date("2026-12-07T03:00:00Z");

    const plantSixEntriesOfOneTime = async (tx: Tx): Promise<string> => {
      const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const [institution] = await tx
        .insert(institutions)
        .values({
          slug: `audit-tie-${suffix}`,
          institutionType: "company",
          displayName: `Audit Tie ${suffix}`,
          status: NEW_INSTITUTION_DEFAULT_STATUS,
        })
        .returning({ id: institutions.id });
      const [actor] = await tx
        .insert(users)
        .values({
          email: `tie-${suffix}@audit.test`,
          username: `tie_${suffix}`,
          name: `Tie ${suffix}`,
          candidateVerifiedAt: new Date(),
        })
        .returning({ id: users.id });
      await tx.insert(institutionAuditLogs).values(
        Array.from({ length: 6 }, () => ({
          institutionId: institution!.id,
          actorUserId: actor!.id,
          action: "result_published",
          createdAt: SAME_TIME,
        })),
      );
      return institution!.id;
    };

    it("reads 5 rows of the six, and the total of all six", async () => {
      await inRollback(async (tx) => {
        const institutionId = await plantSixEntriesOfOneTime(tx);

        const { rows, total } = await listAuditLogPage(
          institutionId,
          "reader-with-no-entry",
          NO_QUERY,
          { limit: 5, offset: 0 },
          tx as unknown as Database,
        );

        expect({ shown: rows.length, total }).toEqual({ shown: 5, total: 6 });
      });
    });

    it("holds each of the six entries once over the two pages of 5", async () => {
      await inRollback(async (tx) => {
        const institutionId = await plantSixEntriesOfOneTime(tx);
        const database = tx as unknown as Database;

        const first = await listAuditLogPage(
          institutionId,
          "reader-with-no-entry",
          NO_QUERY,
          { limit: 5, offset: 0 },
          database,
        );
        const second = await listAuditLogPage(
          institutionId,
          "reader-with-no-entry",
          NO_QUERY,
          { limit: 5, offset: 5 },
          database,
        );

        const ids = [...first.rows, ...second.rows].map((row) => row.id);
        expect(ids).toHaveLength(6);
        expect(new Set(ids).size).toBe(6);
      });
    });

    it("orders the six entries by their id, the one order every page of the log shares", async () => {
      await inRollback(async (tx) => {
        const institutionId = await plantSixEntriesOfOneTime(tx);

        const { rows } = await listAuditLogPage(
          institutionId,
          "reader-with-no-entry",
          NO_QUERY,
          { limit: 50, offset: 0 },
          tx as unknown as Database,
        );

        const ids = rows.map((row) => row.id);
        expect(ids).toEqual([...ids].sort());
      });
    });
  });
});
