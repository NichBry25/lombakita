// @vitest-environment node
//
// THE RACE A ROLLED-BACK TEST CANNOT RUN, FOR THE CANCEL OF THE LAST TWO CABANG.
//
// `cabang-participation-db.integration.test.ts` runs everything in one transaction it always rolls
// back. That cannot show two requests contending: a second connection cannot see uncommitted rows,
// and one connection cannot wait on itself. So this file COMMITS, and deletes what it wrote.
//
// BARRIERED, NOT SLEEP-TIMED. A third connection takes the competition participation lock first.
// Each racer is then launched and confirmed PARKED behind it by reading `pg_blocking_pids`, with a
// deadline. Only when every racer is provably queued is the barrier released, so the ordering is
// run deliberately rather than sampled. The queue order is the launch order.
//
// A lock that is deleted does not make this test flaky, it makes it fail: the operation never
// reaches the barrier and the poll runs out. A lock moved below the not-exists write lets both
// cancels commit without cancelling the competition, and the assertion on the surviving state goes
// red.

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  institutionMemberships,
  institutions,
  users,
} from "@/server/db/schema";
import { cancelCabangForInsufficientParticipation } from "@/server/competitions/competition-participation-service";
import { insertHostedCategory } from "@/server/competitions/hosted-cabang-store";
import { dateAndTimeOf } from "@/server/reposts/repost-category-store";

const enqueueSpies = vi.hoisted(() => ({
  enqueueTeamInvitationDispatch: vi.fn(),
  enqueueRegistrationConfirmed: vi.fn(),
  enqueueCompetitionEdited: vi.fn(),
  enqueueCompetitionCancelled: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
  enqueueCompetitionCategoryCancelled: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

// Every row this file creates carries this marker in a slug, a username or an email. The sweep at
// `beforeAll` removes what a run that was killed left behind, and the same sweep runs at the end.
const MARKER = "cabangrace";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const BARRIER_TIMEOUT_MS = 5_000;
const BARRIER_POLL_MS = 5;

type Connection = {
  label: string;
  sql: postgres.Sql;
  db: ReturnType<typeof drizzle<typeof schema>>;
};

const openConnection = (label: string): Connection => {
  const sql = postgres(TEST_DATABASE_URL!, {
    // One connection per racer, and never recycled: a racer's queries must land on the backend whose
    // pid was captured, because that pid is what the wait graph is read against.
    max: 1,
    idle_timeout: 0,
  });

  return { label, sql, db: drizzle(sql, { schema }) };
};

let control: Connection;
let barrier: Connection;
let racerOne: Connection;
let racerTwo: Connection;

const backendPidOf = async (connection: Connection): Promise<number> => {
  const rows = await connection.sql<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return Number(rows[0]!.pid);
};

/**
 * Everything `waiterPid` is waiting on, transitively. Postgres queues the second waiter behind the
 * first, so a direct-membership check would read a correctly formed queue as no queue at all.
 */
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

/** Waits until `waiter` is queued behind `holder`, reading Postgres's own wait graph. */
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
      `${waiterPid} were last [${lastSeen.join(", ")}] and never included the holder ${holderPid}.\n` +
      `THIS IS THE GUARD-REMOVAL SIGNAL, NOT A FLAKE. The operation is expected to take that lock ` +
      `and queue behind whoever holds it. If this started failing after a change to a lock, the ` +
      `lock is what broke. Do NOT raise BARRIER_TIMEOUT_MS to make it pass.`,
  );
};

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Starts a racer immediately and captures its outcome, so a rejection is data rather than noise. */
const settle = <T>(work: Promise<T>): Promise<Settled<T>> =>
  work.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );

/** Launches a racer and keeps it accounted for, so the harness can wait it out before tearing down. */
type TrackRacer = <T>(work: Promise<T>) => Promise<Settled<T>>;

/**
 * Holds the competition participation advisory lock on the barrier connection.
 *
 * The key is rebuilt here rather than imported so the test states the string it expects the service
 * to take. A namespace change on one side and not the other has to show up as a test that stops
 * blocking, not as two constants silently agreeing to differ.
 */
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

type SeededUser = { id: string; email: string; username: string };

let seedCounter = 0;
const nextSeedId = (): string => `${Date.now().toString(36)}${seedCounter++}`;

const seedUser = async (label: string): Promise<SeededUser> => {
  const username = `${MARKER}_${label}_${nextSeedId()}`;
  const email = `${username}@example.test`;
  const [row] = await control.db
    .insert(users)
    .values({
      email,
      username,
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return { id: row!.id, email, username };
};

const seedOwner = async (institutionId: string): Promise<SeededUser> => {
  const username = `${MARKER}_owner_${nextSeedId()}`;
  const email = `${username}@example.test`;
  const [row] = await control.db
    .insert(users)
    .values({
      email,
      username,
      emailVerified: new Date(),
      role: "recruiter",
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });

  await control.db.insert(institutionMemberships).values({
    institutionId,
    userId: row!.id,
    membershipRole: "institution_owner",
    status: "active",
  });

  return { id: row!.id, email, username };
};

type TwoCabangCompetition = {
  competitionId: string;
  ownerId: string;
  cabangX: string;
  cabangY: string;
};

// A published hosted competition whose registration close passed an hour ago, with two individual
// cabang of a minimum of 2 and one confirmed entry in each, COMMITTED so a second connection sees it.
const seedTwoCabangCompetition = async (): Promise<TwoCabangCompetition> => {
  const id = nextSeedId();
  const now = Date.now();

  const [institution] = await control.db
    .insert(institutions)
    .values({
      slug: `${MARKER}-inst-${id}`,
      institutionType: "company",
      displayName: `Cabang Race ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  const owner = await seedOwner(institution!.id);

  const [competition] = await control.db
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `${MARKER}-comp-${id}`,
      title: `Cabang Race ${id}`,
      description: "Deskripsi kompetisi untuk pengujian.",
      channel: "hosted",
      mode: "individual",
      status: "published",
      publishedAt: new Date(now - 8 * DAY_MS),
      registrationStartAt: new Date(now - 7 * DAY_MS),
      registrationEndAt: new Date(now - HOUR_MS),
      eventStartAt: new Date(now + 10 * DAY_MS),
      eventEndAt: new Date(now + 11 * DAY_MS),
      resultAnnouncementAt: new Date(now + 20 * DAY_MS),
    })
    .returning({
      id: competitions.id,
      registrationEndAt: competitions.registrationEndAt,
      eventEndAt: competitions.eventEndAt,
      resultAnnouncementAt: competitions.resultAnnouncementAt,
    });

  const cabangIds: string[] = [];
  for (const [position, title] of ["Cabang X", "Cabang Y"].entries()) {
    const cabangId = await insertHostedCategory(
      control.db as never,
      competition!.id,
      {
        id: null,
        title,
        registrationEnd: dateAndTimeOf(competition!.registrationEndAt, true),
        submissionDeadline: dateAndTimeOf(competition!.eventEndAt, true),
        audience: [],
        mode: "individual",
        minTeamSize: null,
        maxTeamSize: null,
        feeState: "free",
        feeBasis: null,
        feeWaves: [],
        prizeTotalAmount: null,
        prizeFirstAmount: null,
        topics: [],
        description: null,
        minimumParticipantEntries: 2,
        groupLink: null,
        resultAnnouncement: dateAndTimeOf(competition!.resultAnnouncementAt, true),
      },
      position,
    );
    cabangIds.push(cabangId);

    const entrant = await seedUser(`entrant${position}`);
    await control.db.insert(competitionRegistrations).values({
      competitionId: competition!.id,
      studentId: entrant.id,
      categoryId: cabangId,
      registrationType: "individual",
      status: "confirmed",
    });
  }

  return {
    competitionId: competition!.id,
    ownerId: owner.id,
    cabangX: cabangIds[0]!,
    cabangY: cabangIds[1]!,
  };
};

const cabangRowOf = async (cabangId: string) => {
  const [row] = await control.db
    .select({
      cancelledAt: competitionCategories.cancelledAt,
      cancellationReason: competitionCategories.cancellationReason,
    })
    .from(competitionCategories)
    .where(eq(competitionCategories.id, cabangId));
  return row!;
};

const competitionRowOf = async (competitionId: string) => {
  const [row] = await control.db
    .select({
      status: competitions.status,
      cancelledAt: competitions.cancelledAt,
      cancellationReason: competitions.cancellationReason,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!;
};

/**
 * Deletes every row any run of this file has ever created, matched by marker rather than by id, so
 * it also removes what a CRASHED run left behind. Ordered by foreign key so each delete is legal.
 */
const purgeMarkedRows = async (): Promise<void> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;

  await control.sql`
    delete from competition_registrations where competition_id in
      (select id from competitions where slug like ${slug})`;
  await control.sql`delete from competitions where slug like ${slug}`;
  await control.sql`
    delete from institution_memberships where institution_id in
      (select id from institutions where slug like ${slug})`;
  await control.sql`delete from institutions where slug like ${slug}`;
  await control.sql`delete from users where username like ${username}`;
};

/** What survived the purge. Counted per table so a failure names which one leaked. */
const countMarkedSurvivors = async (): Promise<Record<string, number>> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;

  const rows = await control.sql<{ table_name: string; count: string }[]>`
    select 'competition_registrations' as table_name, count(*) as count
      from competition_registrations r
      join competitions c on c.id = r.competition_id where c.slug like ${slug}
    union all
    select 'competition_categories', count(*) from competition_categories k
      join competitions c on c.id = k.competition_id where c.slug like ${slug}
    union all
    select 'competitions', count(*) from competitions where slug like ${slug}
    union all
    select 'institution_memberships', count(*) from institution_memberships m
      join institutions i on i.id = m.institution_id where i.slug like ${slug}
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
  racerOne = openConnection("racer-one");
  racerTwo = openConnection("racer-two");

  // A teardown that WAITS on a stray lock is worse than one that fails: the run hangs with no
  // message. A bounded wait turns that into a named error. The racers deliberately have no such
  // timeout, because waiting on the barrier is their whole job.
  await control.sql.unsafe("set lock_timeout = '10s'");

  await purgeMarkedRows();

  process.on("SIGINT", purgeOnSignal);
  process.on("SIGTERM", purgeOnSignal);
});

afterEach(async () => {
  if (skipWithoutDatabase) return;
  // In `afterEach` so an assertion failing mid-test cannot skip the cleanup of rows already committed.
  await purgeMarkedRows();
  for (const spy of Object.values(enqueueSpies)) spy.mockReset();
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
    // Connections close whether or not the survivor assertion passed.
    await Promise.all([
      control?.sql.end(),
      barrier?.sql.end(),
      racerOne?.sql.end(),
      racerTwo?.sql.end(),
    ]);
  }
});

describe.skipIf(skipWithoutDatabase)("the cancel of the last cabang under real contention", () => {
  it("L1 two cancels of the last two cabang cancel the competition once", async () => {
    for (const spy of Object.values(enqueueSpies)) spy.mockResolvedValue({});
    const { competitionId, ownerId, cabangX, cabangY } = await seedTwoCabangCompetition();
    const [barrierPid, onePid, twoPid] = await Promise.all([
      backendPidOf(barrier),
      backendPidOf(racerOne),
      backendPidOf(racerTwo),
    ]);

    const [first, second] = await withParticipationLockHeld(competitionId, async (track) => {
      const firstRun = track(
        cancelCabangForInsufficientParticipation(
          ownerId,
          competitionId,
          cabangX,
          racerOne.db as never,
        ),
      );
      await awaitBlockedBy(onePid, barrierPid, "the cancel of the first cabang");

      const secondRun = track(
        cancelCabangForInsufficientParticipation(
          ownerId,
          competitionId,
          cabangY,
          racerTwo.db as never,
        ),
      );
      await awaitBlockedBy(twoPid, barrierPid, "the cancel of the second cabang");

      return [firstRun, secondRun] as const;
    }).then(async ([firstRun, secondRun]) => [await firstRun, await secondRun] as const);

    expect(first.ok, "the first cancel threw").toBe(true);
    expect(second.ok, "the second cancel threw").toBe(true);
    if (!first.ok || !second.ok) return;

    for (const cabangId of [cabangX, cabangY]) {
      const row = await cabangRowOf(cabangId);
      expect(row.cancelledAt).not.toBeNull();
      expect(row.cancellationReason).toBe("insufficient_participants");
    }
    const competition = await competitionRowOf(competitionId);
    expect(competition.status).toBe("published");
    expect(competition.cancelledAt).not.toBeNull();
    expect(competition.cancellationReason).toBe("all_cabang_cancelled");
    const cancelledByResult = [first.value, second.value].filter(
      (result) => result.competitionCancelled,
    );
    expect(cancelledByResult).toHaveLength(1);
  });
});
