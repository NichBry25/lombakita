// @vitest-environment node
//
// THE MOVE BESIDE A LIVE SAVE, UNDER REAL CONTENTION.
//
// `repost-cabang-move-db.integration.test.ts` wraps every test in a transaction it rolls back, and
// one connection cannot wait on itself. This file COMMITS, on three connections: a control that
// seeds and reads, and two racers. The first racer does its write in a transaction it holds open.
// The second is confirmed PARKED behind it by polling `pg_blocking_pids`, never by a timer, before
// the first one commits. Everything it writes carries MARKER and is deleted again, and what
// survived is asserted.

import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

// This process has no queue, so the enqueue of the search sync is replaced.
vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueCompetitionSearchSync: vi.fn(async () => ({})),
}));

import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { moveRepostCabangFields } from "@/server/reposts/repost-cabang-move";
import { parseRepostInput } from "@/server/reposts/repost-fields";
import { updateRepost } from "@/server/reposts/repost-staff-service";

const MARKER = "repostmove";
const REPEATS = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const PARK_TIMEOUT_MS = 5_000;
const PARK_POLL_MS = 5;
const LINK_KEY_PREFIX = `lomba.example/${MARKER}/`;

type Connection = {
  sql: postgres.Sql;
  db: ReturnType<typeof drizzle<typeof schema>>;
};

const openConnection = (): Connection => {
  // One connection per racer, never recycled: the wait graph is read against the pid of the backend
  // each racer's queries land on.
  const sql = postgres(TEST_DATABASE_URL!, { max: 1, idle_timeout: 0 });
  return { sql, db: drizzle(sql, { schema }) };
};

let control: Connection;
let racerA: Connection;
let racerB: Connection;
let racerAPid: number;
let racerBPid: number;

const backendPidOf = async (connection: Connection): Promise<number> => {
  const rows = await connection.sql<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return Number(rows[0]!.pid);
};

const transitiveBlockersOf = async (waiterPid: number): Promise<number[]> => {
  const rows = await control.sql<{ pid: number }[]>`
    with recursive chain(pid) as (
      select unnest(pg_blocking_pids(${waiterPid}))
      union
      select unnest(pg_blocking_pids(chain.pid)) from chain
    )
    select pid from chain`;
  return rows.map((row) => Number(row.pid));
};

const awaitBlockedBy = async (waiterPid: number, holderPid: number, what: string) => {
  const deadline = Date.now() + PARK_TIMEOUT_MS;
  let lastSeen: number[] = [];

  while (Date.now() < deadline) {
    lastSeen = await transitiveBlockersOf(waiterPid);
    if (lastSeen.includes(holderPid)) return;
    await new Promise((resolve) => setTimeout(resolve, PARK_POLL_MS));
  }

  throw new Error(
    `${what} never queued behind the open transaction of the other writer. The transitive ` +
      `blockers of ${waiterPid} were last [${lastSeen.join(", ")}] and never included the holder ` +
      `${holderPid}. This is the guard-removal signal, not a flake.`,
  );
};

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

const settle = <T>(work: Promise<T>): Promise<Settled<T>> =>
  work.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );

// Runs `holderWork` in a transaction of the first racer, starts `waiterWork` while that transaction
// is open, confirms that it is parked behind it and then commits. The waiter is awaited on every
// path, so it never wakes up during teardown.
const commitBeforeAParkedWriter = async <Held, Waited>(
  holderWork: (db: Database) => Promise<Held>,
  waiterWork: () => Promise<Waited>,
  what: string,
): Promise<{ held: Held; waited: Settled<Waited> }> => {
  let waiter: Promise<Settled<Waited>> | undefined;
  try {
    const held = await racerA.db.transaction(async (tx) => {
      const result = await holderWork(tx as unknown as Database);
      waiter = settle(waiterWork());
      await awaitBlockedBy(racerBPid, racerAPid, what);
      return result;
    });
    return { held, waited: await waiter! };
  } finally {
    await waiter;
  }
};

// ── Seeding and purging ──────────────────────────────────────────────────────────────────────

const houseWorkspaceId = async (): Promise<string> => {
  const rows = await control.sql<{ id: string }[]>`
    select id from institutions where is_house_workspace`;
  return rows[0]!.id;
};

const seedStaff = async (): Promise<string> => {
  const id = randomUUID().slice(0, 8);
  const [row] = await control.db
    .insert(schema.users)
    .values({
      email: `${MARKER}_staff_${id}@example.test`,
      username: `${MARKER}_staff_${id}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  return row!.id;
};

const freshSignUpUrl = (): string => `https://${LINK_KEY_PREFIX}${randomUUID().slice(0, 8)}`;

const wibDateInDays = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

// A published repost with one cabang whose link and place stand on its row. One transaction, because
// the check of a published repost reads the cabang at the commit. The close is on a whole minute, as
// a save stores it.
const plantPublishedUnmovedRepost = async (houseId: string, staffId: string): Promise<string> => {
  const id = randomUUID().slice(0, 8);
  const closeAt = new Date(`${wibDateInDays(14)}T23:59:00+07:00`);
  const registrationUrl = freshSignUpUrl();
  return control.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.competitions)
      .values({
        institutionId: houseId,
        createdByUserId: staffId,
        channel: "staff_repost",
        status: "published",
        publishedAt: new Date(),
        slug: `${MARKER}-${id}`,
        title: `Lomba Pindah ${id}`,
        location: "online",
        organizerDisplayName: "Penyelenggara Pindah",
        registrationUrl,
        registrationUrlKey: registrationUrl.replace("https://", ""),
        registrationEndAt: closeAt,
        registrationEndHasTime: true,
      })
      .returning({ id: schema.competitions.id });
    const [category] = await tx
      .insert(schema.competitionCategories)
      .values({
        competitionId: row!.id,
        position: 0,
        title: "Cabang utama",
        mode: "individual",
        registrationEndAt: closeAt,
        registrationEndHasTime: true,
        audience: ["umum"],
        feeState: "free",
      })
      .returning({ id: schema.competitionCategories.id });
    await tx
      .insert(schema.competitionCategoryTopics)
      .values({ categoryId: category!.id, topic: "design", position: 0 });
    return row!.id;
  });
};

// The request of a staff save that replaces the cabang with one that holds the given link.
const saveOfOneCabang = (registrationUrl: string) =>
  parseRepostInput({
    categories: [
      {
        title: "Cabang utama",
        registrationEnd: { date: wibDateInDays(20), time: null },
        audience: ["umum"],
        mode: "individual",
        feeState: "free",
        topics: ["design"],
        registrationUrl,
      },
    ],
  });

type StoredCabang = { id: string; registration_url: string | null };

const cabangOf = (sql: postgres.Sql, competitionId: string): Promise<StoredCabang[]> => sql<
  StoredCabang[]
>`
  select id, registration_url from competition_categories
  where competition_id = ${competitionId} order by position`;

// The listings and audit rows of the repeat that just ran, so the next repeat starts clean while the
// staff account stays. A listing takes its cabang with it.
const purgeMarkedListings = async (): Promise<void> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;

  await control.sql`
    delete from platform_ops_audit_logs where actor_user_id in
      (select id from users where username like ${username})`;
  await control.sql`delete from competitions where slug like ${slug}`;
};

const purgeMarkedRows = async (): Promise<void> => {
  await purgeMarkedListings();
  await control.sql`delete from users where username like ${`${MARKER}_%`}`;
};

const countMarkedSurvivors = async (): Promise<Record<string, number>> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;
  const linkKey = `${LINK_KEY_PREFIX}%`;
  const rows = await control.sql<{ table_name: string; count: string }[]>`
    select 'competitions' as table_name, count(*) as count from competitions where slug like ${slug}
    union all
    select 'competition_categories', count(*) from competition_categories
      where registration_url_key like ${linkKey}
    union all
    select 'users', count(*) from users where username like ${username}
    union all
    select 'platform_ops_audit_logs', count(*) from platform_ops_audit_logs a
      join users u on u.id = a.actor_user_id where u.username like ${username}`;
  return Object.fromEntries(rows.map((row) => [row.table_name, Number(row.count)]));
};

const purgeOnSignal = () => {
  void purgeMarkedRows().catch(() => undefined);
};

beforeAll(async () => {
  if (skipWithoutDatabase) return;

  control = openConnection();
  racerA = openConnection();
  racerB = openConnection();

  // Read before any racer runs: a racer parked on a lock holds its only connection.
  racerAPid = await backendPidOf(racerA);
  racerBPid = await backendPidOf(racerB);

  await control.sql.unsafe("set lock_timeout = '10s'");
  await purgeMarkedRows();

  process.on("SIGINT", purgeOnSignal);
  process.on("SIGTERM", purgeOnSignal);
});

afterEach(async () => {
  if (skipWithoutDatabase) return;
  await purgeMarkedRows();
});

afterAll(async () => {
  if (skipWithoutDatabase) return;

  process.off("SIGINT", purgeOnSignal);
  process.off("SIGTERM", purgeOnSignal);

  try {
    await purgeMarkedRows();
    const survivors = await countMarkedSurvivors();
    const leaked = Object.entries(survivors).filter(([, count]) => count > 0);
    expect(
      leaked,
      `this harness commits real rows and left some behind: ${JSON.stringify(survivors)}`,
    ).toEqual([]);
  } finally {
    await Promise.all([control?.sql.end(), racerA?.sql.end(), racerB?.sql.end()]);
  }
});

describe.skipIf(skipWithoutDatabase)("the move beside a live save, real database", () => {
  it("a repost saved between the list and its turn keeps the newer values", async () => {
    const houseId = await houseWorkspaceId();
    const staffId = await seedStaff();

    for (let repeat = 0; repeat < REPEATS; repeat += 1) {
      const competitionId = await plantPublishedUnmovedRepost(houseId, staffId);
      const savedUrl = freshSignUpUrl();

      const { held: savedCabang, waited: move } = await commitBeforeAParkedWriter(
        async (tx) => {
          await updateRepost(staffId, competitionId, saveOfOneCabang(savedUrl), tx);
          const rows = await tx.query.competitionCategories.findMany({
            columns: { id: true },
            where: (category, { eq }) => eq(category.competitionId, competitionId),
          });
          return rows.map((row) => row.id);
        },
        () => moveRepostCabangFields(racerB.db, competitionId),
        "the move",
      );

      expect(move).toEqual({ ok: true, value: "skipped" });
      expect(savedCabang).toHaveLength(1);
      expect(await cabangOf(control.sql, competitionId)).toEqual([
        { id: savedCabang[0], registration_url: savedUrl },
      ]);
      await purgeMarkedListings();
    }
  }, 120_000);

  it("a save that waits for the move keeps what was typed", async () => {
    const houseId = await houseWorkspaceId();
    const staffId = await seedStaff();

    for (let repeat = 0; repeat < REPEATS; repeat += 1) {
      const competitionId = await plantPublishedUnmovedRepost(houseId, staffId);
      const typedUrl = freshSignUpUrl();

      const { held: move, waited: save } = await commitBeforeAParkedWriter(
        (tx) => moveRepostCabangFields(tx, competitionId),
        () => updateRepost(staffId, competitionId, saveOfOneCabang(typedUrl), racerB.db),
        "the save",
      );

      expect(move).toBe("moved");
      expect(save).toMatchObject({ ok: true });
      const cabang = await cabangOf(control.sql, competitionId);
      expect(cabang.map((row) => row.registration_url)).toEqual([typedUrl]);
      await purgeMarkedListings();
    }
  }, 120_000);
});
