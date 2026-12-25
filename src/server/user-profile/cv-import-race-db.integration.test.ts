// @vitest-environment node
//
// Two CV imports of one account at once, on separate connections. A rolled-back test cannot show two
// requests contending, so this file COMMITS, and deletes what it wrote.
//
// BARRIERED, NOT SLEEP-TIMED. A third connection holds the row of the account's one old experience, so
// neither import can finish its first delete. Each import is confirmed queued behind that connection
// by reading `pg_blocking_pids`, and only then is the barrier released. The barrier is that row and
// not the account row, so the imports queue whether or not they lock the account, and the assertion
// on the entries is what tells the two apart.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { importCvSections } from "@/server/user-profile/cv-import-service";

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));

// Every account this file creates carries this marker in its username, so the sweep also removes what
// a run that was killed left behind. Its profile rows go with it.
const MARKER = "cvimportrace";

const BARRIER_TIMEOUT_MS = 5_000;
const BARRIER_POLL_MS = 5;

type Connection = { sql: postgres.Sql; db: ReturnType<typeof drizzle<typeof schema>> };

// One connection per racer, and never recycled: the wait graph is read against its backend pid.
const openConnection = (): Connection => {
  const sql = postgres(TEST_DATABASE_URL!, { max: 1, idle_timeout: 0 });
  return { sql, db: drizzle(sql, { schema }) };
};

let control: Connection;
let barrier: Connection;
let racerOne: Connection;
let racerTwo: Connection;

const backendPidOf = async (connection: Connection): Promise<number> => {
  const rows = await connection.sql<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return Number(rows[0]!.pid);
};

// Transitive: Postgres queues the second waiter behind the first, not behind the holder.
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

const awaitBlockedBy = async (waiterPid: number, holderPid: number): Promise<void> => {
  const deadline = Date.now() + BARRIER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const blockers = await transitiveBlockersOf(waiterPid);
    if (blockers.includes(holderPid)) return;
    await new Promise((resolve) => setTimeout(resolve, BARRIER_POLL_MS));
  }
  throw new Error(`Backend ${waiterPid} never queued behind the barrier ${holderPid}`);
};

const purgeMarkedRows = async (): Promise<void> => {
  await control.sql`delete from users where username like ${`${MARKER}-%`}`;
};

const countMarkedSurvivors = async (): Promise<Record<string, number>> => {
  const username = `${MARKER}-%`;
  const rows = await control.sql<{ table_name: string; count: string }[]>`
    select 'profile_experiences' as table_name, count(*) as count
      from profile_experiences e join users u on u.id = e.user_id where u.username like ${username}
    union all
    select 'users', count(*) from users where username like ${username}`;
  return Object.fromEntries(rows.map((row) => [row.table_name, Number(row.count)]));
};

const purgeOnSignal = () => {
  void purgeMarkedRows().catch(() => undefined);
};

beforeAll(async () => {
  if (skipWithoutDatabase) return;

  control = openConnection();
  barrier = openConnection();
  racerOne = openConnection();
  racerTwo = openConnection();
  // A teardown that waits on a stray lock would hang with no message. The racers have no such limit,
  // because waiting on the barrier is their whole job.
  await control.sql.unsafe("set lock_timeout = '10s'");
  await purgeMarkedRows();

  process.on("SIGINT", purgeOnSignal);
  process.on("SIGTERM", purgeOnSignal);
});

afterAll(async () => {
  if (skipWithoutDatabase) return;

  process.off("SIGINT", purgeOnSignal);
  process.off("SIGTERM", purgeOnSignal);
  await Promise.all([
    control?.sql.end(),
    barrier?.sql.end(),
    racerOne?.sql.end(),
    racerTwo?.sql.end(),
  ]);
});

const seedAccountWithOneExperience = async (): Promise<{ userId: string; rowId: string }> => {
  const username = `${MARKER}-${crypto.randomUUID()}`;
  const [account] = await control.db
    .insert(schema.users)
    .values({
      email: `${username}@example.test`,
      username,
      name: "Siti Aminah",
      role: "candidate",
      candidateVerifiedAt: new Date(),
      emailVerified: new Date(),
    })
    .returning({ id: schema.users.id });
  const [experience] = await control.db
    .insert(schema.profileExperiences)
    .values({ userId: account!.id, title: "Pengalaman Lama", organizationName: "Org Lama" })
    .returning({ id: schema.profileExperiences.id });
  return { userId: account!.id, rowId: experience!.id };
};

// Holds the experience row on the barrier connection while `body` runs, then waits for every import
// it started.
const withExperienceRowHeld = async (
  rowId: string,
  body: (track: (work: Promise<void>) => void) => Promise<void>,
): Promise<PromiseSettledResult<void>[]> => {
  let markAcquired!: () => void;
  const acquired = new Promise<void>((resolve) => (markAcquired = resolve));
  let allowRelease!: () => void;
  const released = new Promise<void>((resolve) => (allowRelease = resolve));

  const holding = barrier.sql.begin(async (tx) => {
    await tx.unsafe("select id from profile_experiences where id = $1 for update", [rowId]);
    markAcquired();
    await released;
  });
  await Promise.race([acquired, holding]);

  const started: Promise<void>[] = [];
  let outcomes: PromiseSettledResult<void>[] = [];
  try {
    await body((work) => {
      work.catch(() => undefined);
      started.push(work);
    });
  } finally {
    allowRelease();
    await holding.catch(() => undefined);
    outcomes = await Promise.allSettled(started);
  }
  return outcomes;
};

const CV_PAYLOAD = {
  experiences: [{ title: "Pengalaman CV Satu" }, { title: "Pengalaman CV Dua" }],
};

describe.skipIf(skipWithoutDatabase)("two CV imports of one account at once", () => {
  it("leave the entries of one import, once each", async () => {
    try {
      const { userId, rowId } = await seedAccountWithOneExperience();
      const [barrierPid, onePid, twoPid] = await Promise.all([
        backendPidOf(barrier),
        backendPidOf(racerOne),
        backendPidOf(racerTwo),
      ]);

      const outcomes = await withExperienceRowHeld(rowId, async (track) => {
        track(importCvSections(userId, CV_PAYLOAD, racerOne.db as never));
        await awaitBlockedBy(onePid, barrierPid);
        track(importCvSections(userId, CV_PAYLOAD, racerTwo.db as never));
        await awaitBlockedBy(twoPid, barrierPid);
      });

      const experiences = await control.db
        .select({ title: schema.profileExperiences.title })
        .from(schema.profileExperiences)
        .where(eq(schema.profileExperiences.userId, userId));
      expect(experiences.map((row) => row.title).sort()).toEqual([
        "Pengalaman CV Dua",
        "Pengalaman CV Satu",
      ]);
      expect(outcomes.map((outcome) => outcome.status)).toEqual(["fulfilled", "fulfilled"]);
    } finally {
      await purgeMarkedRows();
      expect(await countMarkedSurvivors()).toEqual({ profile_experiences: 0, users: 0 });
    }
  });
});
