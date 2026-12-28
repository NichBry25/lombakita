// @vitest-environment node
//
// THE LOCK AND ROW PROOFS OF THE PARTICIPANT PATHS UNDER A FREEZE, UNDER REAL CONTENTION.
//
// `competition-freeze-participant-db.integration.test.ts` and its two siblings wrap every test in a
// transaction they roll back, and one connection cannot wait on itself, so they cannot show that a
// freeze which commits while a participant request waits for the participation lock is seen under
// that lock, or that a sweep which selected a payment before a lift reads the deadline the lift
// moved. This file COMMITS, on four connections: a control that seeds and reads, a barrier that
// holds a lock, and two racers. Each racer is confirmed PARKED behind the barrier by polling
// `pg_blocking_pids`, never by a timer, before the barrier is released. Everything it writes carries
// MARKER and is deleted again in a finally, and what survived is asserted.
//
// The accounts, the workspace, the published competition and the payable registration are planted
// directly, because a committed fixture cannot go through the rolled-back services. The report goes
// through createCompetitionReport, the freeze and the lift through their services, and the request
// under test runs on a racer.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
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
import { RegistrationError } from "@/server/registrations/registration-core";
import { TeamError } from "@/server/teams/team-core";
import {
  ManualProofError,
  buildManualProofObjectPrefix,
  submitManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { sweepExpiredPayments } from "@/server/finance/payment-expiry-service";
import {
  freezeCompetition,
  liftCompetitionFreeze,
} from "@/server/competitions/competition-freeze-service";
import { createCompetitionReport } from "@/server/competitions/competition-report-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import { createTeam } from "@/server/teams/team-service";

// Every row this file creates carries this marker in a slug, a username or an email. The sweep at
// `beforeAll` removes what a killed run left behind, and the same sweep runs in each test's finally
// and at the end.
const MARKER = "freezepart";

const DAY_MS = 24 * 60 * 60 * 1000;
const GUIDELINE_ITEM = "tanpa-kata-sandi";
const FREEZE_NOTE = "Diminta transfer di luar rekening yang tertulis.";
const LIFT_NOTE = "Tidak terbukti.";
const REPORT_INPUT = { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" };

// The deadlines sit in 2020 so this harness's payments are the only ones the sweep can select. The
// sweep is global by construction, and `assertOnlyOverduePayments` verifies the clock keeps it to
// this file's own payments every time rather than trusting the reasoning.
const FEE_RULE_FROM = new Date("2019-01-01T00:00:00.000Z");
const DEADLINE = new Date("2020-01-01T00:00:00.000Z");
const FROZEN_AT = new Date("2019-12-30T00:00:00.000Z");
const SWEEP_AT = new Date("2020-01-02T00:00:00.000Z");
const LIFTED_AT = new Date("2020-01-03T00:00:00.000Z");
const MOVED_DEADLINE = new Date("2020-01-05T00:00:00.000Z");
// A deadline after the sweep clock, so the sweep must not expire its payment.
const NOT_DUE_DEADLINE = new Date("2020-01-04T00:00:00.000Z");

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
let racerOne: Connection;
let racerTwo: Connection;
let racerOnePid: number;
let racerTwoPid: number;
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
// gives it back. Racers launched through `track` are awaited in the same `finally`, so none wakes up
// during teardown and commits into the middle of the purge. The key is rebuilt here so a namespace
// change on one side only shows up as a test that stops blocking.
const withParticipationLockHeld = async <T>(
  competitionId: string,
  body: (track: TrackRacer) => Promise<T>,
): Promise<T> => {
  const lockKey = `competition_participation:${competitionId}`;

  let markAcquired!: () => void;
  const acquired = new Promise<void>((resolve) => (markAcquired = resolve));
  let allowRelease!: () => void;
  const released = new Promise<void>((resolve) => (allowRelease = resolve));

  const holding = barrier.sql.begin(async (tx) => {
    await tx.unsafe("select pg_advisory_xact_lock(hashtext($1))", [lockKey]);
    markAcquired();
    await released;
  });

  await Promise.race([
    acquired,
    holding.then(() => {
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
    return await body(track);
  } finally {
    allowRelease();
    await holding.catch(() => undefined);
    await Promise.all(inFlight);
  }
};

// Holds one row FOR UPDATE on the barrier connection for the duration of `body`, then releases it.
const withRowHeld = async <T>(
  table: string,
  rowId: string,
  body: (track: TrackRacer) => Promise<T>,
): Promise<T> => {
  let markAcquired!: () => void;
  const acquired = new Promise<void>((resolve) => (markAcquired = resolve));
  let allowRelease!: () => void;
  const released = new Promise<void>((resolve) => (allowRelease = resolve));

  const holding = barrier.sql.begin(async (tx) => {
    await tx.unsafe(`select id from ${table} where id = $1 for update`, [rowId]);
    markAcquired();
    await released;
  });

  await Promise.race([
    acquired,
    holding.then(() => {
      throw new Error(`the barrier transaction on ${table} ended before it took the lock`);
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
  cabangId: string;
  staffId: string;
  candidateId: string;
  reportId: string;
};

type PayableFixture = Fixture & {
  payerId: string;
  registrationId: string;
  paymentId: string;
};

let seedCounter = 0;

// Seeds a published competition that takes individuals and teams with a registration window open
// now, a platform_ops account, a candidate, a reporter and one open report, and COMMITS them. The
// workspace, the competition and the accounts are planted, because no committed path builds them.
// The report goes through createCompetitionReport.
const seedCommittedCompetition = async (options: { priced: boolean }): Promise<Fixture> => {
  const id = `${Date.now()}_${seedCounter++}`;
  const now = Date.now();

  const [institution] = await control.db
    .insert(schema.institutions)
    .values({
      slug: `${MARKER}-inst-${id}`,
      institutionType: "company",
      displayName: `Part ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: schema.institutions.id });

  const [competition] = await control.db
    .insert(schema.competitions)
    .values({
      institutionId: institution!.id,
      slug: `${MARKER}-comp-${id}`,
      title: `Part ${id}`,
      status: "published",
      mode: "both",
      minTeamSize: 2,
      maxTeamSize: 4,
      registrationStartAt: new Date(now - DAY_MS),
      registrationEndAt: new Date(now + 30 * DAY_MS),
      eventStartAt: new Date(now + 60 * DAY_MS),
      ...(options.priced
        ? { feeAmount: 1_000_000, feeCurrency: "IDR" as const, paymentWindowDays: 3 }
        : {}),
    })
    .returning({ id: schema.competitions.id });
  const cabangId = await plantCabangFromCompetition(control.db, competition!.id);

  const [staff] = await control.db
    .insert(schema.users)
    .values({
      email: `${MARKER}_staff_${id}@example.test`,
      username: `${MARKER}_staff_${id}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });

  const [candidate] = await control.db
    .insert(schema.users)
    .values({
      email: `${MARKER}_cand_${id}@example.test`,
      username: `${MARKER}_cand_${id}`,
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
    cabangId,
    staffId: staff!.id,
    candidateId: candidate!.id,
    reportId: report.id,
  };
};

// The rows of a payable registration, planted against the seeded competition and its institution:
// the payer account, its owner membership, the registration, the fee rule and the payment whose
// deadline sits in 2020.
const seedPayableRegistration = async (
  fixture: Fixture,
  dueAt: Date = DEADLINE,
): Promise<PayableFixture> => {
  const id = `${Date.now()}_${seedCounter++}`;

  const [payer] = await control.sql<{ id: string }[]>`
    insert into users (email, username, candidate_verified_at)
    values (${`${MARKER}_payer_${id}@example.test`}, ${`${MARKER}_payer_${id}`}, ${FEE_RULE_FROM.toISOString()})
    returning id`;

  await control.sql`
    insert into institution_memberships (institution_id, user_id, membership_role, status)
    values (${fixture.institutionId}, ${payer!.id}, 'institution_owner', 'active')`;

  const [registration] = await control.sql<{ id: string }[]>`
    insert into competition_registrations (competition_id, category_id, student_id, registration_type)
    values (${fixture.competitionId}, ${fixture.cabangId}, ${payer!.id}, 'individual')
    returning id`;

  const [feeRule] = await control.sql<{ id: string }[]>`
    insert into finance_fee_rules (institution_id, currency, basis_points, flat_amount, effective_from, asks_consent)
    values (${fixture.institutionId}, 'IDR', 250, 0, ${FEE_RULE_FROM.toISOString()}, false)
    returning id`;

  const [payment] = await control.sql<{ id: string }[]>`
    insert into finance_payments (
      payer_user_id, receiving_institution_id, origin, subject_type,
      competition_registration_id, currency, gross_amount, fee_rule_id,
      fee_basis_points, fee_flat_amount, platform_fee_amount, institution_net_amount, due_at
    ) values (
      ${payer!.id}, ${fixture.institutionId}, 'manual_transfer', 'competition_registration',
      ${registration!.id}, 'IDR', 1000000, ${feeRule!.id},
      250, 0, 0, 1000000, ${dueAt.toISOString()}
    ) returning id`;

  return {
    ...fixture,
    payerId: payer!.id,
    registrationId: registration!.id,
    paymentId: payment!.id,
  };
};

const freezeOn = (connection: Connection, fixture: Fixture, now?: Date) =>
  freezeCompetition(
    fixture.staffId,
    fixture.competitionId,
    { reportIds: [fixture.reportId], guidelineItem: GUIDELINE_ITEM, note: FREEZE_NOTE },
    connection.db as never,
    now,
  );

const liftOn = (connection: Connection, fixture: Fixture, now: Date) =>
  liftCompetitionFreeze(
    fixture.staffId,
    fixture.competitionId,
    { note: LIFT_NOTE },
    connection.db as never,
    now,
  );

const frozenAtOf = async (competitionId: string): Promise<Date | null> => {
  const rows = await control.sql<{ frozen_at: string | null }[]>`
    select frozen_at from competitions where id = ${competitionId}`;
  const frozenAt = rows[0]!.frozen_at;
  return frozenAt === null ? null : new Date(frozenAt);
};

const registrationCountOf = async (competitionId: string, studentId: string): Promise<number> => {
  const rows = await control.sql<{ count: string }[]>`
    select count(*) as count from competition_registrations
    where competition_id = ${competitionId} and student_id = ${studentId}`;
  return Number(rows[0]!.count);
};

const teamCountOf = async (competitionId: string, captainId: string): Promise<number> => {
  const rows = await control.sql<{ count: string }[]>`
    select count(*) as count from teams
    where competition_id = ${competitionId} and captain_id = ${captainId}`;
  return Number(rows[0]!.count);
};

const proofCountOf = async (paymentId: string): Promise<number> => {
  const rows = await control.sql<{ count: string }[]>`
    select count(*) as count from finance_manual_payment_proofs where payment_id = ${paymentId}`;
  return Number(rows[0]!.count);
};

const registrationStatusOf = async (registrationId: string): Promise<string> => {
  const rows = await control.sql<{ status: string }[]>`
    select status from competition_registrations where id = ${registrationId}`;
  return rows[0]!.status;
};

const expiredEventCount = async (paymentId: string): Promise<number> => {
  const rows = await control.sql<{ count: string }[]>`
    select count(*) as count from finance_payment_events
    where payment_id = ${paymentId} and event_type = 'expired'`;
  return Number(rows[0]!.count);
};

const dueAtOf = async (paymentId: string): Promise<Date> => {
  const rows = await control.sql<{ due_at: string }[]>`
    select due_at from finance_payments where id = ${paymentId}`;
  return new Date(rows[0]!.due_at);
};

// Confirms these payments are the ONLY ones the sweep can reach at the harness clock.
const assertOnlyOverduePayments = async (paymentIds: string[]): Promise<void> => {
  const rows = await control.sql<{ id: string }[]>`
    select id from finance_payments
    where origin = 'manual_transfer' and gross_amount > 0 and due_at < ${SWEEP_AT.toISOString()}`;

  expect(
    rows.map((row) => row.id).sort(),
    "the sweep in this test would have reached a payment this test did not create",
  ).toEqual([...paymentIds].sort());
};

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
    select 'competition_categories', count(*) from competition_categories k
      join competitions c on c.id = k.competition_id where c.slug like ${slug}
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
  racerOne = openConnection("racer-one");
  racerTwo = openConnection("racer-two");

  // Read before any racer runs: a racer parked on a lock holds its only connection, so it cannot
  // answer a pid query while it waits.
  racerOnePid = await backendPidOf(racerOne);
  racerTwoPid = await backendPidOf(racerTwo);
  barrierPid = await backendPidOf(barrier);

  // A teardown that waits on a stray lock hangs with no message, so its wait is bounded. The racers
  // deliberately have no such timeout: waiting on the barrier is their whole job.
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
    await Promise.all([
      control?.sql.end(),
      barrier?.sql.end(),
      racerOne?.sql.end(),
      racerTwo?.sql.end(),
    ]);
  }
});

describe.skipIf(skipWithoutDatabase)(
  "the participant paths under a freeze, under contention",
  () => {
    it("a freeze that commits while a registration waits for the lock is seen under the lock", async () => {
      await withCommittedRowsDeleted(async () => {
        const fixture = await seedCommittedCompetition({ priced: false });

        const run = await withParticipationLockHeld(fixture.competitionId, async (track) => {
          const freezing = track(freezeOn(racerOne, fixture));
          await awaitBlockedBy(racerOnePid, barrierPid, "the freeze");

          const registering = track(
            createIndividualRegistration(
              fixture.candidateId,
              fixture.competitionId,
              racerTwo.db as never,
            ),
          );
          await awaitBlockedBy(racerTwoPid, barrierPid, "the registration");

          return { freezing, registering };
        });

        expect(await registrationCountOf(fixture.competitionId, fixture.candidateId)).toBe(0);
        expect(await frozenAtOf(fixture.competitionId)).not.toBeNull();
        expect((await run.freezing).ok).toBe(true);

        const registered = await run.registering;
        expect(registered.ok).toBe(false);
        if (registered.ok) return;
        expect(registered.error).toBeInstanceOf(RegistrationError);
        expect(registered.error).toMatchObject({ code: "competition_frozen", status: 409 });
      });
    }, 60_000);

    it("a freeze that commits while a team creation waits for the lock is seen under the lock", async () => {
      await withCommittedRowsDeleted(async () => {
        const fixture = await seedCommittedCompetition({ priced: false });

        const run = await withParticipationLockHeld(fixture.competitionId, async (track) => {
          const freezing = track(freezeOn(racerOne, fixture));
          await awaitBlockedBy(racerOnePid, barrierPid, "the freeze");

          const creating = track(
            createTeam(
              fixture.candidateId,
              fixture.competitionId,
              { name: "Tim Balapan" },
              racerTwo.db as never,
            ),
          );
          await awaitBlockedBy(racerTwoPid, barrierPid, "the team creation");

          return { freezing, creating };
        });

        expect(await teamCountOf(fixture.competitionId, fixture.candidateId)).toBe(0);
        expect(await frozenAtOf(fixture.competitionId)).not.toBeNull();
        expect((await run.freezing).ok).toBe(true);

        const created = await run.creating;
        expect(created.ok).toBe(false);
        if (created.ok) return;
        expect(created.error).toBeInstanceOf(TeamError);
        expect(created.error).toMatchObject({ code: "competition_frozen", status: 409 });
      });
    }, 60_000);

    it("a freeze that commits while a transfer proof waits for the lock is seen under the lock", async () => {
      await withCommittedRowsDeleted(async () => {
        const fixture = await seedPayableRegistration(
          await seedCommittedCompetition({ priced: true }),
        );
        const proofKey = `${buildManualProofObjectPrefix(fixture.competitionId, fixture.paymentId)}${randomUUID()}`;

        const run = await withParticipationLockHeld(fixture.competitionId, async (track) => {
          const freezing = track(freezeOn(racerOne, fixture));
          await awaitBlockedBy(racerOnePid, barrierPid, "the freeze");

          const submitting = track(
            submitManualPaymentProof(
              {
                paymentId: fixture.paymentId,
                submittedByUserId: fixture.payerId,
                r2Key: proofKey,
                originalFileName: "bukti.jpg",
              },
              racerTwo.db as never,
            ),
          );
          await awaitBlockedBy(racerTwoPid, barrierPid, "the transfer proof");

          return { freezing, submitting };
        });

        expect(await proofCountOf(fixture.paymentId)).toBe(0);
        expect(await frozenAtOf(fixture.competitionId)).not.toBeNull();
        expect((await run.freezing).ok).toBe(true);

        const submitted = await run.submitting;
        expect(submitted.ok).toBe(false);
        if (submitted.ok) return;
        expect(submitted.error).toBeInstanceOf(ManualProofError);
        expect(submitted.error).toMatchObject({ code: "competition_frozen", status: 409 });
      });
    }, 60_000);

    it("a sweep that selected a payment before the lift reads the moved deadline", async () => {
      await withCommittedRowsDeleted(async () => {
        const competing = await seedPayableRegistration(
          await seedCommittedCompetition({ priced: true }),
        );
        const fixture = await seedPayableRegistration(
          await seedCommittedCompetition({ priced: true }),
        );
        await freezeOn(control, fixture, FROZEN_AT);
        await assertOnlyOverduePayments([competing.paymentId, fixture.paymentId]);

        const run = await withRowHeld(
          "competition_registrations",
          fixture.registrationId,
          async (track) => {
            const sweeping = track(sweepExpiredPayments(SWEEP_AT, racerOne.db as never));
            await awaitBlockedBy(racerOnePid, barrierPid, "the sweep");

            const lifting = track(liftOn(racerTwo, fixture, LIFTED_AT));
            const lifted = await lifting;
            expect(lifted.ok, "the lift must commit while the sweep waits on the row").toBe(true);

            return { sweeping };
          },
        );

        expect(await registrationStatusOf(fixture.registrationId)).toBe("confirmed");
        expect(await expiredEventCount(fixture.paymentId)).toBe(0);
        expect(await dueAtOf(fixture.paymentId)).toEqual(MOVED_DEADLINE);

        const swept = await run.sweeping;
        expect(swept.ok).toBe(true);
        if (!swept.ok) return;
        expect(swept.value.expired.map((outcome) => outcome.paymentId)).not.toContain(
          fixture.paymentId,
        );

        expect(await registrationStatusOf(competing.registrationId)).toBe("cancelled");
        expect(await expiredEventCount(competing.paymentId)).toBe(1);
        expect(await dueAtOf(competing.paymentId)).toEqual(DEADLINE);
      });
    }, 60_000);

    it("a sweep expires an overdue payment whose deadline it reads again under the lock", async () => {
      await withCommittedRowsDeleted(async () => {
        const competing = await seedPayableRegistration(
          await seedCommittedCompetition({ priced: true }),
          NOT_DUE_DEADLINE,
        );
        const fixture = await seedPayableRegistration(
          await seedCommittedCompetition({ priced: true }),
        );
        await assertOnlyOverduePayments([fixture.paymentId]);

        const swept = await sweepExpiredPayments(SWEEP_AT, racerOne.db as never);

        expect(await registrationStatusOf(fixture.registrationId)).toBe("cancelled");
        expect(await expiredEventCount(fixture.paymentId)).toBe(1);

        const expiredPaymentIds = swept.expired.map((outcome) => outcome.paymentId);
        expect(expiredPaymentIds).toContain(fixture.paymentId);
        expect(expiredPaymentIds).not.toContain(competing.paymentId);

        expect(await registrationStatusOf(competing.registrationId)).toBe("confirmed");
        expect(await expiredEventCount(competing.paymentId)).toBe(0);
        expect(await dueAtOf(competing.paymentId)).toEqual(NOT_DUE_DEADLINE);
      });
    }, 60_000);
  },
);
