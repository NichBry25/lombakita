// @vitest-environment node
//
// THE FOR KEY SHARE LOCKS OF THE REGISTRATION LINK AND THE SEEN MARK, UNDER REAL CONTENTION.
//
// `registration-activity-db.integration.test.ts` wraps every test in a transaction it rolls back, and
// one connection cannot wait on itself, so it cannot show what happens when the registration a notice
// points at is deleted while the notice is being written. This file COMMITS, on three connections: a
// control that plants and reads, a barrier that deletes a registration and holds that delete
// uncommitted, and a racer that makes the production call. The racer is confirmed PARKED behind the
// barrier by polling `pg_blocking_pids`, never by a timer, before the barrier commits. Everything it
// writes carries MARKER and is deleted again, and what survived is asserted.
//
// The accounts, the workspace, the competition, the cabang and the registrations are planted
// directly, because a committed fixture cannot go through the rolled-back services. The notice and
// the seen mark under test are written through writeNotification and markOwnRegistrationSeen on the
// racer.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import { markOwnRegistrationSeen } from "@/server/candidate-registrations/registration-seen-service";
import { writeNotification } from "@/server/notifications/notification-service";

// Every row this file creates carries this marker in a slug or a username. The sweep at `beforeAll`
// removes what a killed run left behind, and the same sweep runs after each test and at the end.
const MARKER = "linkrace";

const BARRIER_TIMEOUT_MS = 5_000;
const BARRIER_POLL_MS = 5;

type Connection = {
  label: string;
  sql: postgres.Sql;
  db: ReturnType<typeof drizzle<typeof schema>>;
};

const openConnection = (label: string): Connection => {
  const sql = postgres(TEST_DATABASE_URL!, {
    // One connection per participant, and never recycled: the barrier reads the wait graph against
    // the pid of the backend each connection's queries land on.
    max: 1,
    idle_timeout: 0,
  });

  return { label, sql, db: drizzle(sql, { schema }) };
};

let control: Connection;
let barrier: Connection;
let racer: Connection;
let racerPid: number;
let barrierPid: number;

const backendPidOf = async (connection: Connection): Promise<number> => {
  const rows = await connection.sql<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return Number(rows[0]!.pid);
};

// Everything `waiterPid` is waiting on, transitively, because Postgres queues a second waiter behind
// the first rather than behind the holder.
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

// The barrier. It polls a condition with a deadline, so a missing lock is a named failure and not a
// hang. A longer deadline would wait longer for a block that is never going to happen.
const awaitBlockedBy = async (
  waiterPid: number,
  holderPid: number,
  what: string,
): Promise<void> => {
  const deadline = Date.now() + BARRIER_TIMEOUT_MS;
  let lastSeen: number[] = [];

  while (Date.now() < deadline) {
    lastSeen = await transitiveBlockersOf(waiterPid);

    if (lastSeen.includes(holderPid)) return;

    await new Promise((resolve) => setTimeout(resolve, BARRIER_POLL_MS));
  }

  throw new Error(
    `${what} never queued behind the lock this test holds. The transitive blockers of ` +
      `${waiterPid} were last [${lastSeen.join(", ")}] and never included the holder ${holderPid}. ` +
      `This is the guard-removal signal, not a flake.`,
  );
};

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

// Starts a racer immediately and captures its outcome, so a rejection is data rather than noise.
const settle = <T>(work: Promise<T>): Promise<Settled<T>> =>
  work.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );

type TrackRacer = <T>(work: Promise<T>) => Promise<Settled<T>>;

// Deletes one registration on the barrier connection and holds that delete uncommitted for the
// duration of `body`, then commits it. A racer that locks the row queues behind the delete and, once
// it commits, finds the row gone. Racers launched through `track` are awaited in the same `finally`,
// so none wakes up during teardown and commits into the middle of the purge.
const withRegistrationDeleteHeld = async <T>(
  registrationId: string,
  body: (track: TrackRacer) => Promise<T>,
): Promise<T> => {
  let markAcquired!: () => void;
  const acquired = new Promise<void>((resolve) => (markAcquired = resolve));
  let allowRelease!: () => void;
  const released = new Promise<void>((resolve) => (allowRelease = resolve));

  const holding = barrier.sql.begin(async (tx) => {
    await tx.unsafe("delete from competition_registrations where id = $1", [registrationId]);
    markAcquired();
    await released;
  });

  await Promise.race([
    acquired,
    holding.then(() => {
      throw new Error("the barrier transaction ended before it deleted the registration");
    }),
  ]);

  const inFlight: Promise<unknown>[] = [];
  const track: TrackRacer = (work) => {
    const settled = settle(work);
    inFlight.push(settled);
    return settled;
  };

  try {
    return await body(track);
  } finally {
    allowRelease();
    await holding.catch(() => undefined);
    await Promise.all(inFlight);
  }
};

type Fixture = {
  userA: string;
  userB: string;
  registrationA: string;
  registrationB: string;
};

let seedCounter = 0;

// Plants two accounts and one registration each in one cabang of one competition, and COMMITS them.
const plantCommittedFixture = async (): Promise<Fixture> => {
  const id = `${Date.now()}_${seedCounter++}`;
  const userA = randomUUID();
  const userB = randomUUID();

  const [institution] = await control.sql<{ id: string }[]>`
    insert into institutions (slug, institution_type, display_name)
    values (${`${MARKER}-inst-${id}`}, 'company', ${`Link Race ${id}`})
    returning id`;
  const [competition] = await control.sql<{ id: string }[]>`
    insert into competitions (institution_id, slug, title, status)
    values (${institution!.id}, ${`${MARKER}-comp-${id}`}, ${`Link Race ${id}`}, 'draft')
    returning id`;
  const [cabang] = await control.sql<{ id: string }[]>`
    insert into competition_categories (competition_id, position, title)
    values (${competition!.id}, 0, 'Cabang Link Race')
    returning id`;

  await control.sql`
    insert into users (id, email, username, candidate_verified_at)
    values
      (${userA}, ${`${MARKER}_a_${id}@example.test`}, ${`${MARKER}_a_${id}`}, now()),
      (${userB}, ${`${MARKER}_b_${id}@example.test`}, ${`${MARKER}_b_${id}`}, now())`;

  const [registrationA] = await control.sql<{ id: string }[]>`
    insert into competition_registrations (competition_id, category_id, student_id)
    values (${competition!.id}, ${cabang!.id}, ${userA})
    returning id`;
  const [registrationB] = await control.sql<{ id: string }[]>`
    insert into competition_registrations (competition_id, category_id, student_id)
    values (${competition!.id}, ${cabang!.id}, ${userB})
    returning id`;

  return { userA, userB, registrationA: registrationA!.id, registrationB: registrationB!.id };
};

const registrationLinksOf = async (userId: string): Promise<(string | null)[]> => {
  const rows = await control.sql<{ registration_id: string | null }[]>`
    select registration_id from notifications where user_id = ${userId}`;
  return rows.map((row) => row.registration_id);
};

const seenMarkCountOf = async (userId: string): Promise<number> => {
  const rows = await control.sql<{ count: string }[]>`
    select count(*) as count from registration_seen_marks where user_id = ${userId}`;
  return Number(rows[0]!.count);
};

// Deletes every row any run of this file has ever created, matched by marker rather than by id, so
// it also removes what a crashed run left behind. Ordered by foreign key.
const purgeMarkedRows = async (): Promise<void> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;

  await control.sql`
    delete from notifications where user_id in (select id from users where username like ${username})`;
  await control.sql`
    delete from registration_seen_marks where user_id in
      (select id from users where username like ${username})`;
  await control.sql`
    delete from competition_registrations where competition_id in
      (select id from competitions where slug like ${slug})`;
  await control.sql`
    delete from competition_categories where competition_id in
      (select id from competitions where slug like ${slug})`;
  await control.sql`delete from competitions where slug like ${slug}`;
  await control.sql`delete from institutions where slug like ${slug}`;
  await control.sql`delete from users where username like ${username}`;
};

// What survived the purge, counted per table so a failure names which one leaked.
const countMarkedSurvivors = async (): Promise<Record<string, number>> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;

  const rows = await control.sql<{ table_name: string; count: string }[]>`
    select 'notifications' as table_name, count(*) as count from notifications n
      join users u on u.id = n.user_id where u.username like ${username}
    union all
    select 'registration_seen_marks', count(*) from registration_seen_marks m
      join users u on u.id = m.user_id where u.username like ${username}
    union all
    select 'competition_registrations', count(*) from competition_registrations r
      join competitions c on c.id = r.competition_id where c.slug like ${slug}
    union all
    select 'competition_categories', count(*) from competition_categories k
      join competitions c on c.id = k.competition_id where c.slug like ${slug}
    union all
    select 'competitions', count(*) from competitions where slug like ${slug}
    union all
    select 'institutions', count(*) from institutions where slug like ${slug}
    union all
    select 'users', count(*) from users where username like ${username}`;

  return Object.fromEntries(rows.map((row) => [row.table_name, Number(row.count)]));
};

const purgeOnSignal = () => {
  void purgeMarkedRows().catch(() => undefined);
};

beforeAll(async () => {
  if (skipWithoutDatabase) return;

  control = openConnection("control");
  barrier = openConnection("barrier");
  racer = openConnection("racer");

  // Read before any racer runs: a racer parked on a lock holds its only connection, so it cannot
  // answer a pid query while it waits.
  racerPid = await backendPidOf(racer);
  barrierPid = await backendPidOf(barrier);

  // A teardown that waits on a stray lock hangs with no message, so its wait is bounded. The racer
  // deliberately has no such timeout: waiting on the barrier is its whole job.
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
    await Promise.all([control?.sql.end(), barrier?.sql.end(), racer?.sql.end()]);
  }
});

describe.skipIf(skipWithoutDatabase)(
  "the registration link and the seen mark, under real contention",
  () => {
    it("a notice whose own registration is deleted mid-insert is written unlinked", async () => {
      const fixture = await plantCommittedFixture();

      const run = await withRegistrationDeleteHeld(fixture.registrationA, async (track) => {
        const settled = track(
          writeNotification(
            racer.db as never,
            fixture.userA,
            "competition_cancelled",
            "Kompetisi dibatalkan",
            "Isi",
            { kind: "registration", registrationId: fixture.registrationA },
          ),
        );
        await awaitBlockedBy(
          racerPid,
          barrierPid,
          "the notice write linked to its own registration",
        );
        return { settled };
      });

      const outcome = await run.settled;

      if (!outcome.ok) throw outcome.error;
      expect(outcome).toMatchObject({ ok: true });
      expect(await registrationLinksOf(fixture.userA)).toEqual([null]);
    });

    it("a notice in a cabang whose own registration is deleted mid-insert is written unlinked", async () => {
      const fixture = await plantCommittedFixture();

      const run = await withRegistrationDeleteHeld(fixture.registrationA, async (track) => {
        const settled = track(
          writeNotification(
            racer.db as never,
            fixture.userA,
            "result_published",
            "Hasil diumumkan",
            "Isi",
            { kind: "same_cabang_as_registration", registrationId: fixture.registrationB },
          ),
        );
        await awaitBlockedBy(racerPid, barrierPid, "the notice write linked to the cabang's row");
        return { settled };
      });

      const outcome = await run.settled;

      if (!outcome.ok) throw outcome.error;
      expect(outcome).toMatchObject({ ok: true });
      expect(await registrationLinksOf(fixture.userA)).toEqual([null]);
    });

    it("a seen mark whose registration is deleted mid-insert writes nothing", async () => {
      const fixture = await plantCommittedFixture();

      const run = await withRegistrationDeleteHeld(fixture.registrationA, async (track) => {
        const settled = track(
          markOwnRegistrationSeen(fixture.registrationA, fixture.userA, racer.db as never),
        );
        await awaitBlockedBy(racerPid, barrierPid, "the seen mark write");
        return { settled };
      });

      const outcome = await run.settled;

      if (!outcome.ok) throw outcome.error;
      expect(outcome).toMatchObject({ ok: true });
      expect(await seenMarkCountOf(fixture.userA)).toBe(0);
    });
  },
);
