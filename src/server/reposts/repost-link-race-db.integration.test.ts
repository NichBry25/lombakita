// @vitest-environment node
//
// THE LINK LOCK OF A REPOST, UNDER REAL CONTENTION.
//
// `repost-staff-entry-db.integration.test.ts` wraps every test in a transaction it rolls back, and one
// connection cannot wait on itself, so it cannot show that two writers of the same link queue behind
// one lock. This file COMMITS, on three connections: a control that seeds and reads, a barrier that
// holds the advisory lock of one link key, and two racers. Each racer is confirmed PARKED behind the
// barrier by polling `pg_blocking_pids`, never by a timer, before the barrier is released, so the two
// writers reach the check together on every repeat. Without the lock in the service the racers do not
// park and the confirmation fails by name. Everything it writes carries MARKER and is deleted again,
// and what survived is asserted.
//
// A draft holds no link, so a save accepts two drafts of one link and the publish refuses the
// second. The drafts of both races are planted directly.

import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

// This process has no queue, so the enqueue of the search sync is replaced.
vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueCompetitionSearchSync: vi.fn(async () => ({})),
}));

import * as schema from "@/server/db/schema";
import { RepostError } from "@/server/reposts/repost-error";
import { publishStaffRepost } from "@/server/reposts/repost-staff-service";

const MARKER = "repostrace";
const REPEATS = 25;
const DAY_MS = 24 * 60 * 60 * 1000;
const BARRIER_TIMEOUT_MS = 5_000;
const BARRIER_POLL_MS = 5;
const LINK_LOCK_NAMESPACE = "repost_link:";

type Connection = {
  sql: postgres.Sql;
  db: ReturnType<typeof drizzle<typeof schema>>;
};

const openConnection = (): Connection => {
  // One connection per racer, never recycled: the barrier reads the wait graph against the pid of the
  // backend each racer's queries land on.
  const sql = postgres(TEST_DATABASE_URL!, { max: 1, idle_timeout: 0 });
  return { sql, db: drizzle(sql, { schema }) };
};

let control: Connection;
let barrier: Connection;
let racerA: Connection;
let racerB: Connection;
let racerAPid: number;
let racerBPid: number;
let barrierPid: number;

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
  const deadline = Date.now() + BARRIER_TIMEOUT_MS;
  let lastSeen: number[] = [];

  while (Date.now() < deadline) {
    lastSeen = await transitiveBlockersOf(waiterPid);
    if (lastSeen.includes(holderPid)) return;
    await new Promise((resolve) => setTimeout(resolve, BARRIER_POLL_MS));
  }

  throw new Error(
    `${what} never queued behind the link lock this test holds. The transitive blockers of ` +
      `${waiterPid} were last [${lastSeen.join(", ")}] and never included the holder ${holderPid}. ` +
      `This is the guard-removal signal, not a flake.`,
  );
};

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

const settle = <T>(work: Promise<T>): Promise<Settled<T>> =>
  work.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );

// Holds the advisory lock of one link key on the barrier connection and always gives it back. The key
// is rebuilt here, so a change of namespace on one side only shows up as racers that stop parking.
// The racers are awaited in the same `finally`, so none wakes up during teardown.
const withLinkKeyHeld = async <T>(linkKey: string, body: () => Promise<T>): Promise<T> => {
  let markAcquired!: () => void;
  const acquired = new Promise<void>((resolve) => (markAcquired = resolve));
  let allowRelease!: () => void;
  const released = new Promise<void>((resolve) => (allowRelease = resolve));

  const holding = barrier.sql.begin(async (tx) => {
    await tx.unsafe("select pg_advisory_xact_lock(hashtext($1))", [
      `${LINK_LOCK_NAMESPACE}${linkKey}`,
    ]);
    markAcquired();
    await released;
  });

  await Promise.race([
    acquired,
    holding.then((): never => {
      throw new Error("the barrier transaction ended before it took the link lock");
    }),
  ]);

  try {
    return await body();
  } finally {
    allowRelease();
    await holding.catch(() => undefined);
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

type PlantedDraft = { originalKey: string; registrationKey: string };

// A draft with every field a publish needs, so the link check is the only thing that can refuse it.
const plantCompleteDraft = async (
  houseId: string,
  staffId: string,
  keys: PlantedDraft,
): Promise<string> => {
  const id = randomUUID().slice(0, 8);
  const closeAt = new Date(Date.now() + 14 * DAY_MS);
  const [row] = await control.db
    .insert(schema.competitions)
    .values({
      institutionId: houseId,
      createdByUserId: staffId,
      channel: "staff_repost",
      status: "draft",
      slug: `${MARKER}-${id}`,
      title: `Lomba Balapan ${id}`,
      location: "online",
      organizerDisplayName: "Penyelenggara Balapan",
      sourcePlatform: "instagram",
      sourceAccount: "@balapan",
      sourceTakenOn: "2026-12-01",
      originalPostUrl: `https://${keys.originalKey}`,
      originalPostUrlKey: keys.originalKey,
      registrationUrl: `https://${keys.registrationKey}`,
      registrationUrlKey: keys.registrationKey,
      registrationEndAt: closeAt,
      registrationEndHasTime: true,
    })
    .returning({ id: schema.competitions.id });
  const [category] = await control.db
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
  await control.db
    .insert(schema.competitionCategoryTopics)
    .values({ categoryId: category!.id, topic: "design", position: 0 });
  return row!.id;
};

const CABANG_KEY_PREFIX = `lomba.example/${MARKER}/`;

// A complete draft whose values stand on its one cabang, so only the cabang holds its sign-up key.
const plantMovedDraft = async (
  houseId: string,
  staffId: string,
  cabangKey: string,
): Promise<string> => {
  const competitionId = await plantCompleteDraft(houseId, staffId, {
    originalKey: `instagram.com/p/${randomUUID().slice(0, 8)}`,
    registrationKey: `lomba.example/daftar/${randomUUID().slice(0, 8)}`,
  });
  const registrationUrl = `https://${cabangKey}`;
  await control.db
    .update(schema.competitions)
    .set({ cabangFieldsMovedAt: new Date(), registrationUrl, registrationUrlKey: null })
    .where(eq(schema.competitions.id, competitionId));
  await control.db
    .update(schema.competitionCategories)
    .set({ registrationUrl, registrationUrlKey: cabangKey })
    .where(eq(schema.competitionCategories.competitionId, competitionId));
  return competitionId;
};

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
  const cabangKey = `${CABANG_KEY_PREFIX}%`;
  const rows = await control.sql<{ table_name: string; count: string }[]>`
    select 'competitions' as table_name, count(*) as count from competitions where slug like ${slug}
    union all
    select 'competition_categories', count(*) from competition_categories
      where registration_url_key like ${cabangKey}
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
  barrier = openConnection();
  racerA = openConnection();
  racerB = openConnection();

  // Read before any racer runs: a racer parked on a lock holds its only connection.
  racerAPid = await backendPidOf(racerA);
  racerBPid = await backendPidOf(racerB);
  barrierPid = await backendPidOf(barrier);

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
    await Promise.all([
      control?.sql.end(),
      barrier?.sql.end(),
      racerA?.sql.end(),
      racerB?.sql.end(),
    ]);
  }
});

const statusesOf = async (competitionIds: string[]): Promise<string[]> => {
  const rows = await control.sql<{ status: string }[]>`
    select status from competitions where id in ${control.sql(competitionIds)}`;
  return rows.map((row) => row.status);
};

const refusalCodeOf = (settled: Settled<unknown>): string | null => {
  if (settled.ok) return null;
  return settled.error instanceof RepostError
    ? settled.error.code
    : `unexpected: ${String(settled.error)}`;
};

describe.skipIf(skipWithoutDatabase)("one live repost per link, under real contention", () => {
  it(`leaves one published of two drafts that reach one link through different columns, ${REPEATS} times`, async () => {
    const houseId = await houseWorkspaceId();
    const staffId = await seedStaff();

    for (let repeat = 0; repeat < REPEATS; repeat += 1) {
      const shared = `lomba.example/${randomUUID().slice(0, 8)}`;
      // The first holds the key in its original column, the second in its registration column.
      const firstId = await plantCompleteDraft(houseId, staffId, {
        originalKey: shared,
        registrationKey: `lomba.example/daftar/${randomUUID().slice(0, 8)}`,
      });
      const secondId = await plantCompleteDraft(houseId, staffId, {
        originalKey: `instagram.com/p/${randomUUID().slice(0, 8)}`,
        registrationKey: shared,
      });

      const settled = await withLinkKeyHeld(shared, async () => {
        const first = settle(publishStaffRepost(staffId, firstId, racerA.db as never));
        const second = settle(publishStaffRepost(staffId, secondId, racerB.db as never));
        await awaitBlockedBy(racerAPid, barrierPid, "the first publish");
        await awaitBlockedBy(racerBPid, barrierPid, "the second publish");
        return [first, second];
      }).then((racers) => Promise.all(racers));

      const statuses = await statusesOf([firstId, secondId]);
      expect(statuses.filter((status) => status === "published")).toHaveLength(1);
      expect(statuses.filter((status) => status === "draft")).toHaveLength(1);
      expect(settled.filter((outcome) => outcome.ok)).toHaveLength(1);
      const refusals = settled.map(refusalCodeOf).filter((code) => code !== null);
      expect(refusals).toEqual(["repost_link_exists"]);
      await purgeMarkedListings();
    }
  }, 120_000);

  it(`lets one of two publishes of the same link win and refuses the other, ${REPEATS} times`, async () => {
    const houseId = await houseWorkspaceId();
    const staffId = await seedStaff();

    for (let repeat = 0; repeat < REPEATS; repeat += 1) {
      const suffix = randomUUID().slice(0, 8);
      const key = `instagram.com/p/${suffix}`;
      const firstId = await plantCompleteDraft(houseId, staffId, {
        originalKey: key,
        registrationKey: `lomba.example/daftar/${randomUUID().slice(0, 8)}`,
      });
      const secondId = await plantCompleteDraft(houseId, staffId, {
        originalKey: key,
        registrationKey: `lomba.example/daftar/${randomUUID().slice(0, 8)}`,
      });

      const settled = await withLinkKeyHeld(key, async () => {
        const first = settle(publishStaffRepost(staffId, firstId, racerA.db as never));
        const second = settle(publishStaffRepost(staffId, secondId, racerB.db as never));
        await awaitBlockedBy(racerAPid, barrierPid, "the first publish");
        await awaitBlockedBy(racerBPid, barrierPid, "the second publish");
        return [first, second];
      }).then((racers) => Promise.all(racers));

      const holders = await control.sql<{ id: string }[]>`
          select id from competitions
          where original_post_url_key = ${key} and status = 'published'`;
      expect(holders).toHaveLength(1);
      expect(settled.filter((outcome) => outcome.ok)).toHaveLength(1);
      expect(settled.map(refusalCodeOf).filter((code) => code !== null)).toEqual([
        "repost_link_exists",
      ]);
      await purgeMarkedListings();
    }
  }, 120_000);

  it(`lets one of two publishes of the same cabang link win and refuses the other, ${REPEATS} times`, async () => {
    const houseId = await houseWorkspaceId();
    const staffId = await seedStaff();

    for (let repeat = 0; repeat < REPEATS; repeat += 1) {
      const key = `${CABANG_KEY_PREFIX}${randomUUID().slice(0, 8)}`;
      const firstId = await plantMovedDraft(houseId, staffId, key);
      const secondId = await plantMovedDraft(houseId, staffId, key);

      const settled = await withLinkKeyHeld(key, async () => {
        const first = settle(publishStaffRepost(staffId, firstId, racerA.db as never));
        const second = settle(publishStaffRepost(staffId, secondId, racerB.db as never));
        await awaitBlockedBy(racerAPid, barrierPid, "the first publish");
        await awaitBlockedBy(racerBPid, barrierPid, "the second publish");
        return [first, second];
      }).then((racers) => Promise.all(racers));

      const statuses = await statusesOf([firstId, secondId]);
      expect(statuses.filter((status) => status === "published")).toHaveLength(1);
      expect(settled.filter((outcome) => outcome.ok)).toHaveLength(1);
      expect(settled.map(refusalCodeOf).filter((code) => code !== null)).toEqual([
        "repost_link_exists",
      ]);
      await purgeMarkedListings();
    }
  }, 120_000);
});
