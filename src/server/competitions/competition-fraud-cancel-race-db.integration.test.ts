// @vitest-environment node
//
// THE LOCK AND ROW PROOFS OF THE FRAUD CANCELLATION, UNDER REAL CONTENTION.
//
// `competition-fraud-cancel-db.integration.test.ts` wraps every test in a transaction it rolls back,
// and one connection cannot wait on itself, so it cannot show that the fraud cancellation queues
// behind the participation lock of every competition of the workspace, takes those locks in one
// ascending order and writes nothing before them, that the cascade leaves a freeze that landed first
// as it is, that a workspace that gains a competition while the locks are taken is refused for a
// retry, or that the cancellation reads the freeze it cancels. This file COMMITS, on three
// connections: a control that seeds and reads, a barrier that holds a lock, and a racer. The racer is
// confirmed PARKED behind the barrier by polling `pg_blocking_pids`, never by a timer, before the
// barrier is released. Everything it writes carries MARKER and is deleted again in a finally, and
// what survived is asserted.
//
// The accounts, the workspace and its competitions are planted directly, because a committed fixture
// cannot go through the rolled-back services. The reports go through createCompetitionReport, the
// freeze through freezeCompetition, and the fraud cancellation under test runs on the racer.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

// The proof writer confirms the uploaded object before recording it, and there is no storage here.
vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  headObject: vi.fn(async () => ({ sizeBytes: 1024, lastModified: new Date() })),
  readObjectHead: vi.fn(async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0])),
  deleteObject: vi.fn(async () => undefined),
}));
// This process has no queue, so every enqueue the services under test reach is replaced.
vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues };
});
import * as schema from "@/server/db/schema";
import { CompetitionFreezeError } from "@/server/competitions/competition-freeze-core";
import {
  cancelCompetitionForFraud,
  freezeCompetition,
} from "@/server/competitions/competition-freeze-service";
import { createCompetitionReport } from "@/server/competitions/competition-report-service";
import { enqueueCompetitionFreezeNotice } from "@/server/async/enqueue";

// Every row this file creates carries this marker in a slug, a username or an email. The sweep at
// `beforeAll` removes what a killed run left behind, and the same sweep runs in each test's finally
// and at the end.
const MARKER = "fraudcancel";

const DAY_MS = 24 * 60 * 60 * 1000;
const GUIDELINE_ITEM = "tanpa-kata-sandi";
const FREEZE_NOTE = "Diminta transfer di luar rekening yang tertulis.";
const FRAUD_NOTE = "Penipuan terbukti: rekening penampung bukan milik penyelenggara.";
const EARLIER_FREEZE_NOTE = "Dibekukan lebih dulu karena laporan sendiri.";
const REPORT_INPUT = { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" };
const FRAUD_EVENT = "platform_ops_competition_cancelled_for_fraud";
const FROZEN_EVENT = "platform_ops_competition_frozen";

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
// hang.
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
// gives it back. The body also receives the holder's transaction, for the test that writes while the
// lock is held. Racers launched through `track` are awaited in the same `finally`, so none wakes up
// during teardown and commits into the middle of the purge. The key is rebuilt here so a namespace
// change on one side only shows up as a test that stops blocking.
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

type PlantedCompetition = { id: string; reportId: string };

type Workspace = {
  institutionId: string;
  // Sorted by id ascending, the comparison freezeLiveCompetitionsOfInstitution uses.
  competitions: [PlantedCompetition, PlantedCompetition];
  staffId: string;
  secondStaffId: string;
};

let seedCounter = 0;

// Seeds one workspace with two published competitions open for registration now, two platform_ops
// accounts and a reporter, and COMMITS them. The workspace, the competitions and the accounts are
// planted, because no committed path builds them. Each competition gets one open report through
// createCompetitionReport.
const seedCommittedWorkspace = async (): Promise<Workspace> => {
  const id = `${Date.now()}_${seedCounter++}`;
  const now = Date.now();

  const [institution] = await control.db
    .insert(schema.institutions)
    .values({
      slug: `${MARKER}-inst-${id}`,
      institutionType: "company",
      displayName: `Fraud ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: schema.institutions.id });

  const plantedIds: string[] = [];
  for (const label of ["one", "two"]) {
    const [competition] = await control.db
      .insert(schema.competitions)
      .values({
        institutionId: institution!.id,
        slug: `${MARKER}-comp-${label}-${id}`,
        title: `Fraud ${label} ${id}`,
        status: "published",
        mode: "individual",
        registrationStartAt: new Date(now - DAY_MS),
        registrationEndAt: new Date(now + 30 * DAY_MS),
        eventStartAt: new Date(now + 60 * DAY_MS),
      })
      .returning({ id: schema.competitions.id });
    plantedIds.push(competition!.id);
  }

  const [staff] = await control.db
    .insert(schema.users)
    .values({
      email: `${MARKER}_staff_${id}@example.test`,
      username: `${MARKER}_staff_${id}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });

  const [secondStaff] = await control.db
    .insert(schema.users)
    .values({
      email: `${MARKER}_staff2_${id}@example.test`,
      username: `${MARKER}_staff2_${id}`,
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

  const planted: PlantedCompetition[] = [];
  for (const competitionId of plantedIds.sort((left, right) => (left < right ? -1 : 1))) {
    const report = await createCompetitionReport(
      reporter!.id,
      competitionId,
      REPORT_INPUT,
      control.db as never,
    );
    planted.push({ id: competitionId, reportId: report.id });
  }

  return {
    institutionId: institution!.id,
    competitions: [planted[0]!, planted[1]!],
    staffId: staff!.id,
    secondStaffId: secondStaff!.id,
  };
};

// Freezes one competition of the workspace on the control connection, through its own report.
const freezeOnControl = (workspace: Workspace, competition: PlantedCompetition) =>
  freezeCompetition(
    workspace.staffId,
    competition.id,
    { reportIds: [competition.reportId], guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
    control.db as never,
  );

const fraudOn = (connection: Connection, workspace: Workspace, competitionId: string) =>
  cancelCompetitionForFraud(
    workspace.staffId,
    competitionId,
    { reportIds: [], guidelineItem: GUIDELINE_ITEM, note: FRAUD_NOTE },
    connection.db as never,
  );

type CompetitionState = {
  frozenAt: Date | null;
  frozenReason: string | null;
  frozenByUserId: string | null;
  cancelledAt: Date | null;
};

const stateOf = async (competitionId: string): Promise<CompetitionState> => {
  const rows = await control.sql<
    {
      frozen_at: string | null;
      frozen_reason: string | null;
      frozen_by_user_id: string | null;
      cancelled_at: string | null;
    }[]
  >`select frozen_at, frozen_reason, frozen_by_user_id, cancelled_at
    from competitions where id = ${competitionId}`;
  const row = rows[0]!;

  return {
    frozenAt: row.frozen_at === null ? null : new Date(row.frozen_at),
    frozenReason: row.frozen_reason,
    frozenByUserId: row.frozen_by_user_id,
    cancelledAt: row.cancelled_at === null ? null : new Date(row.cancelled_at),
  };
};

const suspendedAtOf = async (institutionId: string): Promise<Date | null> => {
  const rows = await control.sql<{ suspended_at: string | null }[]>`
    select suspended_at from institutions where id = ${institutionId}`;
  const suspendedAt = rows[0]!.suspended_at;
  return suspendedAt === null ? null : new Date(suspendedAt);
};

const fraudAuditMetadataOf = async (institutionId: string): Promise<unknown[]> => {
  const rows = await control.sql<{ metadata: unknown }[]>`
    select metadata from platform_ops_audit_logs
    where target_institution_id = ${institutionId} and event_type = ${FRAUD_EVENT}`;
  return rows.map((row) => row.metadata);
};

const frozenAuditRowCountNaming = async (
  institutionId: string,
  competitionId: string,
): Promise<number> => {
  const rows = await control.sql<{ count: string }[]>`
    select count(*) as count from platform_ops_audit_logs
    where target_institution_id = ${institutionId} and event_type = ${FROZEN_EVENT}
      and metadata->>'competitionId' = ${competitionId}`;
  return Number(rows[0]!.count);
};

const freezeNoticeCountFor = (competitionId: string): number =>
  vi
    .mocked(enqueueCompetitionFreezeNotice)
    .mock.calls.filter((call) => call[0].competitionId === competitionId).length;

// Deletes every row any run of this file has ever created, matched by marker rather than by id, so
// it also removes what a crashed run left behind. Ordered by foreign key.
const purgeMarkedRows = async (): Promise<void> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;

  await control.sql`
    delete from finance_manual_payment_proof_attempts where competition_id in
      (select id from competitions where slug like ${slug})`;
  await control.sql`
    delete from finance_manual_payment_proofs where competition_id in
      (select id from competitions where slug like ${slug})`;
  await control.sql`
    delete from finance_payment_events where payment_id in
      (select p.id from finance_payments p
       join competition_registrations r on r.id = p.competition_registration_id
       join competitions c on c.id = r.competition_id
       where c.slug like ${slug})`;
  await control.sql`
    delete from finance_payment_instruction_snapshots where payment_id in
      (select p.id from finance_payments p
       join competition_registrations r on r.id = p.competition_registration_id
       join competitions c on c.id = r.competition_id
       where c.slug like ${slug})`;
  await control.sql`
    delete from finance_fee_accruals where payment_id in
      (select p.id from finance_payments p
       join competition_registrations r on r.id = p.competition_registration_id
       join competitions c on c.id = r.competition_id
       where c.slug like ${slug})`;
  await control.sql`
    delete from finance_payments where competition_registration_id in
      (select r.id from competition_registrations r
       join competitions c on c.id = r.competition_id
       where c.slug like ${slug})`;
  await control.sql`
    delete from competition_registrations where competition_id in
      (select id from competitions where slug like ${slug})`;
  await control.sql`
    delete from team_memberships where team_id in
      (select t.id from teams t join competitions c on c.id = t.competition_id
       where c.slug like ${slug})`;
  await control.sql`
    delete from teams where competition_id in
      (select id from competitions where slug like ${slug})`;
  await control.sql`
    delete from competition_reports where competition_id in
      (select id from competitions where slug like ${slug})`;
  await control.sql`delete from competitions where slug like ${slug}`;
  await control.sql`
    delete from finance_fee_rules where institution_id in
      (select id from institutions where slug like ${slug})`;
  await control.sql`
    delete from platform_ops_audit_logs where target_institution_id in
      (select id from institutions where slug like ${slug})`;
  await control.sql`
    delete from institution_memberships where institution_id in
      (select id from institutions where slug like ${slug})`;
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
    select 'competition_registrations', count(*) from competition_registrations r
      join competitions c on c.id = r.competition_id where c.slug like ${slug}
    union all
    select 'finance_payments', count(*) from finance_payments p
      join competition_registrations r on r.id = p.competition_registration_id
      join competitions c on c.id = r.competition_id where c.slug like ${slug}
    union all
    select 'teams', count(*) from teams t
      join competitions c on c.id = t.competition_id where c.slug like ${slug}
    union all
    select 'competition_reports', count(*) from competition_reports r
      join competitions c on c.id = r.competition_id where c.slug like ${slug}
    union all
    select 'platform_ops_audit_logs', count(*) from platform_ops_audit_logs a
      join institutions i on i.id = a.target_institution_id where i.slug like ${slug}`;

  return Object.fromEntries(rows.map((row) => [row.table_name, Number(row.count)]));
};

// Runs one test body and always deletes what it committed. The purge comes before the survivor
// assertion, so a failing assertion cannot suppress the teardown.
const withCommittedRowsDeleted = async (body: () => Promise<void>): Promise<void> => {
  try {
    await body();
  } finally {
    await purgeMarkedRows();
    const survivors = await countMarkedSurvivors();
    const leaked = Object.entries(survivors).filter(([, count]) => count > 0);
    expect(
      leaked,
      `this test commits real rows and left some behind: ${JSON.stringify(survivors)}`,
    ).toEqual([]);
  }
};

const purgeOnSignal = () => {
  void purgeMarkedRows().catch(() => undefined);
};

beforeAll(async () => {
  if (skipWithoutDatabase) return;

  control = openConnection("control");
  barrier = openConnection("barrier");
  racer = openConnection("racer");

  // Read before the racer runs: a racer parked on a lock holds its only connection, so it cannot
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

describe.skipIf(skipWithoutDatabase)("the fraud cancellation under contention", () => {
  // The holder writes the same columns freezeCompetition writes under the same lock. Planted,
  // because freezeCompetition takes its own transaction on its own connection and could not be held
  // open on the barrier.
  it("the cascade does not overwrite a freeze that lands first", async () => {
    await withCommittedRowsDeleted(async () => {
      const workspace = await seedCommittedWorkspace();
      const [sibling, target] = workspace.competitions;
      await freezeOnControl(workspace, target);
      vi.mocked(enqueueCompetitionFreezeNotice).mockClear();

      const run = await withParticipationLockHeld(sibling.id, async (track, holder) => {
        const fraudRun = track(fraudOn(racer, workspace, target.id));
        await awaitBlockedBy(racerPid, barrierPid, "the fraud cancellation");

        await holder.unsafe(
          "update competitions set frozen_at = now(), frozen_reason = $1, frozen_by_user_id = $2, updated_at = now() where id = $3",
          [EARLIER_FREEZE_NOTE, workspace.secondStaffId, sibling.id],
        );

        return { fraudRun };
      });

      const siblingState = await stateOf(sibling.id);
      expect(siblingState.frozenReason).toBe(EARLIER_FREEZE_NOTE);
      expect(siblingState.frozenByUserId).toBe(workspace.secondStaffId);
      expect(await frozenAuditRowCountNaming(workspace.institutionId, sibling.id)).toBe(0);
      const fraudMetadata = await fraudAuditMetadataOf(workspace.institutionId);
      expect(fraudMetadata).toHaveLength(1);
      expect(fraudMetadata[0]).toMatchObject({ frozenCompetitionIds: [] });
      expect(freezeNoticeCountFor(sibling.id)).toBe(0);
      expect((await run.fraudRun).ok).toBe(true);
    });
  }, 60_000);

  it("the fraud cancellation waits for every competition lock of the workspace", async () => {
    await withCommittedRowsDeleted(async () => {
      const workspace = await seedCommittedWorkspace();
      const [target, sibling] = workspace.competitions;
      await freezeOnControl(workspace, target);

      const run = await withParticipationLockHeld(sibling.id, async (track) => {
        const fraudRun = track(fraudOn(racer, workspace, target.id));
        await awaitBlockedBy(racerPid, barrierPid, "the fraud cancellation");

        return { fraudRun };
      });

      expect((await run.fraudRun).ok).toBe(true);
      expect((await stateOf(target.id)).cancelledAt).not.toBeNull();
      expect((await stateOf(sibling.id)).frozenAt).not.toBeNull();
    });
  }, 60_000);

  it("the fraud cancellation takes the workspace's locks in one ascending order and writes nothing before them", async () => {
    await withCommittedRowsDeleted(async () => {
      const workspace = await seedCommittedWorkspace();
      const [sibling, target] = workspace.competitions;
      await freezeOnControl(workspace, target);

      const run = await withParticipationLockHeld(sibling.id, async (track, holder) => {
        const fraudRun = track(fraudOn(racer, workspace, target.id));
        await awaitBlockedBy(racerPid, barrierPid, "the fraud cancellation");

        const statementsRun: string[] = [];
        await holder.unsafe("set local lock_timeout = '2s'");
        statementsRun.push("lock_timeout");
        await holder.unsafe("select pg_advisory_xact_lock(hashtext($1))", [
          `competition_participation:${target.id}`,
        ]);
        statementsRun.push("target lock");
        await holder.unsafe("update competitions set updated_at = updated_at where id = $1", [
          target.id,
        ]);
        statementsRun.push("target row write");

        return { fraudRun, statementsRun };
      });

      expect(run.statementsRun).toEqual(["lock_timeout", "target lock", "target row write"]);
      expect((await run.fraudRun).ok).toBe(true);
      expect((await stateOf(target.id)).cancelledAt).not.toBeNull();
    });
  }, 60_000);

  // An outcome test of the retry refusal: the refusal is lockInstitutionCompetitionsForPlaceCheck's.
  it("a workspace that gains a competition while the fraud cancellation locks is refused for a retry", async () => {
    await withCommittedRowsDeleted(async () => {
      const workspace = await seedCommittedWorkspace();
      const [target, sibling] = workspace.competitions;
      await freezeOnControl(workspace, target);

      const run = await withParticipationLockHeld(sibling.id, async (track) => {
        const fraudRun = track(fraudOn(racer, workspace, target.id));
        await awaitBlockedBy(racerPid, barrierPid, "the fraud cancellation");

        await control.db.insert(schema.competitions).values({
          institutionId: workspace.institutionId,
          slug: `${MARKER}-draft-${Date.now()}_${seedCounter++}`,
          title: "Draf yang datang terlambat",
          status: "draft",
        });

        return { fraudRun };
      });

      const settled = await run.fraudRun;
      const targetState = await stateOf(target.id);
      expect(targetState.frozenAt).not.toBeNull();
      expect(targetState.cancelledAt).toBeNull();
      expect(await suspendedAtOf(workspace.institutionId)).toBeNull();
      expect(await fraudAuditMetadataOf(workspace.institutionId)).toHaveLength(0);
      expect(settled.ok).toBe(false);
      if (settled.ok) return;
      expect(settled.error).toBeInstanceOf(CompetitionFreezeError);
      expect(settled.error).toMatchObject({ code: "fraud_cancel_retry", status: 409 });
    });
  }, 60_000);

  // Planted: no production path reaches the compare-and-set's frozen_at arm, because every writer of
  // frozen_at takes the participation lock the fraud cancellation holds. A raw concurrent write
  // stands in for one that did not.
  it("a fraud cancellation cancels only the freeze it read", async () => {
    await withCommittedRowsDeleted(async () => {
      const workspace = await seedCommittedWorkspace();
      const [, target] = workspace.competitions;
      await freezeOnControl(workspace, target);

      const run = await withCompetitionChangeHeld(
        target.id,
        "frozen_at = null, frozen_reason = null",
        async (track) => {
          const fraudRun = track(fraudOn(racer, workspace, target.id));
          await awaitBlockedBy(racerPid, barrierPid, "the fraud cancellation");

          return { fraudRun };
        },
      );

      const settled = await run.fraudRun;
      expect((await stateOf(target.id)).cancelledAt).toBeNull();
      expect(await suspendedAtOf(workspace.institutionId)).toBeNull();
      expect(await fraudAuditMetadataOf(workspace.institutionId)).toHaveLength(0);
      expect(settled.ok).toBe(false);
      if (settled.ok) return;
      expect(settled.error).toBeInstanceOf(CompetitionFreezeError);
      expect(settled.error).toMatchObject({ code: "competition_already_cancelled", status: 409 });
    });
  }, 60_000);
});
