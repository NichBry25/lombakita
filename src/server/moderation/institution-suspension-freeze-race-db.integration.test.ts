// @vitest-environment node
//
// THE LOCK PROOFS OF AN INSTITUTION SUSPENSION THAT FREEZES ITS COMPETITIONS, UNDER REAL CONTENTION.
//
// `institution-suspension-freeze-db.integration.test.ts` wraps every test in a transaction it rolls
// back, and one connection cannot wait on itself, so it cannot show that a transfer proof being sent
// while the suspension commits is never stored after the freeze, that a publish never adds a
// competition the freeze has passed, or that a suspension and a role change of one institution do not
// deadlock. This file COMMITS, on four connections: a control that seeds and reads, a barrier that
// holds a lock, and two racers. A racer meant to wait is confirmed PARKED behind the barrier or the
// other racer by polling `pg_blocking_pids`, never by a timer, before the holder lets go. Everything
// it writes carries MARKER and is deleted again in a finally, and what survived is asserted.
//
// The accounts, the workspace, the competitions and the payable registration are planted directly,
// because a committed fixture cannot go through the rolled-back services. The suspension, the
// publish, the proof and the role change go through their services.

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
import {
  freezeCompetition,
  liftCompetitionFreeze,
} from "@/server/competitions/competition-freeze-service";
import {
  getOrganizerFreezeNotice,
  listReportQueue,
} from "@/server/competitions/competition-report-service";
import { transitionCompetitionStatus } from "@/server/competitions/competition-service";
import {
  ManualProofError,
  buildManualProofObjectPrefix,
  submitManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { changeMemberRole } from "@/server/institution-members/member-service";
import { suspendInstitution } from "@/server/moderation/moderation-service";

// Every row this file creates carries this marker in a slug, a username or an email. The sweep at
// `beforeAll` removes what a killed run left behind, and the same sweep runs in each test's finally
// and at the end.
const MARKER = "suspfreeze";

const DAY_MS = 24 * 60 * 60 * 1000;
const SUSPENSION_REASON = "Akun penyelenggara sedang kami periksa.";
const FEE_RULE_FROM = new Date("2019-01-01T00:00:00.000Z");

const BARRIER_TIMEOUT_MS = 5_000;
const BARRIER_POLL_MS = 5;
const DEADLOCK_CODE = "40P01";

type Connection = {
  sql: postgres.Sql;
  db: ReturnType<typeof drizzle<typeof schema>>;
};

const openConnection = (): Connection => {
  const sql = postgres(TEST_DATABASE_URL!, {
    // One connection per racer, and never recycled: the barrier reads the wait graph against the pid
    // of the backend each racer's queries land on.
    max: 1,
    idle_timeout: 0,
  });

  return { sql, db: drizzle(sql, { schema }) };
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

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

// Starts a racer immediately and captures its outcome, so a rejection is data rather than noise.
const settle = <T>(work: Promise<T>): Promise<Settled<T>> =>
  work.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );

type TrackRacer = <T>(work: Promise<T>) => Promise<Settled<T>>;

// Returns once the racer is parked behind the holder or has ended. A racer that ends without parking
// is left to the assertions on what it did meanwhile. It polls with a deadline, so a racer that does
// neither is a named failure and not a hang.
const awaitParkedOrEnded = async (
  waiterPid: number,
  holderPid: number,
  racer: Promise<unknown>,
  what: string,
): Promise<void> => {
  let hasEnded = false;
  void racer.then(() => {
    hasEnded = true;
  });
  const deadline = Date.now() + BARRIER_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (hasEnded) return;
    const blockers = await transitiveBlockersOf(waiterPid);
    if (blockers.includes(holderPid)) return;
    await new Promise((resolve) => setTimeout(resolve, BARRIER_POLL_MS));
  }

  throw new Error(`${what} neither queued behind the lock this test holds nor ended`);
};

const awaitBlockedBy = async (
  waiterPid: number,
  holderPid: number,
  what: string,
): Promise<void> => {
  const deadline = Date.now() + BARRIER_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const blockers = await transitiveBlockersOf(waiterPid);
    if (blockers.includes(holderPid)) return;
    await new Promise((resolve) => setTimeout(resolve, BARRIER_POLL_MS));
  }

  throw new Error(
    `${what} never queued behind the lock this test holds. ` +
      `This is the guard-removal signal, not a flake.`,
  );
};

// Holds what `takeLock` takes on the barrier connection for the duration of `body`, and always gives
// it back. Racers launched through `track` are awaited in the same `finally`, so none wakes up during
// teardown and commits into the middle of the purge.
const withBarrierHolding = async <T>(
  takeLock: (tx: postgres.TransactionSql) => Promise<unknown>,
  body: (track: TrackRacer) => Promise<T>,
): Promise<T> => {
  let markAcquired!: () => void;
  const acquired = new Promise<void>((resolve) => (markAcquired = resolve));
  let allowRelease!: () => void;
  const released = new Promise<void>((resolve) => (allowRelease = resolve));

  const holding = barrier.sql.begin(async (tx) => {
    await takeLock(tx);
    markAcquired();
    await released;
  });

  await Promise.race([
    acquired,
    holding.then(() => {
      throw new Error("the barrier transaction ended before it took the lock");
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

// Runs the whole transaction of a suspension on `racerOne` and keeps it from committing for the
// duration of `body`, then lets it commit.
const withSuspensionUncommitted = async <T>(
  workspace: Workspace,
  body: (track: TrackRacer) => Promise<T>,
) => {
  let markWritten!: () => void;
  const written = new Promise<void>((resolve) => (markWritten = resolve));
  let allowCommit!: () => void;
  const commitAllowed = new Promise<void>((resolve) => (allowCommit = resolve));

  const heldBeforeCommit = {
    transaction: <R>(run: (tx: never) => Promise<R>): Promise<R> =>
      racerOne.db.transaction(async (tx) => {
        const result = await run(tx as never);
        markWritten();
        await commitAllowed;
        return result;
      }) as Promise<R>,
  };
  const suspending = settle(
    suspendInstitution(
      workspace.staffId,
      workspace.institutionId,
      SUSPENSION_REASON,
      heldBeforeCommit as never,
    ),
  );

  await Promise.race([
    written,
    suspending.then(() => {
      throw new Error("the suspension ended before it had written everything");
    }),
  ]);

  const inFlight: Promise<unknown>[] = [suspending];
  const track: TrackRacer = (work) => {
    const settled = settle(work);
    inFlight.push(settled);
    return settled;
  };

  try {
    const seen = await body(track);
    return { seen, suspending };
  } finally {
    allowCommit();
    await Promise.all(inFlight);
  }
};

// The key is rebuilt here so a namespace change on one side only shows up as a test that stops
// blocking.
const participationLockOf =
  (competitionId: string) =>
  (tx: postgres.TransactionSql): Promise<unknown> =>
    tx.unsafe("select pg_advisory_xact_lock(hashtext($1))", [
      `competition_participation:${competitionId}`,
    ]);

const registrationRowOf =
  (registrationId: string) =>
  (tx: postgres.TransactionSql): Promise<unknown> =>
    tx.unsafe("select id from competition_registrations where id = $1 for update", [
      registrationId,
    ]);

let seedCounter = 0;

const nextSeedId = (): string => `${Date.now()}_${seedCounter++}`;

type UserSeed = { role?: "platform_ops"; isRecruiter?: boolean };

const seedUser = async (label: string, seed: UserSeed = {}): Promise<string> => {
  const id = nextSeedId();
  const [user] = await control.db
    .insert(schema.users)
    .values({
      email: `${MARKER}_${label}_${id}@example.test`,
      username: `${MARKER}_${label}_${id}`,
      role: seed.role,
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: seed.isRecruiter ? new Date() : null,
      recruiterVerificationTier: seed.isRecruiter ? "elevated" : undefined,
    })
    .returning({ id: schema.users.id });
  return user!.id;
};

type Workspace = { institutionId: string; slug: string; staffId: string };

const seedWorkspace = async (): Promise<Workspace> => {
  const slug = `${MARKER}-inst-${nextSeedId()}`;
  const [institution] = await control.db
    .insert(schema.institutions)
    .values({
      slug,
      institutionType: "company",
      displayName: slug,
      verificationStatus: "verified",
    })
    .returning({ id: schema.institutions.id });
  const staffId = await seedUser("staff", { role: "platform_ops" });

  return { institutionId: institution!.id, slug, staffId };
};

// A published priced competition whose registration window is open now.
const seedCompetition = async (
  institutionId: string,
): Promise<{ competitionId: string; cabangId: string }> => {
  const id = nextSeedId();
  const now = Date.now();
  const [competition] = await control.db
    .insert(schema.competitions)
    .values({
      institutionId,
      slug: `${MARKER}-comp-${id}`,
      title: `Susp ${id}`,
      status: "published",
      mode: "individual",
      registrationStartAt: new Date(now - DAY_MS),
      registrationEndAt: new Date(now + 30 * DAY_MS),
      eventStartAt: new Date(now + 60 * DAY_MS),
      feeAmount: 1_000_000,
      feeCurrency: "IDR",
      paymentWindowDays: 3,
    })
    .returning({ id: schema.competitions.id });
  const cabangId = await plantCabangFromCompetition(control.db, competition!.id);

  return { competitionId: competition!.id, cabangId };
};

type Payable = Workspace & {
  competitionId: string;
  payerId: string;
  registrationId: string;
  paymentId: string;
};

const seedPayableRegistration = async (): Promise<Payable> => {
  const workspace = await seedWorkspace();
  const { competitionId, cabangId } = await seedCompetition(workspace.institutionId);
  const payerId = await seedUser("payer");

  const [registration] = await control.sql<{ id: string }[]>`
    insert into competition_registrations (competition_id, category_id, student_id, registration_type)
    values (${competitionId}, ${cabangId}, ${payerId}, 'individual')
    returning id`;

  const [feeRule] = await control.sql<{ id: string }[]>`
    insert into finance_fee_rules (institution_id, currency, basis_points, flat_amount, effective_from, asks_consent)
    values (${workspace.institutionId}, 'IDR', 250, 0, ${FEE_RULE_FROM.toISOString()}, false)
    returning id`;

  const dueAt = new Date(Date.now() + 3 * DAY_MS);
  const [payment] = await control.sql<{ id: string }[]>`
    insert into finance_payments (
      payer_user_id, receiving_institution_id, origin, subject_type,
      competition_registration_id, currency, gross_amount, fee_rule_id,
      fee_basis_points, fee_flat_amount, platform_fee_amount, institution_net_amount, due_at
    ) values (
      ${payerId}, ${workspace.institutionId}, 'manual_transfer', 'competition_registration',
      ${registration!.id}, 'IDR', 1000000, ${feeRule!.id},
      250, 0, 0, 1000000, ${dueAt.toISOString()}
    ) returning id`;

  return {
    ...workspace,
    competitionId,
    payerId,
    registrationId: registration!.id,
    paymentId: payment!.id,
  };
};

// A free draft that passes every publish check, and the owner who may publish it.
const seedPublishableDraft = async (
  institutionId: string,
): Promise<{ competitionId: string; ownerId: string }> => {
  const ownerId = await seedUser("owner", { isRecruiter: true });
  await control.db.insert(schema.institutionMemberships).values({
    institutionId,
    userId: ownerId,
    membershipRole: "institution_owner",
    status: "active",
  });

  const id = nextSeedId();
  const now = Date.now();
  const [competition] = await control.db
    .insert(schema.competitions)
    .values({
      institutionId,
      slug: `${MARKER}-draft-${id}`,
      title: `Draf ${id}`,
      description: "Deskripsi lomba untuk pengujian.",
      status: "draft",
      mode: "individual",
      location: "online",
      audience: ["umum"],
      registrationStartAt: new Date(now + DAY_MS),
      registrationEndAt: new Date(now + 30 * DAY_MS),
      eventStartAt: new Date(now + 60 * DAY_MS),
      eventEndAt: new Date(now + 61 * DAY_MS),
      resultAnnouncementAt: new Date(now + 70 * DAY_MS),
    })
    .returning({ id: schema.competitions.id });
  await control.db
    .insert(schema.competitionContacts)
    .values({ competitionId: competition!.id, name: "Panitia Uji", phone: "628123456789" });
  await control.db
    .insert(schema.competitionTopics)
    .values({ competitionId: competition!.id, topic: "hackathon", position: 0 });
  await plantCabangFromCompetition(control.db, competition!.id);

  return { competitionId: competition!.id, ownerId };
};

const publishOn = (connection: Connection, draft: { competitionId: string; ownerId: string }) =>
  transitionCompetitionStatus(
    draft.ownerId,
    draft.competitionId,
    "published",
    connection.db as never,
  );

const competitionRowOf =
  (competitionId: string) =>
  (tx: postgres.TransactionSql): Promise<unknown> =>
    tx.unsafe("select id from competitions where id = $1 for update", [competitionId]);

const statusOf = async (competitionId: string): Promise<string> => {
  const rows = await control.sql<{ status: string }[]>`
    select status from competitions where id = ${competitionId}`;
  return rows[0]!.status;
};

const suspendOn = (connection: Connection, workspace: Workspace) =>
  suspendInstitution(
    workspace.staffId,
    workspace.institutionId,
    SUSPENSION_REASON,
    connection.db as never,
  );

const submitProofOn = (connection: Connection, fixture: Payable) =>
  submitManualPaymentProof(
    {
      paymentId: fixture.paymentId,
      submittedByUserId: fixture.payerId,
      r2Key: `${buildManualProofObjectPrefix(fixture.competitionId, fixture.paymentId)}${randomUUID()}`,
      originalFileName: "bukti.jpg",
    },
    connection.db as never,
  );

const frozenAtOf = async (competitionId: string): Promise<Date | null> => {
  const rows = await control.sql<{ frozen_at: string | null }[]>`
    select frozen_at from competitions where id = ${competitionId}`;
  const frozenAt = rows[0]!.frozen_at;
  return frozenAt === null ? null : new Date(frozenAt);
};

// False when another transaction has written the competition row and not yet ended.
const isCompetitionRowFree = (competitionId: string): Promise<boolean> =>
  control.sql`select id from competitions where id = ${competitionId} for no key update nowait`.then(
    () => true,
    (error: { code?: string }) => {
      if (error.code === "55P03") return false;
      throw error;
    },
  );

const proofCountOf = async (paymentId: string): Promise<number> => {
  const rows = await control.sql<{ count: string }[]>`
    select count(*) as count from finance_manual_payment_proofs where payment_id = ${paymentId}`;
  return Number(rows[0]!.count);
};

const membershipRoleOf = async (membershipId: string): Promise<string> => {
  const rows = await control.sql<{ membership_role: string }[]>`
    select membership_role from institution_memberships where id = ${membershipId}`;
  return rows[0]!.membership_role;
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
      (select id from finance_payments where receiving_institution_id in
        (select id from institutions where slug like ${slug}))`;
  await control.sql`
    delete from finance_payment_instruction_snapshots where payment_id in
      (select id from finance_payments where receiving_institution_id in
        (select id from institutions where slug like ${slug}))`;
  await control.sql`
    delete from finance_fee_accruals where payment_id in
      (select id from finance_payments where receiving_institution_id in
        (select id from institutions where slug like ${slug}))`;
  await control.sql`
    delete from finance_payments where receiving_institution_id in
      (select id from institutions where slug like ${slug})`;
  await control.sql`
    delete from competition_registrations where competition_id in
      (select id from competitions where slug like ${slug})`;
  await control.sql`delete from competitions where slug like ${slug}`;
  await control.sql`
    delete from finance_fee_rules where institution_id in
      (select id from institutions where slug like ${slug})`;
  await control.sql`
    delete from platform_ops_audit_logs where target_institution_id in
      (select id from institutions where slug like ${slug})`;
  await control.sql`
    delete from institution_audit_logs where institution_id in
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
      join institutions i on i.id = p.receiving_institution_id where i.slug like ${slug}
    union all
    select 'competition_categories', count(*) from competition_categories k
      join competitions c on c.id = k.competition_id where c.slug like ${slug}
    union all
    select 'institution_audit_logs', count(*) from institution_audit_logs a
      join institutions i on i.id = a.institution_id where i.slug like ${slug}
    union all
    select 'platform_ops_audit_logs', count(*) from platform_ops_audit_logs a
      join institutions i on i.id = a.target_institution_id where i.slug like ${slug}`;

  return Object.fromEntries(rows.map((row) => [row.table_name, Number(row.count)]));
};

const assertNothingSurvived = async (): Promise<void> => {
  const survivors = await countMarkedSurvivors();
  const leaked = Object.entries(survivors).filter(([, count]) => count > 0);
  expect(
    leaked,
    `this file commits real rows and left some behind: ${JSON.stringify(survivors)}`,
  ).toEqual([]);
};

// Runs one test body and always deletes what it committed. The purge comes before the survivor
// assertion, so a failing assertion cannot suppress the teardown.
const withCommittedRowsDeleted = async (body: () => Promise<void>): Promise<void> => {
  try {
    await body();
  } finally {
    await purgeMarkedRows();
    await assertNothingSurvived();
  }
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
    await assertNothingSurvived();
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
  "an institution suspension that freezes, under contention",
  () => {
    it("a proof that is being sent while the suspension starts is stored before the freeze", async () => {
      await withCommittedRowsDeleted(async () => {
        const fixture = await seedPayableRegistration();

        // The proof takes the participation lock, finds the competition not frozen and parks on the
        // registration row.
        const run = await withBarrierHolding(
          registrationRowOf(fixture.registrationId),
          async (track) => {
            const submitting = track(submitProofOn(racerOne, fixture));
            await awaitBlockedBy(racerOnePid, barrierPid, "the transfer proof");

            const suspending = track(suspendOn(racerTwo, fixture));
            await awaitParkedOrEnded(racerTwoPid, barrierPid, suspending, "the suspension");

            const frozenAtWhileSending = await frozenAtOf(fixture.competitionId);
            const isRowFreeWhileWaiting = await isCompetitionRowFree(fixture.competitionId);

            return { submitting, suspending, frozenAtWhileSending, isRowFreeWhileWaiting };
          },
        );

        expect(
          run.frozenAtWhileSending,
          "the freeze committed while the proof was being sent",
        ).toBeNull();
        // A suspension that writes the competition row before it holds the participation lock can
        // deadlock with a writer that holds the lock and then writes the row.
        expect(
          run.isRowFreeWhileWaiting,
          "the suspension wrote the competition row before it held the participation lock",
        ).toBe(true);
        expect(await run.submitting).toMatchObject({ ok: true });
        expect(await run.suspending).toMatchObject({ ok: true });
        expect(await proofCountOf(fixture.paymentId)).toBe(1);
        expect(await frozenAtOf(fixture.competitionId)).not.toBeNull();
      });
    }, 60_000);

    it("a proof that waits behind the suspension is refused and not stored", async () => {
      await withCommittedRowsDeleted(async () => {
        const fixture = await seedPayableRegistration();

        const run = await withBarrierHolding(
          participationLockOf(fixture.competitionId),
          async (track) => {
            const suspending = track(suspendOn(racerOne, fixture));
            await awaitBlockedBy(racerOnePid, barrierPid, "the suspension");

            const submitting = track(submitProofOn(racerTwo, fixture));
            await awaitBlockedBy(racerTwoPid, barrierPid, "the transfer proof");

            return { suspending, submitting };
          },
        );

        expect(await proofCountOf(fixture.paymentId)).toBe(0);
        expect(await frozenAtOf(fixture.competitionId)).not.toBeNull();
        expect(await run.suspending).toMatchObject({ ok: true });

        const submitted = await run.submitting;
        expect(submitted.ok).toBe(false);
        if (submitted.ok) return;
        expect(submitted.error).toBeInstanceOf(ManualProofError);
        expect(submitted.error).toMatchObject({ code: "competition_frozen", status: 409 });
      });
    }, 60_000);

    it("a publish that waits behind a suspension is refused and the row stays a draft", async () => {
      await withCommittedRowsDeleted(async () => {
        const workspace = await seedWorkspace();
        const draft = await seedPublishableDraft(workspace.institutionId);

        // The suspension parks on the competition's lock first, so the publish queues behind it
        // after its own checks have read an institution that is not suspended.
        const run = await withBarrierHolding(
          participationLockOf(draft.competitionId),
          async (track) => {
            const suspending = track(suspendOn(racerOne, workspace));
            await awaitBlockedBy(racerOnePid, barrierPid, "the suspension");

            const publishing = track(publishOn(racerTwo, draft));
            await awaitParkedOrEnded(racerTwoPid, barrierPid, publishing, "the publish");

            return { suspending, publishing };
          },
        );

        expect(await run.suspending).toMatchObject({ ok: true });
        const published = await run.publishing;
        expect(await statusOf(draft.competitionId)).toBe("draft");
        expect(published).toMatchObject({
          ok: false,
          error: { code: "institution_suspended", httpStatus: 403 },
        });
      });
    }, 60_000);

    it("a draft created while a suspension is uncommitted is not published beside it", async () => {
      await withCommittedRowsDeleted(async () => {
        const workspace = await seedWorkspace();

        // The draft does not exist when the suspension takes its competition locks, so only the
        // institution row stands between its publish and the uncommitted suspension.
        const run = await withSuspensionUncommitted(workspace, async (track) => {
          const draft = await seedPublishableDraft(workspace.institutionId);
          const publishing = track(publishOn(racerTwo, draft));
          await awaitParkedOrEnded(racerTwoPid, racerOnePid, publishing, "the publish");
          const publishBlockers = await transitiveBlockersOf(racerTwoPid);

          return { draft, publishing, publishBlockers };
        });

        const { draft, publishing, publishBlockers } = run.seen;
        expect(await run.suspending).toMatchObject({ ok: true });
        const published = await publishing;
        expect(await statusOf(draft.competitionId)).toBe("draft");
        expect(publishBlockers).toContain(racerOnePid);
        expect(published).toMatchObject({
          ok: false,
          error: { code: "institution_suspended", httpStatus: 403 },
        });
      });
    }, 60_000);

    it("a suspension that waits behind a publish freezes the competition just published", async () => {
      await withCommittedRowsDeleted(async () => {
        const workspace = await seedWorkspace();
        const draft = await seedPublishableDraft(workspace.institutionId);

        // The publish takes the competition's lock and parks on the row it is about to write.
        const run = await withBarrierHolding(
          competitionRowOf(draft.competitionId),
          async (track) => {
            const publishing = track(publishOn(racerOne, draft));
            await awaitBlockedBy(racerOnePid, barrierPid, "the publish");

            const suspending = track(suspendOn(racerTwo, workspace));
            await awaitParkedOrEnded(racerTwoPid, barrierPid, suspending, "the suspension");

            return { publishing, suspending };
          },
        );

        expect(await run.publishing).toMatchObject({ ok: true });
        expect(await run.suspending).toMatchObject({ ok: true });
        expect(await statusOf(draft.competitionId)).toBe("published");
        expect(await frozenAtOf(draft.competitionId)).not.toBeNull();
      });
    }, 60_000);

    it("a report freeze lifted while the suspension waits leaves the organizer no note and no date", async () => {
      await withCommittedRowsDeleted(async () => {
        const workspace = await seedWorkspace();
        const [firstId, secondId] = [
          (await seedCompetition(workspace.institutionId)).competitionId,
          (await seedCompetition(workspace.institutionId)).competitionId,
        ].sort();
        const ownerId = await seedUser("owner", { isRecruiter: true });
        await control.db.insert(schema.institutionMemberships).values({
          institutionId: workspace.institutionId,
          userId: ownerId,
          membershipRole: "institution_owner",
          status: "active",
        });
        const reporterId = await seedUser("reporter");
        const [report] = await control.db
          .insert(schema.competitionReports)
          .values({ competitionId: secondId!, reporterUserId: reporterId, reason: "penipuan" })
          .returning({ id: schema.competitionReports.id });

        // The suspension parks on the lowest lock, so the second competition's lock is free while
        // staff freeze it for the report and lift that freeze.
        const run = await withBarrierHolding(participationLockOf(firstId!), async (track) => {
          const suspending = track(suspendOn(racerOne, workspace));
          await awaitBlockedBy(racerOnePid, barrierPid, "the suspension");

          await freezeCompetition(
            workspace.staffId,
            secondId!,
            {
              reportIds: [report!.id],
              guidelineItem: "identitas-benar",
              note: "Laporan sedang kami periksa.",
            },
            racerTwo.db as never,
          );
          await liftCompetitionFreeze(
            workspace.staffId,
            secondId!,
            { note: "Tidak terbukti." },
            racerTwo.db as never,
          );

          return { suspending };
        });

        expect(await run.suspending).toMatchObject({ ok: true });
        const notice = await getOrganizerFreezeNotice(ownerId, secondId!, control.db as never);
        expect(notice).toMatchObject({ staffNote: null, decisionDueAt: null });
        const queue = await listReportQueue(workspace.staffId, control.db as never);
        expect(queue.frozen.find((entry) => entry.competitionId === secondId)).toMatchObject({
          frozenWithSuspension: true,
        });
      });
    }, 60_000);

    it("a suspension and a role change of the same institution both finish", async () => {
      await withCommittedRowsDeleted(async () => {
        const workspace = await seedWorkspace();
        const competitionIds = [
          (await seedCompetition(workspace.institutionId)).competitionId,
          (await seedCompetition(workspace.institutionId)).competitionId,
        ].sort((left, right) => (left < right ? -1 : 1));
        const ownerId = await seedUser("owner", { isRecruiter: true });
        const memberId = await seedUser("member", { isRecruiter: true });
        await control.db.insert(schema.institutionMemberships).values({
          institutionId: workspace.institutionId,
          userId: ownerId,
          membershipRole: "institution_owner",
          status: "active",
        });
        const [membership] = await control.db
          .insert(schema.institutionMemberships)
          .values({
            institutionId: workspace.institutionId,
            userId: memberId,
            membershipRole: "institution_member",
            status: "active",
          })
          .returning({ id: schema.institutionMemberships.id });

        // The role change parks on the first competition lock while it holds the ownership lock, and
        // the suspension parks behind it.
        const run = await withBarrierHolding(
          participationLockOf(competitionIds[0]!),
          async (track) => {
            const changing = track(
              changeMemberRole(
                ownerId,
                workspace.slug,
                membership!.id,
                "institution_staff",
                racerOne.db as never,
              ),
            );
            await awaitBlockedBy(racerOnePid, barrierPid, "the role change");

            const suspending = track(suspendOn(racerTwo, workspace));
            await awaitBlockedBy(racerTwoPid, barrierPid, "the suspension");

            return { changing, suspending };
          },
        );

        const outcomes = [await run.changing, await run.suspending];
        for (const outcome of outcomes) {
          expect(outcome).not.toMatchObject({ error: { cause: { code: DEADLOCK_CODE } } });
          expect(outcome).not.toMatchObject({ error: { code: DEADLOCK_CODE } });
          expect(outcome).toMatchObject({ ok: true });
        }
        expect(await membershipRoleOf(membership!.id)).toBe("institution_staff");
        for (const competitionId of competitionIds) {
          expect(await frozenAtOf(competitionId)).not.toBeNull();
        }
      });
    }, 60_000);

    it("a suspension whose competitions grow while it takes its locks asks for a retry and writes nothing", async () => {
      await withCommittedRowsDeleted(async () => {
        const workspace = await seedWorkspace();
        const first = await seedCompetition(workspace.institutionId);

        // The suspension has read its competitions and waits for the lock of the first one, and the
        // second one commits before it reads them again.
        const run = await withBarrierHolding(
          participationLockOf(first.competitionId),
          async (track) => {
            const suspending = track(suspendOn(racerOne, workspace));
            await awaitBlockedBy(racerOnePid, barrierPid, "the suspension");
            const second = await seedCompetition(workspace.institutionId);

            return { suspending, second };
          },
        );

        expect(await run.suspending).toMatchObject({
          ok: false,
          error: { code: "institution_suspend_retry", status: 409 },
        });
        const [institution] = await control.sql<{ suspended_at: string | null }[]>`
          select suspended_at from institutions where id = ${workspace.institutionId}`;
        expect(institution!.suspended_at).toBeNull();
        for (const { competitionId } of [first, run.second]) {
          expect(await statusOf(competitionId)).toBe("published");
          expect(await frozenAtOf(competitionId)).toBeNull();
        }
      });
    }, 60_000);
  },
);
