// @vitest-environment node
//
// THE RACE THE ROLLBACK-WRAPPED SUITE STRUCTURALLY CANNOT RUN.
//
// `account-deidentification-db.integration.test.ts` opens ONE connection and wraps every test in a
// transaction it always rolls back. That is the right shape for constraint proofs and the wrong
// shape for a concurrency proof, for two reasons that are both fatal: a second connection cannot see
// uncommitted rows, so there is nothing to contend over; and one connection cannot block on itself,
// so `FOR UPDATE` never waits and a removed lock looks identical to a working one.
//
// So this file COMMITS. Everything it writes is real, and everything it writes is deleted again.
//
// WHAT THE BARRIER PROVES, AND WHAT IT DOES NOT. A third connection takes the target's `users` row
// first, and both racers are then confirmed PARKED on that row by polling `pg_blocking_pids` — an
// observation of the database's own wait graph, with a deadline, not a sleep.
//
// PARKING ALONE DOES NOT PROVE THE LOCK, and this file was written believing it did. Remove the
// `for update` and both racers still park — the compare-and-set writes that same row a few statements
// later, so they simply queue there instead, and `pg_blocking_pids` reports the barrier for both.
// That was measured rather than reasoned about, and the assertion below is what the measurement
// bought: the parked backend's own `query` is read from `pg_stat_activity`, so a racer queued at the
// lock is distinguishable from one queued at the write the lock exists to precede.
//
// THE OUTCOME IS DETERMINISTIC WITHOUT THE LOCK, and saying so is the point. The compare-and-set
// (`where id = U and status <> 'deactivated'`) settles the winner whether or not the row was locked
// first, so the barrier is what makes the LOCK observable, not what makes the assertion true. The
// assertion at the end is therefore a proof of the CAS; the parking poll above it is the proof of
// the lock. They are two claims, and this file does not let one stand in for the other.

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import * as schema from "@/server/db/schema";

/**
 * The one seam, drawn at object storage rather than at anything this file exists to measure. The
 * action deletes objects between the rehearsal and the commit and there is no R2 here, so without
 * this the racers would fail on a missing bucket long before they reached the row they contend over.
 * Only the three calls that reach the network are replaced.
 */
const r2 = vi.hoisted(() => ({
  objects: [] as string[],
  deleted: [] as string[],
  /**
   * A test that needs the run to STOP between its rehearsal and its commit sets both of these: the
   * first object delete calls `onStorage`, and the delete does not resolve until `storageGate` does.
   * The run's three stages are what the de-identify-versus-unsuspend race turns on — a run held here
   * has finished its rehearsal (so it holds neither lock) and has not opened the transaction that
   * commits — and it cannot be observed from the outside without a seam.
   */
  onStorage: null as null | (() => void),
  storageGate: null as null | Promise<void>,
  /** A delete of this key is refused, with an error that quotes the key as storage does. */
  failingKey: null as null | string,
  /** Runs before each delete, for a test that reads what the database holds at that moment. */
  beforeDelete: null as null | ((key: string) => Promise<void>),
}));

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  listObjects: async (prefix: string) =>
    r2.objects.filter((key) => key.startsWith(prefix)).map((key) => ({ key, lastModified: null })),
  deleteObject: async (key: string) => {
    r2.deleted.push(key);
    await r2.beforeDelete?.(key);

    const notifier = r2.onStorage;
    r2.onStorage = null;
    notifier?.();

    if (r2.storageGate) await r2.storageGate;
    if (key === r2.failingKey) throw new Error(`delete of ${key} failed`);

    const at = r2.objects.indexOf(key);
    if (at !== -1) r2.objects.splice(at, 1);
  },
  headObject: async () => ({ sizeBytes: 9 }),
  readObjectHead: async () => new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueInstitutionInvitationDispatch: vi.fn().mockResolvedValue({}),
  enqueueCompetitionSearchSync: vi.fn().mockResolvedValue({}),
  enqueueSubmissionReceived: vi.fn().mockResolvedValue({}),
}));

vi.mock("@/server/notifications/organizer-activity-batch", () => ({
  recordOrganizerActivityQuietly: vi.fn(async () => undefined),
}));

import { deidentifyAccount, DeidentificationError } from "./account-deidentification-service";
import { logger } from "@/lib/logger";
import { createOrReplaceSubmission } from "@/server/submissions/submission-service";
import { finalizeRequestDocumentUpload } from "@/server/registration-documents/registration-document-service";
import { DEIDENTIFIED_TEXT } from "./deidentified-identity";
import { changeMemberRole, removeMember } from "@/server/institution-members/member-service";
import {
  acceptInstitutionInvitationForUser,
  createInstitutionInvitation,
} from "@/server/institution-invitations/invitation-service";
import { MemberError } from "@/server/institution-members/member-core";
import { InstitutionInvitationError } from "@/server/institution-invitations/invitation-core";
import { unsuspendUser } from "@/server/moderation/moderation-service";
import { ModerationError } from "@/server/moderation/moderation-core";

/**
 * Every row this file creates carries this marker in an institution slug or a username, and the
 * sweep below finds them through it.
 *
 * THE MARKER HAS TO LIVE SOMEWHERE THE ACTION DOES NOT OVERWRITE. The target's username becomes
 * `deleted-<id>` and its email `deleted+<id>@deleted.invalid`, so neither can identify a tombstone a
 * killed run left behind. An institution the target owned alone has its slug rewritten the same way.
 * What survives is the membership row, revoked rather than deleted, joined to an institution the
 * operator owns, which is not a de-identification target and keeps its slug.
 *
 * That chain is the recovery mechanism for the case a signal handler cannot cover. A handler runs on
 * SIGINT; nothing runs on SIGKILL or on a laptop closing mid-run, and a harness that commits real
 * rows has to survive being killed. So the sweep runs at `beforeAll` to clear anything a PREVIOUS run
 * left behind, and again at the end.
 */
const MARKER = "deidentrace";

const CONNECT_OPTIONS = {
  // One connection per participant, and never recycled: the barrier depends on a racer's queries
  // landing on the backend whose pid was captured. A pool would move a query to a different backend
  // and the barrier would wait for a block that had already happened somewhere else.
  max: 1,
  idle_timeout: 0,
} as const;

type Connection = {
  label: string;
  sql: postgres.Sql;
  db: ReturnType<typeof drizzle<typeof schema>>;
};

const openConnection = (label: string): Connection => {
  const client = postgres(TEST_DATABASE_URL!, CONNECT_OPTIONS);

  return { label, sql: client, db: drizzle(client, { schema }) };
};

const BARRIER_TIMEOUT_MS = 10_000;
const BARRIER_POLL_MS = 10;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const backendPidOf = async (connection: Connection): Promise<number> => {
  const rows = await connection.sql<{ pid: number }[]>`select pg_backend_pid() as pid`;

  return Number(rows[0]!.pid);
};

/**
 * Everything `waiterPid` is waiting on, transitively.
 *
 * TRANSITIVE, and that is not gold-plating: Postgres points the first waiter at the row's holder and
 * the second waiter at the FIRST WAITER's tuple lock, so a direct-membership check reads a correctly
 * formed queue as no queue at all.
 */
const transitiveBlockersOf = async (control: Connection, waiterPid: number): Promise<number[]> => {
  const rows = await control.sql<{ pid: number }[]>`
    with recursive chain(pid) as (
      select unnest(pg_blocking_pids(${waiterPid}))
      union
      select unnest(pg_blocking_pids(chain.pid)) from chain
    )
    select pid from chain`;

  return rows.map((row) => Number(row.pid));
};

/**
 * The wait graph, polled until every pid is blocked — transitively — by `blockerPid`.
 *
 * Returns the chains rather than asserting them, so each caller names its own failure: the two
 * guards this file contends over are different locks, and one shared message would name the wrong
 * one.
 */
const chainsOnceParked = async (
  pids: readonly number[],
  blockerPid: number,
): Promise<number[][]> => {
  const deadline = Date.now() + BARRIER_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const chains = await Promise.all(pids.map((pid) => transitiveBlockersOf(control, pid)));

    if (chains.every((chain) => chain.includes(blockerPid))) break;

    await sleep(BARRIER_POLL_MS);
  }

  return Promise.all(pids.map((pid) => transitiveBlockersOf(control, pid)));
};

/** The statement each parked backend is stopped on, read from the database rather than assumed. */
const parkedStatementsOf = async (
  pids: readonly number[],
): Promise<{ pid: number; query: string | null }[]> =>
  control.sql<{ pid: number; query: string | null }[]>`
    select pid, query from pg_stat_activity where pid = any(${pids})`;

/**
 * Remove everything this harness created, found through the marker.
 *
 * Ordered by the foreign keys rather than by hope: the audit rows name the target, the memberships
 * name both the institution and the target, and an institution cannot go before its memberships.
 */
const sweep = async (connection: Connection): Promise<void> => {
  // `tx.unsafe` rather than a tagged template: this repository types its connection as
  // `postgres.Sql`, and the transaction handle that `begin` hands the callback is not callable
  // under that type. This is the shape the existing race suite uses.
  await connection.sql.begin(async (tx) => {
    // The competitions a test planted under a marked institution, and the teams, registrations and
    // document requests hanging off them, which must go before the users they name.
    const competitionSlugPattern = [`${MARKER}-comp-%`];
    await tx.unsafe(
      `delete from competition_document_request_files
       where request_id in (
         select request.id from competition_document_requests request
         join competition_registrations registration on registration.id = request.registration_id
         join competitions competition on competition.id = registration.competition_id
         where competition.slug like $1)`,
      competitionSlugPattern,
    );
    await tx.unsafe(
      `delete from competition_document_requests
       where registration_id in (
         select registration.id from competition_registrations registration
         join competitions competition on competition.id = registration.competition_id
         where competition.slug like $1)`,
      competitionSlugPattern,
    );
    await tx.unsafe(
      `delete from competition_registrations
       where competition_id in (select id from competitions where slug like $1)`,
      competitionSlugPattern,
    );
    await tx.unsafe(
      `delete from team_memberships
       where team_id in (
         select team.id from teams team
         join competitions competition on competition.id = team.competition_id
         where competition.slug like $1)`,
      competitionSlugPattern,
    );
    await tx.unsafe(
      `delete from teams
       where competition_id in (select id from competitions where slug like $1)`,
      competitionSlugPattern,
    );
    await tx.unsafe(`delete from competitions where slug like $1`, competitionSlugPattern);

    await tx.unsafe(
      `delete from platform_ops_audit_logs
       where target_user_id in (
               select user_id from institution_memberships
               where institution_id in (select id from institutions where slug like $1)
             )
          or actor_user_id in (select id from users where username like $2)`,
      [`${MARKER}-%`, `${MARKER}%`],
    );

    await tx.unsafe(
      `delete from institution_memberships
       where institution_id in (select id from institutions where slug like $1)
          or user_id in (select id from users where username like $2)`,
      [`${MARKER}-%`, `${MARKER}%`],
    );

    await tx.unsafe(`delete from institutions where slug like $1`, [`${MARKER}-%`]);

    await tx.unsafe(`delete from users where username like $1`, [`${MARKER}%`]);
  });
};

let control: Connection;
let barrier: Connection;
let racerOne: Connection;
let racerTwo: Connection;

const openRaceConnections = (): void => {
  control = openConnection("control");
  barrier = openConnection("barrier");
  racerOne = openConnection("racer-one");
  racerTwo = openConnection("racer-two");
};

const closeRaceConnections = async (): Promise<void> => {
  for (const connection of [racerTwo, racerOne, barrier, control]) {
    await connection?.sql.end({ timeout: 5 });
  }
};

const OWNER_MEMBERSHIP_LOCK_NAMESPACE = "inst_owner_membership:";

/**
 * THE BARRIER TAKES THE OWNER-MEMBERSHIP LOCK'S KEY ITSELF. It has to: an advisory lock cannot be released
 * transaction-scoped and re-taken, and the property under test is that a racer STOPS at the lock —
 * before the count it protects. A racer parked on the advisory lock is that observation; a racer
 * that runs past it is the defect, and it is the same defect whether the call was removed or moved.
 */
const parkOnOwnerMembershipLock = async (
  institutionId: string,
  launch: () => Promise<PromiseSettledResult<unknown>[]>,
): Promise<PromiseSettledResult<unknown>[]> => {
  const barrierPid = await backendPidOf(barrier);
  let race: Promise<PromiseSettledResult<unknown>[]> | undefined;

  await barrier.sql.begin(async (tx) => {
    await tx.unsafe(`select pg_advisory_xact_lock(hashtext($1))`, [
      `${OWNER_MEMBERSHIP_LOCK_NAMESPACE}${institutionId}`,
    ]);

    const racerPids = [await backendPidOf(racerOne), await backendPidOf(racerTwo)];

    race = launch();

    // PARKED means blocked, transitively, by the barrier's own backend. A racer that never takes
    // the lock runs straight past it and is never blocked at all, so this poll running out is the
    // failure that names the missing call.
    const blockers = await chainsOnceParked(racerPids, barrierPid);

    for (const [index, chain] of blockers.entries()) {
      expect(
        chain,
        `racer ${index + 1} never parked on the institution's owner-membership lock: the operation ` +
          `is not taking it, or is taking it after the owner count it protects`,
      ).toContain(barrierPid);
    }

    // WHICH STATEMENT IS BLOCKED, not merely that one is — the same distinction the row-lock test
    // has to make, and for the same reason: a racer blocked anywhere downstream of the
    // barrier still reports it, so only the parked statement itself says the racer stopped AT the
    // lock rather than after the count.
    const parkedStatements = await parkedStatementsOf(racerPids);

    for (const row of parkedStatements) {
      expect(
        row.query ?? "",
        `a racer is parked on \`${row.query}\` rather than on the institution's owner-membership ` +
          `lock: the operation is not taking it before the owner count it protects`,
      ).toMatch(/pg_advisory_xact_lock/);
    }

    // The de-identification deletes objects between its rehearsal and its commit, so a racer parked
    // in its rehearsal cannot have deleted anything yet — a claim the barrier makes observable
    // rather than merely stated.
    expect(r2.deleted, "a racer deleted objects before the lock it should be parked on").toEqual(
      [],
    );
  });

  return race!;
};

type RaceHost = { id: string; username: string };
type RaceWorkspace = { id: string; slug: string };
type MembershipRole = (typeof schema.institutionMemberships.$inferInsert)["membershipRole"];

// Short on purpose: an invitee is addressed by username, and a username is at most 30 characters
// with the marker and a five letter label already taking 18 of them.
const newRaceSuffix = (): string =>
  `${Date.now().toString(36)}${Math.floor(Math.random() * 1e3).toString(36)}`;

const plantRaceHost = async (label: string, suffix: string): Promise<RaceHost> => {
  const id = randomUUID();
  const username = `${MARKER}_${label}_${suffix}`;

  await control.db.insert(schema.users).values({
    id,
    email: `${MARKER}-${label}-${suffix}@example.test`,
    username,
    name: "Race Host",
    candidateVerifiedAt: new Date(),
    recruiterVerifiedAt: new Date(),
    recruiterVerificationTier: "minimal",
  });

  return { id, username };
};

const plantRaceWorkspace = async (label: string, suffix: string): Promise<RaceWorkspace> => {
  const id = randomUUID();
  const slug = `${MARKER}-${label}-${suffix}`;

  await control.db.insert(schema.institutions).values({
    id,
    slug,
    institutionType: "company",
    displayName: "Race Institution",
    status: "active",
  });

  return { id, slug };
};

const plantRaceMembership = async (
  institutionId: string,
  userId: string,
  membershipRole: MembershipRole,
): Promise<string> => {
  const id = randomUUID();

  await control.db.insert(schema.institutionMemberships).values({
    id,
    institutionId,
    userId,
    membershipRole,
    status: "active",
  });

  return id;
};

const readMembershipOf = async (institutionId: string, userId: string) => {
  const rows = await control.sql<{ status: string; membership_role: string }[]>`
    select status, membership_role from institution_memberships
    where institution_id = ${institutionId} and user_id = ${userId}`;

  return rows[0];
};

describe.skipIf(skipWithoutDatabase)("deidentifyAccount under concurrency", () => {
  beforeAll(async () => {
    openRaceConnections();
    await sweep(control);
  });

  afterAll(async () => {
    await sweep(control);
    await closeRaceConnections();
  });

  // A gate left open by a failing test would hold the next test's storage stage for its whole
  // timeout, turning one failure into two.
  afterEach(() => {
    r2.onStorage = null;
    r2.storageGate = null;
    r2.failingKey = null;
  });

  it("parks both racers on the target's row, then lets exactly one of them finish", async () => {
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
    const operator = randomUUID();
    const target = randomUUID();
    const institution = randomUUID();
    const targetUsername = `${MARKER}_${suffix}`;

    await control.db.insert(schema.users).values([
      {
        id: operator,
        email: `${MARKER}-ops-${suffix}@example.test`,
        username: `${MARKER}_ops_${suffix}`,
        name: "Race Operator",
        role: "platform_ops",
        candidateVerifiedAt: new Date(),
      },
      {
        id: target,
        email: `${MARKER}-${suffix}@example.test`,
        username: targetUsername,
        name: "Race Target",
        candidateVerifiedAt: new Date(),
      },
    ]);

    // A NON-personal institution owned by the operator, with the target as a plain member. The
    // target owns nothing, so the last-owner refusal does not apply, and the membership row is the
    // marker carrier the sweep reads.
    await control.db.insert(schema.institutions).values({
      id: institution,
      // Not the target's username slot, which would make the deletion refuse.
      slug: `${MARKER}-w-${suffix}`,
      institutionType: "company",
      displayName: "Race Institution",
      status: "active",
    });

    await control.db.insert(schema.institutionMemberships).values([
      {
        id: randomUUID(),
        institutionId: institution,
        userId: operator,
        membershipRole: "institution_owner",
        status: "active",
      },
      {
        id: randomUUID(),
        institutionId: institution,
        userId: target,
        membershipRole: "institution_member",
        status: "active",
      },
    ]);

    r2.objects = [`avatars/${target}/a.jpg`];
    r2.deleted = [];

    const barrierPid = await backendPidOf(barrier);
    const input = { confirmUsername: targetUsername, reason: "permintaan pemilik" };

    // Declared out here because the racers must be LAUNCHED inside the barrier and AWAITED after it
    // is released. Awaiting them in the callback would hold the row these two are waiting for, which
    // is the deadlock the barrier exists to create deliberately rather than accidentally.
    let race: Promise<PromiseSettledResult<unknown>[]> | undefined;

    await barrier.sql.begin(async (tx) => {
      await tx.unsafe(`select id from users where id = $1 for update`, [target]);

      const racerPids = [await backendPidOf(racerOne), await backendPidOf(racerTwo)];

      race = Promise.allSettled([
        deidentifyAccount(operator, target, input, racerOne.db),
        deidentifyAccount(operator, target, input, racerTwo.db),
      ]);

      // PARKED means each racer is blocked, transitively, by the barrier's own backend. Without the
      // `for update` in the writing transaction neither ever blocks and this poll runs out, which is
      // the failure that names the missing lock.
      const blockers = await chainsOnceParked(racerPids, barrierPid);

      for (const [index, chain] of blockers.entries()) {
        expect(
          chain,
          `racer ${index + 1} never parked on the target's row: the writing transaction is not ` +
            `taking it with \`for update\`, or is taking it after the checks it protects`,
        ).toContain(barrierPid);
      }

      // WHICH STATEMENT IS BLOCKED, not merely that one is. A racer that never takes the row lock
      // still parks on the target eventually — the compare-and-set writes that same row, so it waits
      // there instead — and a poll that only asks "is this backend waiting on the barrier" reports
      // that as a pass. Reading the parked statement from `pg_stat_activity` is what separates the
      // two: this asserts the racers stopped at the LOCKS, before the checks and writes they protect,
      // which is the property `for update` is there to provide.
      //
      // TWO LOCKS, ONE BARRIER. The barrier holds the row, and the institution's owner-membership
      // lock is taken before it, so the racer that gets there first holds that lock for as long as it
      // waits here and the other one queues behind it — legitimately parked on a lock, and not on the
      // target's row. Only one racer can therefore be at the row, which is why the row assertion is
      // "some racer" rather than "every racer".
      const parkedStatements = await parkedStatementsOf(racerPids);

      for (const row of parkedStatements) {
        expect(
          row.query ?? "",
          `a racer is parked on \`${row.query}\` rather than on a lock: the writing transaction has ` +
            `run past both locks and is waiting at the write the row lock exists to precede`,
        ).toMatch(/for update|pg_advisory_xact_lock/i);
      }

      expect(
        parkedStatements.some((row) => /for update/i.test(row.query ?? "")),
        `no racer is parked on the target's row lock: the writing transaction is not taking the row ` +
          `with \`for update\` before the checks it protects`,
      ).toBe(true);

      // Storage runs after the rehearsal, so a racer parked in its rehearsal cannot have deleted
      // anything yet — a claim the barrier makes observable rather than merely stated.
      expect(r2.deleted).toEqual([]);
    });

    const results = await race!;

    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");

    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    const refusal = (rejected[0] as PromiseRejectedResult).reason;

    expect(refusal).toBeInstanceOf(DeidentificationError);
    expect((refusal as DeidentificationError).code).toBe("deidentify_already_done");
    expect((refusal as DeidentificationError).status).toBe(409);

    const surviving = await control.sql<{ status: string }[]>`
      select status from users where id = ${target}`;

    expect(surviving.length).toBe(1);
    expect(surviving[0]!.status).toBe("deactivated");

    const audit = await control.sql<{ n: number }[]>`
      select count(*)::int as n from platform_ops_audit_logs
      where target_user_id = ${target} and event_type = 'account_deidentified'`;

    expect(audit[0]!.n, "the losing racer wrote an audit row of its own").toBe(1);
  }, 60_000);

  /**
   * The owner count is a count of OTHER rows, so the row lock above cannot serialize it: two
   * transactions that each revoke a different co-owner's membership never touch the same row. What
   * serializes them is the institution-keyed advisory lock
   * (`@/server/institution-members/owner-membership-lock`), and these two tests are what makes it
   * observable.
   */
  it("lets exactly one of two co-owners be de-identified, and refuses the other", async () => {
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
    const operator = randomUUID();
    const ownerOne = randomUUID();
    const ownerTwo = randomUUID();
    const staff = randomUUID();
    const institution = randomUUID();
    const ownerOneUsername = `${MARKER}_one_${suffix}`;
    const ownerTwoUsername = `${MARKER}_two_${suffix}`;

    await control.db.insert(schema.users).values([
      {
        id: operator,
        email: `${MARKER}-ops2-${suffix}@example.test`,
        username: `${MARKER}_ops2_${suffix}`,
        name: "Race Operator",
        role: "platform_ops",
        candidateVerifiedAt: new Date(),
      },
      {
        id: ownerOne,
        email: `${MARKER}-one-${suffix}@example.test`,
        username: ownerOneUsername,
        name: "Owner One",
        candidateVerifiedAt: new Date(),
      },
      {
        id: ownerTwo,
        email: `${MARKER}-two-${suffix}@example.test`,
        username: ownerTwoUsername,
        name: "Owner Two",
        candidateVerifiedAt: new Date(),
      },
      {
        id: staff,
        email: `${MARKER}-staff2-${suffix}@example.test`,
        username: `${MARKER}_staff2_${suffix}`,
        name: "Staff",
        candidateVerifiedAt: new Date(),
      },
    ]);

    // Two owners and a staff member: each owner is the last owner only if the other's membership is
    // gone, which is exactly the state the missing lock makes reachable. The staff member is what
    // makes the second run a refusal, because an owner left with nobody else is scrubbed instead.
    await control.db.insert(schema.institutions).values({
      id: institution,
      slug: `${MARKER}-${suffix}`,
      institutionType: "company",
      displayName: "Race Institution",
      status: "active",
    });

    await control.db.insert(schema.institutionMemberships).values([
      {
        id: randomUUID(),
        institutionId: institution,
        userId: ownerOne,
        membershipRole: "institution_owner",
        status: "active",
      },
      {
        id: randomUUID(),
        institutionId: institution,
        userId: ownerTwo,
        membershipRole: "institution_owner",
        status: "active",
      },
      {
        id: randomUUID(),
        institutionId: institution,
        userId: staff,
        membershipRole: "institution_staff",
        status: "active",
      },
    ]);

    r2.objects = [`avatars/${ownerOne}/a.jpg`, `avatars/${ownerTwo}/a.jpg`];
    r2.deleted = [];

    const results = await parkOnOwnerMembershipLock(institution, () =>
      Promise.allSettled([
        deidentifyAccount(
          operator,
          ownerOne,
          { confirmUsername: ownerOneUsername, reason: "permintaan pemilik" },
          racerOne.db,
        ),
        deidentifyAccount(
          operator,
          ownerTwo,
          { confirmUsername: ownerTwoUsername, reason: "permintaan pemilik" },
          racerTwo.db,
        ),
      ]),
    );

    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");

    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    const refusal = (rejected[0] as PromiseRejectedResult).reason;

    expect(refusal).toBeInstanceOf(DeidentificationError);
    expect((refusal as DeidentificationError).code).toBe("deidentify_last_owner");
    expect((refusal as DeidentificationError).status).toBe(409);

    const owners = await control.sql<{ n: number }[]>`
      select count(*)::int as n from institution_memberships
      where institution_id = ${institution}
        and membership_role = 'institution_owner'
        and status = 'active'`;

    expect(owners[0]!.n, "the institution was left with no active owner").toBe(1);
  }, 60_000);

  it("refuses whichever of a de-identification and a step down would leave the institution ownerless", async () => {
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
    const operator = randomUUID();
    const ownerOne = randomUUID();
    const ownerTwo = randomUUID();
    const institution = randomUUID();
    const slug = `${MARKER}-both-${suffix}`;
    const ownerOneUsername = `${MARKER}_both1_${suffix}`;
    const ownerTwoMembership = randomUUID();

    await control.db.insert(schema.users).values([
      {
        id: operator,
        email: `${MARKER}-ops3-${suffix}@example.test`,
        username: `${MARKER}_ops3_${suffix}`,
        name: "Race Operator",
        role: "platform_ops",
        candidateVerifiedAt: new Date(),
      },
      {
        id: ownerOne,
        email: `${MARKER}-both1-${suffix}@example.test`,
        username: ownerOneUsername,
        name: "Owner One",
        candidateVerifiedAt: new Date(),
        recruiterVerifiedAt: new Date(),
        recruiterVerificationTier: "minimal",
      },
      {
        id: ownerTwo,
        email: `${MARKER}-both2-${suffix}@example.test`,
        username: `${MARKER}_both2_${suffix}`,
        name: "Owner Two",
        candidateVerifiedAt: new Date(),
        recruiterVerifiedAt: new Date(),
        recruiterVerificationTier: "minimal",
      },
    ]);

    await control.db.insert(schema.institutions).values({
      id: institution,
      slug,
      institutionType: "company",
      displayName: "Race Institution",
      status: "active",
    });

    await control.db.insert(schema.institutionMemberships).values([
      {
        id: randomUUID(),
        institutionId: institution,
        userId: ownerOne,
        membershipRole: "institution_owner",
        status: "active",
      },
      {
        id: ownerTwoMembership,
        institutionId: institution,
        userId: ownerTwo,
        membershipRole: "institution_owner",
        status: "active",
      },
    ]);

    r2.objects = [`avatars/${ownerOne}/a.jpg`];
    r2.deleted = [];

    const results = await parkOnOwnerMembershipLock(institution, () =>
      Promise.allSettled([
        deidentifyAccount(
          operator,
          ownerOne,
          { confirmUsername: ownerOneUsername, reason: "permintaan pemilik" },
          racerOne.db,
        ),
        changeMemberRole(ownerTwo, slug, ownerTwoMembership, "institution_staff", racerTwo.db),
      ]),
    );

    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results
      .filter((result) => result.status === "rejected")
      .map((result) => (result as PromiseRejectedResult).reason);

    // WHICH operation loses is a coin toss and the test does not pretend otherwise: the advisory lock
    // orders the two. A step down that goes first leaves the deletion a single remaining owner, and a
    // deletion that goes first leaves no other acting owner to step down beside. What is not a coin toss is that
    // exactly one of them is refused and that the institution still has an owner afterwards.
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    const refusal = rejected[0];

    expect(
      (refusal instanceof DeidentificationError && refusal.code === "deidentify_last_owner") ||
        (refusal instanceof MemberError && refusal.code === "member_last_acting_owner"),
      `the losing operation was refused for the wrong reason: ${String(refusal)}`,
    ).toBe(true);

    const owners = await control.sql<{ n: number }[]>`
      select count(*)::int as n from institution_memberships
      where institution_id = ${institution}
        and membership_role = 'institution_owner'
        and status = 'active'`;

    expect(owners[0]!.n, "the institution was left with no active owner").toBe(1);
  }, 60_000);

  /**
   * THE GAP BETWEEN THE REHEARSAL AND THE COMMIT IS THE SEAM, and it is the only one available.
   *
   * The two tests below are both about an operation that arrives while a de-identification is
   * running, and what makes them deterministic is that the run is stopped in a place the test can
   * stand: its rehearsal has finished, so it holds neither the target's row nor any institution's
   * owner-membership lock, and it has not yet opened the transaction that commits. Nothing outside
   * the run can observe that moment — a sleep would be a guess, and the guess is the flake — but the
   * storage stage is where the run is guaranteed to be, and the mocked `deleteObject` above is what
   * holds it there.
   *
   * The barrier then takes `holdStatement` and the gate is released, so the run's commit transaction
   * queues on the barrier. `second` is launched only once that has happened, which puts it behind
   * the run rather than beside it: whichever lock is held, the queue is FIFO, and the assertion the
   * tests turn on is the statement the second operation is parked ON.
   */
  const raceAgainstTheCommit = async (options: {
    holdStatement: string;
    holdParams: string[];
    /** The de-identification, launched by this helper before the barrier takes `holdStatement`. */
    launchHeld: () => Promise<unknown>;
    /** The operation that arrives while the run waits to commit. */
    launchSecond: () => Promise<unknown>;
  }): Promise<{
    held: PromiseSettledResult<unknown>;
    second: PromiseSettledResult<unknown>;
    /** The statement `second` was parked on, read from `pg_stat_activity` while it was parked. */
    parkedOn: string;
  }> => {
    let releaseGate = (): void => {};
    r2.storageGate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });

    let reachedStorage = (): void => {};
    const inStorage = new Promise<void>((resolve) => {
      reachedStorage = resolve;
    });
    r2.onStorage = reachedStorage;

    const barrierPid = await backendPidOf(barrier);
    const heldPid = await backendPidOf(racerOne);
    const secondPid = await backendPidOf(racerTwo);

    const held = options.launchHeld();
    // Attached at launch: an operation that refuses before it parks must not surface as an unhandled
    // rejection while the barrier is still waiting for it.
    held.catch(() => {});

    await inStorage;

    let second: Promise<unknown> = Promise.resolve();
    let parkedOn = "";

    await barrier.sql.begin(async (tx) => {
      await tx.unsafe(options.holdStatement, options.holdParams);

      releaseGate();

      const heldChains = await chainsOnceParked([heldPid], barrierPid);

      expect(
        heldChains[0],
        `the de-identification never reached \`${options.holdStatement}\` after its rehearsal: its ` +
          `committing transaction is not taking that lock`,
      ).toContain(barrierPid);

      second = options.launchSecond();
      second.catch(() => {});

      const secondChains = await chainsOnceParked([secondPid], barrierPid);

      expect(
        secondChains[0],
        `the second operation never queued behind the de-identification at ` +
          `\`${options.holdStatement}\``,
      ).toContain(barrierPid);

      // Recorded while it is parked, and asserted by the caller against its own lock: an operation
      // blocked anywhere downstream of the barrier still reports being blocked, so only the parked
      // statement says it stopped AT the lock rather than after the read the lock protects.
      const [row] = await parkedStatementsOf([secondPid]);
      parkedOn = row?.query ?? "";
    });

    return {
      held: (await Promise.allSettled([held]))[0]!,
      second: (await Promise.allSettled([second]))[0]!,
      parkedOn,
    };
  };

  it("refuses an operator's unsuspend that arrives while the account is being de-identified", async () => {
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
    const operator = randomUUID();
    const target = randomUUID();
    const institution = randomUUID();
    const targetUsername = `${MARKER}_susp_${suffix}`;

    await control.db.insert(schema.users).values([
      {
        id: operator,
        email: `${MARKER}-suspops-${suffix}@example.test`,
        username: `${MARKER}_suspops_${suffix}`,
        name: "Race Operator",
        role: "platform_ops",
        candidateVerifiedAt: new Date(),
      },
      {
        id: target,
        // Suspended, so the unsuspend has something to clear: without it the operation refuses
        // `user_not_suspended` before it reaches the transaction under test.
        email: `${MARKER}-susp-${suffix}@example.test`,
        username: targetUsername,
        name: "Race Target",
        candidateVerifiedAt: new Date(),
        suspendedAt: new Date(),
        suspensionReason: "peninjauan",
      },
    ]);

    await control.db.insert(schema.institutions).values({
      id: institution,
      // Not the target's username slot, which would make the deletion refuse.
      slug: `${MARKER}-suspw-${suffix}`,
      institutionType: "company",
      displayName: "Race Institution",
      status: "active",
    });

    await control.db.insert(schema.institutionMemberships).values([
      {
        id: randomUUID(),
        institutionId: institution,
        userId: operator,
        membershipRole: "institution_owner",
        status: "active",
      },
      {
        id: randomUUID(),
        institutionId: institution,
        userId: target,
        membershipRole: "institution_member",
        status: "active",
      },
    ]);

    r2.objects = [`avatars/${target}/a.jpg`];
    r2.deleted = [];

    const { held, second, parkedOn } = await raceAgainstTheCommit({
      holdStatement: `select id from users where id = $1 for update`,
      holdParams: [target],
      launchHeld: () =>
        deidentifyAccount(
          operator,
          target,
          { confirmUsername: targetUsername, reason: "permintaan pemilik" },
          racerOne.db,
        ),
      launchSecond: () => unsuspendUser(operator, target, "banding diterima", racerTwo.db),
    });

    expect(held.status).toBe("fulfilled");

    // THE GUARD'S READ TAKES THE ROW, and this is the assertion that says so. The unsuspend reaches
    // its transaction while the row is locked by a de-identification whose commit is queued ahead of
    // it; a read that takes the row re-reads it once that commit lands and refuses, and a read that
    // does not takes its answer from the snapshot it was given and then waits at its own UPDATE.
    expect(
      parkedOn,
      `the unsuspend was parked on \`${parkedOn}\` rather than on the deactivated guard's own ` +
        `locking read of the account: the guard is not taking the row`,
    ).toMatch(/for update/i);

    expect(second.status).toBe("rejected");

    const refusal = (second as PromiseRejectedResult).reason;

    expect(refusal).toBeInstanceOf(ModerationError);
    expect((refusal as ModerationError).code).toBe("account_deactivated");
    expect((refusal as ModerationError).status).toBe(409);

    const [surviving] = await control.sql<{ status: string; suspended_at: Date | null }[]>`
      select status, suspended_at from users where id = ${target}`;

    expect(surviving!.status).toBe("deactivated");
    // Cleared by the unsuspend is the harm: the account would read as reachable again on a surface
    // that keys off the suspension alone.
    expect(
      surviving!.suspended_at,
      "the de-identified account was left unsuspended",
    ).not.toBeNull();
    expect(r2.deleted).toEqual([`avatars/${target}/a.jpg`]);
  }, 60_000);

  it("refuses a membership removal that arrives while the same institution's owner is de-identified", async () => {
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
    const operator = randomUUID();
    const owner = randomUUID();
    const remover = randomUUID();
    const institution = randomUUID();
    // Not the owner's username slot, which would make the deletion refuse.
    const slug = `${MARKER}-rmw-${suffix}`;
    const ownerUsername = `${MARKER}_rm_${suffix}`;
    const ownerMembership = randomUUID();

    await control.db.insert(schema.users).values([
      {
        id: operator,
        email: `${MARKER}-rmops-${suffix}@example.test`,
        username: `${MARKER}_rmops_${suffix}`,
        name: "Race Operator",
        role: "platform_ops",
        candidateVerifiedAt: new Date(),
      },
      {
        id: owner,
        email: `${MARKER}-rm-${suffix}@example.test`,
        username: ownerUsername,
        name: "Owner To Remove",
        candidateVerifiedAt: new Date(),
        recruiterVerifiedAt: new Date(),
        recruiterVerificationTier: "minimal",
      },
      {
        id: remover,
        email: `${MARKER}-rmactor-${suffix}@example.test`,
        username: `${MARKER}_rmactor_${suffix}`,
        name: "Removing Owner",
        candidateVerifiedAt: new Date(),
        recruiterVerifiedAt: new Date(),
        recruiterVerificationTier: "minimal",
      },
    ]);

    // Two owners, so the de-identification is allowed and the institution is never left
    // ownerless — the last-owner refusal is the other test's subject, not this one's.
    await control.db.insert(schema.institutions).values({
      id: institution,
      slug,
      institutionType: "company",
      displayName: "Race Institution",
      status: "active",
    });

    await control.db.insert(schema.institutionMemberships).values([
      {
        id: ownerMembership,
        institutionId: institution,
        userId: owner,
        membershipRole: "institution_owner",
        status: "active",
      },
      {
        id: randomUUID(),
        institutionId: institution,
        userId: remover,
        membershipRole: "institution_owner",
        status: "active",
      },
    ]);

    r2.objects = [`avatars/${owner}/a.jpg`];
    r2.deleted = [];

    const { held, second, parkedOn } = await raceAgainstTheCommit({
      holdStatement: `select pg_advisory_xact_lock(hashtext($1))`,
      holdParams: [`${OWNER_MEMBERSHIP_LOCK_NAMESPACE}${institution}`],
      launchHeld: () =>
        deidentifyAccount(
          operator,
          owner,
          { confirmUsername: ownerUsername, reason: "permintaan pemilik" },
          racerOne.db,
        ),
      launchSecond: () => removeMember(remover, slug, ownerMembership, racerTwo.db),
    });

    // The de-identification wins the queue, so the removal is the operation that has to answer for
    // the state it finds: the membership it was called for is no longer active.
    expect(held.status).toBe("fulfilled");
    expect(parkedOn).toMatch(/pg_advisory_xact_lock/);

    expect(second.status).toBe("rejected");

    const refusal = (second as PromiseRejectedResult).reason;

    // The refusal is the removal's own, and that is the deadlock assertion as much as the outcome
    // assertion: a 40P01 would have to arrive as the Postgres error it is, on one of these two
    // settled promises, and neither carries one. Both writers take the institution's lock and the
    // account's row in the same order, so the pair cannot end up holding one each and waiting.
    expect(refusal).toBeInstanceOf(MemberError);
    expect((refusal as MemberError).code).toBe("member_not_found");

    const owners = await control.sql<{ n: number }[]>`
      select count(*)::int as n from institution_memberships
      where institution_id = ${institution}
        and membership_role = 'institution_owner'
        and status = 'active'`;

    expect(owners[0]!.n, "the institution was left with no active owner").toBe(1);
  }, 60_000);

  // ---------------------------------------------------------------------------------------------
  // The accept of an invitation against the operations that count or move an institution's members.
  //
  // Every row below carries the marker in a username or a slug, so the sweep removes it, and every
  // invitation is built through the invitation service.

  const plantRaceOperator = async (suffix: string): Promise<string> => {
    const id = randomUUID();

    await control.db.insert(schema.users).values({
      id,
      email: `${MARKER}-acops-${suffix}@example.test`,
      username: `${MARKER}_acops_${suffix}`,
      name: "Race Operator",
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    });

    return id;
  };

  const inviteAsStaff = async (
    owner: RaceHost,
    workspace: RaceWorkspace,
    invitee: RaceHost,
  ): Promise<string> => {
    const invitation = await createInstitutionInvitation(
      owner.id,
      workspace.slug,
      { invitedIdentifier: invitee.username, invitedRole: "institution_staff" },
      control.db,
    );

    return invitation.id;
  };

  const acceptAsStaff = (invitationId: string, invitee: RaceHost, connection: Connection) =>
    acceptInstitutionInvitationForUser(
      invitationId,
      invitee.id,
      ["candidate", "recruiter"],
      connection.db,
    );

  it("never lets an invitation taken during a deletion land in a scrubbed workspace", async () => {
    for (let iteration = 0; iteration < 10; iteration += 1) {
      const suffix = `${newRaceSuffix()}${iteration}`;
      const operator = await plantRaceOperator(suffix);
      const owner = await plantRaceHost("acown", suffix);
      const invitee = await plantRaceHost("acinv", suffix);
      const workspace = await plantRaceWorkspace("ac", suffix);
      await plantRaceMembership(workspace.id, owner.id, "institution_owner");

      const logoKey = `institution-logos/${workspace.id}/logo.png`;
      r2.objects = [`avatars/${owner.id}/a.jpg`, logoKey];
      r2.deleted = [];

      const invitationId = await inviteAsStaff(owner, workspace, invitee);

      const [deletion, accept] = await Promise.allSettled([
        deidentifyAccount(
          operator,
          owner.id,
          { confirmUsername: owner.username, reason: "permintaan pemilik" },
          racerOne.db,
        ),
        acceptAsStaff(invitationId, invitee, racerTwo),
      ]);

      expect(deletion.status).toBe("rejected");

      const refusal = (deletion as PromiseRejectedResult).reason;

      expect(refusal).toBeInstanceOf(DeidentificationError);
      expect([
        "deidentify_sole_institution_has_open_invitation",
        "deidentify_last_owner",
      ]).toContain((refusal as DeidentificationError).code);
      expect(accept.status).toBe("fulfilled");

      const membership = await readMembershipOf(workspace.id, invitee.id);

      expect(membership?.status).toBe("active");
      expect(membership?.membership_role).toBe("institution_staff");

      const [stored] = await control.sql<{ slug: string; suspended_at: Date | null }[]>`
        select slug, suspended_at from institutions where id = ${workspace.id}`;

      expect(stored!.slug).toBe(workspace.slug);
      expect(stored!.suspended_at).toBeNull();

      const [ownerRow] = await control.sql<{ status: string }[]>`
        select status from users where id = ${owner.id}`;

      expect(ownerRow!.status).toBe("active");
      expect(r2.objects).toContain(logoKey);
    }
  }, 120_000);

  it("never deadlocks an accept against a member's promotion on the same workspace", async () => {
    for (let iteration = 0; iteration < 10; iteration += 1) {
      const suffix = `${newRaceSuffix()}${iteration}`;
      const owner = await plantRaceHost("pmown", suffix);
      const member = await plantRaceHost("pmmem", suffix);
      const invitee = await plantRaceHost("pminv", suffix);
      const workspace = await plantRaceWorkspace("pm", suffix);
      await plantRaceMembership(workspace.id, owner.id, "institution_owner");
      const memberMembershipId = await plantRaceMembership(
        workspace.id,
        member.id,
        "institution_member",
      );

      await control.db.insert(schema.competitions).values({
        id: randomUUID(),
        institutionId: workspace.id,
        slug: `${MARKER}-comp-${suffix}`,
        title: `Kuis ${suffix}`,
        status: "draft",
        createdByUserId: owner.id,
      });

      const invitationId = await inviteAsStaff(owner, workspace, invitee);

      // No lock timeout is set: Postgres detects a deadlock on its own and aborts one side with
      // 40P01, which would arrive here as a rejection.
      const results = await Promise.allSettled([
        acceptAsStaff(invitationId, invitee, racerOne),
        changeMemberRole(
          owner.id,
          workspace.slug,
          memberMembershipId,
          "institution_staff",
          racerTwo.db,
        ),
      ]);

      expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);

      const accepted = await readMembershipOf(workspace.id, invitee.id);

      expect(accepted?.status).toBe("active");
      expect(accepted?.membership_role).toBe("institution_staff");

      const promoted = await readMembershipOf(workspace.id, member.id);

      expect(promoted?.membership_role).toBe("institution_staff");
    }
  }, 120_000);

  it("parks an accept on the workspace's ownership lock before anything else", async () => {
    const suffix = newRaceSuffix();
    const owner = await plantRaceHost("pkown", suffix);
    const firstInvitee = await plantRaceHost("pkone", suffix);
    const secondInvitee = await plantRaceHost("pktwo", suffix);
    const workspace = await plantRaceWorkspace("pk", suffix);
    await plantRaceMembership(workspace.id, owner.id, "institution_owner");

    const firstInvitationId = await inviteAsStaff(owner, workspace, firstInvitee);
    const secondInvitationId = await inviteAsStaff(owner, workspace, secondInvitee);

    r2.objects = [];
    r2.deleted = [];

    const results = await parkOnOwnerMembershipLock(workspace.id, () =>
      Promise.allSettled([
        acceptAsStaff(firstInvitationId, firstInvitee, racerOne),
        acceptAsStaff(secondInvitationId, secondInvitee, racerTwo),
      ]),
    );

    expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);

    for (const invitee of [firstInvitee, secondInvitee]) {
      const membership = await readMembershipOf(workspace.id, invitee.id);

      expect(membership?.status).toBe("active");
      expect(membership?.membership_role).toBe("institution_staff");
    }
  }, 120_000);

  /**
   * THE COMMIT PARKS ON A TEAM REQUEST'S ROW, and a file that lands while it waits is the captain's,
   * so it must still be there afterwards. The de-identification of the member reads the requests it
   * writes, then locks them; the file the barrier adds while holding that lock is not the member's,
   * and the delete that follows reaches only what the member uploaded.
   *
   * This test commits, so it removes everything it planted in a `finally` and asserts what survived.
   */
  const survivorsOfTeamRace = async (
    userIds: readonly string[],
    competitionId: string,
  ): Promise<number> => {
    const rows = await control.sql<{ n: number }[]>`
      select (
        (select count(*) from competitions where id = ${competitionId})
        + (select count(*) from users where id in ${control.sql([...userIds])})
        + (select count(*) from competition_registrations where competition_id = ${competitionId})
        + (select count(*) from competition_document_request_files
             where r2_key like ${`registration-documents/${competitionId}/%`})
      )::int as n`;

    return rows[0]!.n;
  };

  // The ids of a team of two with one request per team on the captain's registration, made before
  // the rows so that a teardown reaches a half-planted team.
  const newTeamRequest = () => {
    const suffix = newRaceSuffix();
    const competition = randomUUID();
    const captainRegistration = randomUUID();
    const memberRegistration = randomUUID();
    const request = randomUUID();
    return {
      suffix,
      captain: randomUUID(),
      member: randomUUID(),
      memberUsername: `${MARKER}_tmmem_${suffix}`,
      competition,
      team: randomUUID(),
      captainRegistration,
      memberRegistration,
      request,
      memberFileId: randomUUID(),
      memberKey: `registration-documents/${competition}/${memberRegistration}/${request}/anggota.pdf`,
      captainKey: `registration-documents/${competition}/${captainRegistration}/${request}/kapten.pdf`,
    };
  };

  // The rows of that team, with one file of the member on the request.
  const plantTeamRequest = async (ids: ReturnType<typeof newTeamRequest>, operator: string) => {
    const {
      suffix,
      captain,
      member,
      memberUsername,
      competition,
      team,
      captainRegistration,
      memberRegistration,
      request,
      memberFileId,
      memberKey,
    } = ids;
    const workspace = await plantRaceWorkspace("tm", suffix);

    await control.db.insert(schema.users).values([
      {
        id: captain,
        email: `${MARKER}-tmcap-${suffix}@example.test`,
        username: `${MARKER}_tmcap_${suffix}`,
        name: "Race Captain",
        candidateVerifiedAt: new Date(),
      },
      {
        id: member,
        email: `${MARKER}-tmmem-${suffix}@example.test`,
        username: memberUsername,
        name: "Race Member",
        candidateVerifiedAt: new Date(),
      },
    ]);
    await plantRaceMembership(workspace.id, operator, "institution_owner");
    await plantRaceMembership(workspace.id, member, "institution_member");

    await control.db.insert(schema.competitions).values({
      id: competition,
      institutionId: workspace.id,
      slug: `${MARKER}-comp-${suffix}`,
      title: `Tim ${suffix}`,
      status: "draft",
      createdByUserId: operator,
    });
    const cabangId = await plantCabangFromCompetition(control.db, competition);
    await control.db.insert(schema.teams).values({
      id: team,
      competitionId: competition,
      categoryId: cabangId,
      name: `Regu ${suffix}`,
      captainId: captain,
      status: "submitted",
    });
    await control.db.insert(schema.teamMemberships).values([
      { id: randomUUID(), teamId: team, userId: captain, role: "captain", status: "active" },
      { id: randomUUID(), teamId: team, userId: member, role: "member", status: "active" },
    ]);
    await control.db.insert(schema.competitionRegistrations).values([
      {
        id: captainRegistration,
        competitionId: competition,
        categoryId: cabangId,
        studentId: captain,
        teamId: team,
        registrationType: "team",
        status: "confirmed",
      },
      {
        id: memberRegistration,
        competitionId: competition,
        categoryId: cabangId,
        studentId: member,
        teamId: team,
        registrationType: "team",
        status: "confirmed",
      },
    ]);
    await control.db.insert(schema.competitionDocumentRequests).values({
      id: request,
      registrationId: captainRegistration,
      title: "Surat tim",
      dueAt: new Date(Date.now() + 7 * 86_400_000),
      status: "submitted",
      submittedAt: new Date(),
      scope: "once_per_team",
    });
    await control.db.insert(schema.competitionDocumentRequestFiles).values({
      id: memberFileId,
      requestId: request,
      r2Key: memberKey,
      originalFileName: "anggota.pdf",
      fileSizeBytes: 512,
      contentType: "application/pdf",
      uploadedByUserId: member,
    });
  };

  it("parks the commit on a team request and keeps a teammate's file that lands during it", async () => {
    const ids = newTeamRequest();
    const { captain, member, memberUsername, competition, request, memberFileId } = ids;
    const { memberKey, captainKey } = ids;
    const operator = await plantRaceOperator(ids.suffix);

    let survivors = -1;

    try {
      await plantTeamRequest(ids, operator);

      r2.objects = [memberKey];
      r2.deleted = [];

      let releaseGate = (): void => {};
      r2.storageGate = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      let reachedStorage = (): void => {};
      const inStorage = new Promise<void>((resolve) => {
        reachedStorage = resolve;
      });
      r2.onStorage = reachedStorage;

      const barrierPid = await backendPidOf(barrier);
      const heldPid = await backendPidOf(racerOne);
      const held = deidentifyAccount(
        operator,
        member,
        { confirmUsername: memberUsername, reason: "permintaan pemilik" },
        racerOne.db,
      );
      held.catch(() => {});

      // The run is stopped between its rehearsal and its commit: the rehearsal is closed, so the
      // barrier can take the request row before the commit asks for it.
      await inStorage;

      await barrier.sql.begin(async (tx) => {
        await tx.unsafe(`select id from competition_document_requests where id = $1 for update`, [
          request,
        ]);

        releaseGate();

        const [chain] = await chainsOnceParked([heldPid], barrierPid);
        expect(
          chain,
          `the commit never parked on the team request's row: it is not locking the requests it writes`,
        ).toContain(barrierPid);

        const [parked] = await parkedStatementsOf([heldPid]);
        expect(
          parked?.query ?? "",
          `the commit is parked on \`${parked?.query}\` rather than on the lock of the document requests`,
        ).toMatch(/from "competition_document_requests"[\s\S]*for update/i);

        await tx.unsafe(
          `insert into competition_document_request_files
             (id, request_id, r2_key, original_file_name, file_size_bytes, content_type, uploaded_by_user_id)
           values ($1, $2, $3, 'kapten.pdf', 512, 'application/pdf', $4)`,
          [randomUUID(), request, captainKey, captain],
        );
        await tx.unsafe(
          `update competition_document_requests set status = 'submitted' where id = $1`,
          [request],
        );
      });

      const [outcome] = await Promise.allSettled([held]);
      expect(outcome!.status).toBe("fulfilled");

      const requestRows = await control.sql<{ status: string }[]>`
        select status from competition_document_requests where id = ${request}`;
      const fileRows = await control.sql<{ id: string; r2_key: string }[]>`
        select id, r2_key from competition_document_request_files where request_id = ${request}`;

      expect(requestRows.map((row) => row.status)).toEqual(["submitted"]);
      expect(fileRows.map((row) => row.r2_key)).toEqual([captainKey]);
      expect(fileRows.some((row) => row.id === memberFileId)).toBe(false);
      expect(r2.deleted).toEqual([memberKey]);
    } finally {
      r2.onStorage = null;
      r2.storageGate = null;
      await sweep(control);
      await control.sql`delete from users where id in ${control.sql([captain, member])}`;
      survivors = await survivorsOfTeamRace([captain, member], competition);
    }

    expect(survivors, "rows of the team race outlived its teardown").toBe(0);
  }, 60_000);

  it("deletes a document file uploaded to a team request during the deletion once, after the commit", async () => {
    const ids = newTeamRequest();
    const { captain, member, memberUsername, competition, captainRegistration, request } = ids;
    const { memberKey, captainKey } = ids;
    const lateKey = `registration-documents/${competition}/${captainRegistration}/${request}/susulan.pdf`;
    const operator = await plantRaceOperator(ids.suffix);
    let survivors = -1;

    try {
      await plantTeamRequest(ids, operator);
      await control.db.insert(schema.competitionDocumentRequestFiles).values({
        requestId: request,
        r2Key: captainKey,
        originalFileName: "kapten.pdf",
        fileSizeBytes: 512,
        contentType: "application/pdf",
        uploadedByUserId: captain,
      });

      r2.objects = [memberKey, captainKey];
      r2.deleted = [];
      let releaseGate = (): void => {};
      r2.storageGate = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      let reachedStorage = (): void => {};
      const inStorage = new Promise<void>((resolve) => {
        reachedStorage = resolve;
      });
      r2.onStorage = reachedStorage;
      let memberStatusAtLateDelete: string | undefined;
      r2.beforeDelete = async (key) => {
        if (key !== lateKey) return;
        const [account] = await control.sql<{ status: string }[]>`
          select status from users where id = ${member}`;
        memberStatusAtLateDelete = account!.status;
      };

      const held = deidentifyAccount(
        operator,
        member,
        { confirmUsername: memberUsername, reason: "permintaan pemilik" },
        racerOne.db,
      );
      // A refusal before storage fails the test here rather than leaving it waiting.
      await Promise.race([inStorage, held]);
      r2.objects.push(lateKey);
      await finalizeRequestDocumentUpload(
        member,
        request,
        { r2Key: lateKey, originalFileName: "susulan.pdf" },
        control.db,
      );
      releaseGate();
      const result = await held;

      expect(r2.deleted).toEqual([memberKey, lateKey]);
      expect(memberStatusAtLateDelete).toBe("deactivated");
      expect(result.objectsDeleted).toBe(2);
      expect(r2.objects).toEqual([captainKey]);
      const fileRows = await control.sql<{ r2_key: string }[]>`
        select r2_key from competition_document_request_files where request_id = ${request}`;
      expect(fileRows.map((row) => row.r2_key)).toEqual([captainKey]);
    } finally {
      r2.onStorage = null;
      r2.storageGate = null;
      r2.beforeDelete = null;
      await sweep(control);
      await control.sql`delete from users where id in ${control.sql([captain, member])}`;
      survivors = await survivorsOfTeamRace([captain, member], competition);
    }

    expect(survivors, "rows of the team race outlived its teardown").toBe(0);
  }, 60_000);

  // Runs a de-identification whose target records a second submission file after the rehearsal read
  // its keys and before the commit, held there by the first object delete.
  const deleteAccountWhileAFileIsRecorded = async (lateDeleteFails: boolean) => {
    const suffix = newRaceSuffix();
    const operator = await plantRaceOperator(suffix);
    const target = randomUUID();
    const targetUsername = `${MARKER}_late_${suffix}`;
    // Not the username slot of the target, which would refuse the deletion.
    const workspace = await plantRaceWorkspace("latew", suffix);

    await control.db.insert(schema.users).values({
      id: target,
      email: `${MARKER}-late-${suffix}@example.test`,
      username: targetUsername,
      name: "Race Target",
      candidateVerifiedAt: new Date(),
    });
    await plantRaceMembership(workspace.id, operator, "institution_owner");
    await plantRaceMembership(workspace.id, target, "institution_member");

    const plantEntry = async (label: string) => {
      const competitionId = randomUUID();
      const registrationId = randomUUID();
      await control.db.insert(schema.competitions).values({
        id: competitionId,
        institutionId: workspace.id,
        slug: `${MARKER}-comp-${label}-${suffix}`,
        title: `Lomba ${label} ${suffix}`,
        status: "draft",
        createdByUserId: operator,
        eventStartAt: new Date(Date.now() - 86_400_000),
        eventEndAt: new Date(Date.now() + 86_400_000),
      });
      const cabangId = await plantCabangFromCompetition(control.db, competitionId);
      await control.db.insert(schema.competitionRegistrations).values({
        id: registrationId,
        competitionId,
        categoryId: cabangId,
        studentId: target,
        registrationType: "individual",
        status: "confirmed",
      });
      const fileKey = `submissions/${competitionId}/${registrationId}/${label}`;
      return { competitionId, registrationId, fileKey };
    };

    const recordFile = (entry: Awaited<ReturnType<typeof plantEntry>>) =>
      createOrReplaceSubmission(
        entry.competitionId,
        entry.registrationId,
        target,
        { fileKey: entry.fileKey, fileName: "laporan.pdf", fileSizeBytes: 9 },
        control.db,
      );

    const first = await plantEntry("first");
    const late = await plantEntry("late");
    const emptied = await plantEntry("emptied");
    await recordFile(first);
    await control.db.insert(schema.competitionSubmissions).values({
      registrationId: emptied.registrationId,
      submittedById: target,
      fileKey: DEIDENTIFIED_TEXT,
      fileName: DEIDENTIFIED_TEXT,
    });

    r2.objects = [first.fileKey];
    r2.deleted = [];
    r2.failingKey = lateDeleteFails ? late.fileKey : null;
    let releaseGate = (): void => {};
    r2.storageGate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    let reachedStorage = (): void => {};
    const inStorage = new Promise<void>((resolve) => {
      reachedStorage = resolve;
    });
    r2.onStorage = reachedStorage;

    const held = deidentifyAccount(
      operator,
      target,
      { confirmUsername: targetUsername, reason: "permintaan pemilik" },
      racerOne.db,
    );
    // A refusal before storage fails the test here rather than leaving it waiting.
    await Promise.race([inStorage, held]);
    await recordFile(late);
    r2.objects.push(late.fileKey);
    releaseGate();
    const result = await held;

    const submissions = await control.sql<{ file_key: string }[]>`
      select file_key from competition_submissions where submitted_by_id = ${target}`;
    const [account] = await control.sql<{ status: string }[]>`
      select status from users where id = ${target}`;

    return { target, first, late, result, submissions, account };
  };

  const removeLateFileRows = async (): Promise<void> => {
    const targets = await control.sql<{ id: string }[]>`
      select distinct registration.student_id as id
      from competition_registrations registration
      join competitions competition on competition.id = registration.competition_id
      where competition.slug like ${`${MARKER}-comp-late-%`}`;
    await sweep(control);
    for (const { id } of targets) {
      await control.sql`delete from users where id = ${id}`;
    }
  };

  it("deletes a submission file recorded during the deletion once, after the commit", async () => {
    try {
      const { first, late, result, submissions } = await deleteAccountWhileAFileIsRecorded(false);

      expect(r2.deleted).toEqual([first.fileKey, late.fileKey]);
      expect(result.objectsDeleted).toBe(2);
      expect(submissions.map((row) => row.file_key)).toEqual([
        DEIDENTIFIED_TEXT,
        DEIDENTIFIED_TEXT,
        DEIDENTIFIED_TEXT,
      ]);
    } finally {
      await removeLateFileRows();
    }
  }, 60_000);

  it("still succeeds when that late delete fails, and logs no key and no account id", async () => {
    const loggedError = vi.spyOn(logger, "error");
    const loggedWarn = vi.spyOn(logger, "warn");

    try {
      const { target, first, late, result, submissions, account } =
        await deleteAccountWhileAFileIsRecorded(true);

      expect(r2.deleted).toEqual([first.fileKey, late.fileKey]);
      expect(result.objectsDeleted).toBe(1);
      expect(account!.status).toBe("deactivated");
      expect(submissions.map((row) => row.file_key)).toEqual([
        DEIDENTIFIED_TEXT,
        DEIDENTIFIED_TEXT,
        DEIDENTIFIED_TEXT,
      ]);
      expect(loggedError).toHaveBeenCalledWith("deidentify_late_file_delete_failed", {
        fileCount: 1,
      });
      const failureLines = JSON.stringify([...loggedError.mock.calls, ...loggedWarn.mock.calls]);
      expect(failureLines).not.toContain(late.fileKey);
      expect(failureLines).not.toContain(late.registrationId);
      expect(failureLines).not.toContain(target);
    } finally {
      loggedError.mockRestore();
      loggedWarn.mockRestore();
      await removeLateFileRows();
    }
  }, 60_000);
});

// An owner who is moved to staff while their own action on the owner role waits for the lock.
// Every action below passes the unlocked gates while its actor is still an owner.
describe.skipIf(skipWithoutDatabase)(
  "the owner role while its actor loses it (real database)",
  () => {
    beforeAll(async () => {
      openRaceConnections();
      await sweep(control);
    });

    afterAll(async () => {
      await sweep(control);
      await closeRaceConnections();
    });

    // The first operation is queued on the ownership lock before the second is launched, so the lock,
    // which is handed out in arrival order, lets the first commit first. Both are shown parked on it.
    const queueOnOwnerMembershipLock = async (
      institutionId: string,
      launchFirst: () => Promise<unknown>,
      launchSecond: () => Promise<unknown>,
    ): Promise<PromiseSettledResult<unknown>[]> => {
      const barrierPid = await backendPidOf(barrier);
      const firstPid = await backendPidOf(racerOne);
      r2.deleted = [];

      return parkOnOwnerMembershipLock(institutionId, async () => {
        const first = launchFirst();
        first.catch(() => {});
        await chainsOnceParked([firstPid], barrierPid);

        return Promise.allSettled([first, launchSecond()]);
      });
    };

    const plantTwoOwnerWorkspace = async (label: string, suffix: string) => {
      const ownerA = await plantRaceHost(`${label}a`, suffix);
      const ownerB = await plantRaceHost(`${label}b`, suffix);
      const workspace = await plantRaceWorkspace(label, suffix);
      const ownerAMembership = await plantRaceMembership(
        workspace.id,
        ownerA.id,
        "institution_owner",
      );
      const ownerBMembership = await plantRaceMembership(
        workspace.id,
        ownerB.id,
        "institution_owner",
      );

      return { ownerA, ownerB, workspace, ownerAMembership, ownerBMembership };
    };

    const moveOwnerAToStaff = (
      seeded: Awaited<ReturnType<typeof plantTwoOwnerWorkspace>>,
      connection: Connection,
    ) =>
      changeMemberRole(
        seeded.ownerA.id,
        seeded.workspace.slug,
        seeded.ownerAMembership,
        "institution_staff",
        connection.db,
      );

    const expectOwnerActionRefusal = (result: PromiseSettledResult<unknown> | undefined) => {
      expect(result?.status).toBe("rejected");

      const refusal = (result as PromiseRejectedResult).reason;

      expect(refusal).toBeInstanceOf(MemberError);
      expect((refusal as MemberError).code).toBe("member_owner_action_forbidden");
      expect((refusal as MemberError).httpStatus).toBe(403);
    };

    it("refuses a promotion to owner that waits while its actor steps down", async () => {
      const suffix = newRaceSuffix();
      const seeded = await plantTwoOwnerWorkspace("qp", suffix);
      const { ownerA, workspace } = seeded;
      const staff = await plantRaceHost("qpstf", suffix);
      const staffMembership = await plantRaceMembership(
        workspace.id,
        staff.id,
        "institution_staff",
      );

      const [demotion, promotion] = await queueOnOwnerMembershipLock(
        workspace.id,
        () => moveOwnerAToStaff(seeded, racerOne),
        () =>
          changeMemberRole(
            ownerA.id,
            workspace.slug,
            staffMembership,
            "institution_owner",
            racerTwo.db,
          ),
      );

      const stored = await readMembershipOf(workspace.id, staff.id);

      expect(stored?.membership_role).toBe("institution_staff");
      expect(demotion?.status).toBe("fulfilled");
      expectOwnerActionRefusal(promotion);
    }, 60_000);

    it("refuses a removal of another owner that waits while its actor steps down", async () => {
      const suffix = newRaceSuffix();
      const seeded = await plantTwoOwnerWorkspace("qr", suffix);
      const { ownerA, workspace } = seeded;
      const ownerC = await plantRaceHost("qrc", suffix);
      const ownerCMembership = await plantRaceMembership(
        workspace.id,
        ownerC.id,
        "institution_owner",
      );

      const [demotion, removal] = await queueOnOwnerMembershipLock(
        workspace.id,
        () => moveOwnerAToStaff(seeded, racerOne),
        () => removeMember(ownerA.id, workspace.slug, ownerCMembership, racerTwo.db),
      );

      const stored = await readMembershipOf(workspace.id, ownerC.id);

      expect(stored).toEqual({ status: "active", membership_role: "institution_owner" });
      expect(demotion?.status).toBe("fulfilled");
      expect(removal?.status).toBe("rejected");
      expect((removal as PromiseRejectedResult).reason).toMatchObject({
        code: "member_owner_protected",
        httpStatus: 403,
      });
    }, 60_000);

    it("lets exactly one of two owners who step down at once", async () => {
      const suffix = newRaceSuffix();
      const seeded = await plantTwoOwnerWorkspace("sd", suffix);
      const { ownerB, workspace, ownerBMembership } = seeded;
      r2.deleted = [];

      const results = await parkOnOwnerMembershipLock(workspace.id, () =>
        Promise.allSettled([
          moveOwnerAToStaff(seeded, racerOne),
          changeMemberRole(
            ownerB.id,
            workspace.slug,
            ownerBMembership,
            "institution_staff",
            racerTwo.db,
          ),
        ]),
      );

      const refusals = results.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      );
      expect(refusals).toHaveLength(1);
      expect(refusals[0]).toMatchObject({ code: "member_last_acting_owner", httpStatus: 409 });

      const owners = await control.sql<{ n: number }[]>`
        select count(*)::int as n from institution_memberships
        where institution_id = ${workspace.id}
          and membership_role = 'institution_owner'
          and status = 'active'`;
      expect(owners[0]!.n, "the institution was left with no active owner").toBe(1);
    }, 60_000);

    it("refuses the accept of an owner invitation that waits while its sender steps down", async () => {
      const suffix = newRaceSuffix();
      const seeded = await plantTwoOwnerWorkspace("qi", suffix);
      const { ownerA, workspace } = seeded;
      const invitee = await plantRaceHost("qinv", suffix);
      const invitation = await createInstitutionInvitation(
        ownerA.id,
        workspace.slug,
        { invitedIdentifier: invitee.username, invitedRole: "institution_owner" },
        control.db,
      );

      const [demotion, accept] = await queueOnOwnerMembershipLock(
        workspace.id,
        () => moveOwnerAToStaff(seeded, racerOne),
        () =>
          acceptInstitutionInvitationForUser(
            invitation.id,
            invitee.id,
            ["candidate", "recruiter"],
            racerTwo.db,
          ),
      );

      expect(await readMembershipOf(workspace.id, invitee.id)).toBeUndefined();

      const [stored] = await control.sql<{ status: string }[]>`
      select status from institution_invitations where id = ${invitation.id}`;

      expect(stored!.status).toBe("pending");
      expect(demotion?.status).toBe("fulfilled");
      expect(accept?.status).toBe("rejected");

      const refusal = (accept as PromiseRejectedResult).reason;

      expect(refusal).toBeInstanceOf(InstitutionInvitationError);
      expect((refusal as InstitutionInvitationError).code).toBe("invitation_inviter_not_owner");
      expect((refusal as InstitutionInvitationError).httpStatus).toBe(403);
    }, 60_000);
  },
);
