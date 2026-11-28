// @vitest-environment node
//
// THE LOCK AND PIN PROOFS OF THE FREEZE AND THE LIFT, UNDER REAL CONTENTION.
//
// `competition-freeze-db.integration.test.ts` wraps every test in a transaction it rolls back, and one
// connection cannot wait on itself, so it cannot show that the freeze and the lift queue behind the
// participation lock, that a queued one holds no lock on the competition row, that a lift clears
// only the freeze it read, or that the organizer's unpublish reads a freeze that committed while it
// waited for the lock. This file COMMITS, on four connections: a control that seeds and reads, a
// barrier that holds a lock, and two racers. Each racer is confirmed PARKED behind the barrier by
// polling `pg_blocking_pids`, never by a timer, before the barrier is released. Everything it writes
// carries MARKER and is deleted again, and what survived is asserted.
//
// The accounts, the workspace and the competition are planted directly, because a committed fixture
// cannot go through the rolled-back services. The reports and the freezes go through
// createCompetitionReport and freezeCompetition, and the freeze or lift under test runs on a racer.

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

// This process has no queue, so the enqueues the freeze, the lift and the unpublish make are replaced.
vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueCompetitionSearchSync: vi.fn(async () => ({})),
  enqueueCompetitionFreezeNotice: vi.fn(async () => ({})),
  enqueueCompetitionCancelled: vi.fn(async () => ({})),
}));
import * as schema from "@/server/db/schema";
import { CompetitionFreezeError } from "@/server/competitions/competition-freeze-core";
import {
  freezeCompetition,
  liftCompetitionFreeze,
} from "@/server/competitions/competition-freeze-service";
import { CompetitionError } from "@/server/competitions/competition-core";
import { unpublishCompetition } from "@/server/competitions/competition-service";
import { createCompetitionReport } from "@/server/competitions/competition-report-service";

// Every row this file creates carries this marker in a slug or a username. The sweep at `beforeAll`
// removes what a killed run left behind, and the same sweep runs after each test and at the end.
const MARKER = "freezerace";

const DAY_MS = 24 * 60 * 60 * 1000;
const GUIDELINE_ITEM = "tanpa-kata-sandi";
const FREEZE_NOTE = "Diminta transfer di luar rekening yang tertulis.";
const LIFT_NOTE = "Tidak terbukti.";
const REPORT_INPUT = { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" };
const LIFTED_EVENT = "platform_ops_competition_freeze_lifted";

const BARRIER_TIMEOUT_MS = 5_000;
const BARRIER_POLL_MS = 5;

type Connection = {
  label: string;
  sql: postgres.Sql;
  db: ReturnType<typeof drizzle<typeof schema>>;
};

const openConnection = (label: string): Connection => {
  const sql = postgres(TEST_DATABASE_URL!, {
    // One connection per racer, and never recycled: the barrier reads the wait graph against the pid
    // of the backend each racer's queries land on.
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

// Holds the participation advisory lock of one competition on the barrier connection, and always
// gives it back. The body also receives the holder's transaction, for the test that writes the
// competition row while the lock is held. Racers launched through `track` are awaited in the same
// `finally`, so none wakes up during teardown and commits into the middle of the purge. The key is
// rebuilt here so a namespace change on one side only shows up as a test that stops blocking.
const withParticipationLockHeld = async <T>(
  competitionId: string,
  body: (track: TrackRacer, holder: postgres.TransactionSql) => Promise<T>,
): Promise<T> => {
  const lockKey = `competition_participation:${competitionId}`;

  let markAcquired!: (holder: postgres.TransactionSql) => void;
  const acquired = new Promise<postgres.TransactionSql>((resolve) => (markAcquired = resolve));
  let allowRelease!: () => void;
  const released = new Promise<void>((resolve) => (allowRelease = resolve));

  const holding = barrier.sql.begin(async (tx) => {
    await tx.unsafe("select pg_advisory_xact_lock(hashtext($1))", [lockKey]);
    markAcquired(tx);
    await released;
  });

  const holder = await Promise.race([
    acquired,
    holding.then((): never => {
      throw new Error("the barrier transaction ended before it took the participation lock");
    }),
  ]);

  const inFlight: Promise<unknown>[] = [];
  const track: TrackRacer = (work) => {
    const settled = settle(work);
    inFlight.push(settled);
    return settled;
  };

  try {
    return await body(track, holder);
  } finally {
    allowRelease();
    await holding.catch(() => undefined);
    await Promise.all(inFlight);
  }
};

// Holds one competition row changed and uncommitted for the duration of `body`, then commits it. A
// racer's plain read still sees the row as it was, and a racer's write queues on the row lock until
// the change commits.
const withCompetitionChangeHeld = async <T>(
  competitionId: string,
  assignments: string,
  body: (track: TrackRacer) => Promise<T>,
): Promise<T> => {
  let markAcquired!: () => void;
  const acquired = new Promise<void>((resolve) => (markAcquired = resolve));
  let allowRelease!: () => void;
  const released = new Promise<void>((resolve) => (allowRelease = resolve));

  const holding = barrier.sql.begin(async (tx) => {
    await tx.unsafe(`update competitions set ${assignments}, updated_at = now() where id = $1`, [
      competitionId,
    ]);
    markAcquired();
    await released;
  });

  await Promise.race([
    acquired,
    holding.then(() => {
      throw new Error("the barrier transaction ended before it changed the competition row");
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
  institutionId: string;
  competitionId: string;
  staffId: string;
  reportId: string;
};

let seedCounter = 0;

// Seeds a published competition, a platform_ops account and one open report, and COMMITS them. The
// workspace, the competition and the accounts are planted, because no committed path builds them.
// The report goes through createCompetitionReport.
const seedCommittedFixture = async (): Promise<Fixture> => {
  const id = `${Date.now()}_${seedCounter++}`;
  const now = Date.now();

  const [institution] = await control.db
    .insert(schema.institutions)
    .values({
      slug: `${MARKER}-inst-${id}`,
      institutionType: "company",
      displayName: `Race ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: schema.institutions.id });

  const [competition] = await control.db
    .insert(schema.competitions)
    .values({
      institutionId: institution!.id,
      slug: `${MARKER}-comp-${id}`,
      title: `Race ${id}`,
      status: "published",
      mode: "individual",
      registrationStartAt: new Date(now - DAY_MS),
      registrationEndAt: new Date(now + 30 * DAY_MS),
      eventStartAt: new Date(now + 60 * DAY_MS),
    })
    .returning({ id: schema.competitions.id });

  const [staff] = await control.db
    .insert(schema.users)
    .values({
      email: `${MARKER}_staff_${id}@example.test`,
      username: `${MARKER}_staff_${id}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });

  const [reporter] = await control.db
    .insert(schema.users)
    .values({
      email: `${MARKER}_reporter_${id}@example.test`,
      username: `${MARKER}_reporter_${id}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });

  const report = await createCompetitionReport(
    reporter!.id,
    competition!.id,
    REPORT_INPUT,
    control.db as never,
  );

  return {
    institutionId: institution!.id,
    competitionId: competition!.id,
    staffId: staff!.id,
    reportId: report.id,
  };
};

// The owner account and its active owner membership are planted, because no committed path builds
// them: the unpublish under test checks the caller's membership before it takes the lock.
const plantOwnerOf = async (fixture: Fixture): Promise<string> => {
  const id = `${Date.now()}_${seedCounter++}`;

  const [owner] = await control.db
    .insert(schema.users)
    .values({
      email: `${MARKER}_owner_${id}@example.test`,
      username: `${MARKER}_owner_${id}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });

  await control.db.insert(schema.institutionMemberships).values({
    institutionId: fixture.institutionId,
    userId: owner!.id,
    membershipRole: "institution_owner",
    status: "active",
  });

  return owner!.id;
};

const statusOf = async (competitionId: string): Promise<string> => {
  const rows = await control.sql<{ status: string }[]>`
    select status from competitions where id = ${competitionId}`;
  return rows[0]!.status;
};

const freezeOn = (connection: Connection, fixture: Fixture, now?: Date) =>
  freezeCompetition(
    fixture.staffId,
    fixture.competitionId,
    { reportIds: [fixture.reportId], guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
    connection.db as never,
    now,
  );

const liftOn = (connection: Connection, fixture: Fixture) =>
  liftCompetitionFreeze(
    fixture.staffId,
    fixture.competitionId,
    { note: LIFT_NOTE },
    connection.db as never,
  );

const frozenAtOf = async (competitionId: string): Promise<Date | null> => {
  const rows = await control.sql<{ frozen_at: string | null }[]>`
    select frozen_at from competitions where id = ${competitionId}`;
  const frozenAt = rows[0]!.frozen_at;
  return frozenAt === null ? null : new Date(frozenAt);
};

const liftAuditCount = async (fixture: Fixture): Promise<number> => {
  const rows = await control.sql<{ count: string }[]>`
    select count(*) as count from platform_ops_audit_logs
    where target_institution_id = ${fixture.institutionId}
      and event_type = ${LIFTED_EVENT}
      and metadata->>'competitionId' = ${fixture.competitionId}`;
  return Number(rows[0]!.count);
};

// Deletes every row any run of this file has ever created, matched by marker rather than by id, so
// it also removes what a crashed run left behind. Ordered by foreign key.
const purgeMarkedRows = async (): Promise<void> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;

  await control.sql`
    delete from competition_reports where competition_id in
      (select id from competitions where slug like ${slug})`;
  await control.sql`
    delete from platform_ops_audit_logs where target_institution_id in
      (select id from institutions where slug like ${slug})`;
  await control.sql`
    delete from institution_memberships where institution_id in
      (select id from institutions where slug like ${slug})`;
  await control.sql`delete from competitions where slug like ${slug}`;
  await control.sql`delete from institutions where slug like ${slug}`;
  await control.sql`delete from users where username like ${username}`;
};

// What survived the purge, counted per table so a failure names which one leaked.
const countMarkedSurvivors = async (): Promise<Record<string, number>> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;

  const rows = await control.sql<{ table_name: string; count: string }[]>`
    select 'competitions' as table_name, count(*) as count from competitions where slug like ${slug}
    union all
    select 'institutions', count(*) from institutions where slug like ${slug}
    union all
    select 'users', count(*) from users where username like ${username}
    union all
    select 'competition_reports', count(*) from competition_reports r
      join competitions c on c.id = r.competition_id where c.slug like ${slug}
    union all
    select 'platform_ops_audit_logs', count(*) from platform_ops_audit_logs a
      join institutions i on i.id = a.target_institution_id where i.slug like ${slug}
    union all
    select 'institution_memberships', count(*) from institution_memberships m
      join institutions i on i.id = m.institution_id where i.slug like ${slug}`;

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

describe.skipIf(skipWithoutDatabase)("the freeze and the lift, under real contention", () => {
  it("the freeze and the lift wait for the participation lock", async () => {
    const freezeFixture = await seedCommittedFixture();
    const freezeRun = await withParticipationLockHeld(
      freezeFixture.competitionId,
      async (track) => {
        const settled = track(freezeOn(racer, freezeFixture));
        await awaitBlockedBy(racerPid, barrierPid, "the freeze");
        return { settled };
      },
    );

    expect((await freezeRun.settled).ok).toBe(true);
    expect(await frozenAtOf(freezeFixture.competitionId)).not.toBeNull();

    const liftFixture = await seedCommittedFixture();
    await freezeOn(control, liftFixture);
    const liftRun = await withParticipationLockHeld(liftFixture.competitionId, async (track) => {
      const settled = track(liftOn(racer, liftFixture));
      await awaitBlockedBy(racerPid, barrierPid, "the lift");
      return { settled };
    });

    expect((await liftRun.settled).ok).toBe(true);
    expect(await frozenAtOf(liftFixture.competitionId)).toBeNull();
  }, 60_000);

  // The holder's UPDATE stands in for the competition writes that run under the participation lock,
  // such as the fee write and the unpublish. A freeze or a lift that took the competition row before
  // it took the lock would make the holder wait on the racer, and the holder's lock_timeout would end
  // the wait with an error.
  it("a waiting freeze or lift holds no lock on the competition row", async () => {
    const freezeFixture = await seedCommittedFixture();
    const freezeRun = await withParticipationLockHeld(
      freezeFixture.competitionId,
      async (track, holder) => {
        const settled = track(freezeOn(racer, freezeFixture));
        await awaitBlockedBy(racerPid, barrierPid, "the freeze");

        await holder.unsafe("set local lock_timeout = '2s'");
        await holder.unsafe("update competitions set updated_at = updated_at where id = $1", [
          freezeFixture.competitionId,
        ]);
        return { settled };
      },
    );

    expect((await freezeRun.settled).ok).toBe(true);

    const liftFixture = await seedCommittedFixture();
    await freezeOn(control, liftFixture);
    const liftRun = await withParticipationLockHeld(
      liftFixture.competitionId,
      async (track, holder) => {
        const settled = track(liftOn(racer, liftFixture));
        await awaitBlockedBy(racerPid, barrierPid, "the lift");

        await holder.unsafe("set local lock_timeout = '2s'");
        await holder.unsafe("update competitions set updated_at = updated_at where id = $1", [
          liftFixture.competitionId,
        ]);
        return { settled };
      },
    );

    expect((await liftRun.settled).ok).toBe(true);
  }, 60_000);

  // Planted: a concurrent write of frozen_at. No production path reaches the pin, because every
  // freeze, lift and fraud cancellation reads under the participation lock the lift holds.
  it("a lift clears only the freeze it read", async () => {
    const fixture = await seedCommittedFixture();
    const frozenAt = new Date(Date.now() + 60 * 60 * 1000);
    await freezeOn(control, fixture, frozenAt);
    const laterFrozenAt = new Date(frozenAt.getTime() + DAY_MS);

    const run = await withCompetitionChangeHeld(
      fixture.competitionId,
      `frozen_at = '${laterFrozenAt.toISOString()}'::timestamptz`,
      async (track) => {
        const settled = track(liftOn(racer, fixture));
        await awaitBlockedBy(racerPid, barrierPid, "the lift's compare-and-set");
        return { settled };
      },
    );

    const outcome = await run.settled;
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toBeInstanceOf(CompetitionFreezeError);
    expect(outcome.error).toMatchObject({ code: "competition_not_frozen", status: 409 });
    expect(await frozenAtOf(fixture.competitionId)).toEqual(laterFrozenAt);
    expect(await liftAuditCount(fixture)).toBe(0);
  }, 60_000);

  // Planted: the freeze is written by the barrier's own transaction while it holds the participation
  // lock. It stands in for freezeCompetition, which writes the same columns under the same lock, so
  // the unpublish queued behind the barrier is the one granted the lock after the freeze committed.
  it("an unpublish that waits for the lock sees a freeze that commits meanwhile", async () => {
    const fixture = await seedCommittedFixture();
    const ownerId = await plantOwnerOf(fixture);

    const run = await withParticipationLockHeld(fixture.competitionId, async (track, holder) => {
      const settled = track(
        unpublishCompetition(ownerId, fixture.competitionId, racer.db as never),
      );
      await awaitBlockedBy(racerPid, barrierPid, "the unpublish");

      await holder.unsafe(
        "update competitions set frozen_at = now(), frozen_reason = $1, updated_at = now() where id = $2",
        [FREEZE_NOTE, fixture.competitionId],
      );
      return { settled };
    });

    expect(await statusOf(fixture.competitionId)).toBe("published");
    const outcome = await run.settled;
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toBeInstanceOf(CompetitionError);
    expect(outcome.error).toMatchObject({ code: "competition_frozen", httpStatus: 409 });
  }, 60_000);
});
