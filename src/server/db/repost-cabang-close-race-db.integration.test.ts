// @vitest-environment node
//
// THE LOCK OF THE "A PUBLISHED REPOST'S CABANG ARE COMPLETE" CHECK, UNDER REAL CONTENTION.
//
// The rolled-back files cannot show two transactions queueing on one repost, because one connection
// cannot wait on itself. This file COMMITS, on three connections: a control that plants and reads,
// and two racers. Connection 1 deletes the latest cabang and lowers the repost close. Connection 2
// moves the close of the other cabang later and asks for its deferred checks at once. The check
// takes the repost row lock first, so connection 2 waits for connection 1's commit and then reads
// its rows, and the committed state never holds a repost close that differs from its latest cabang.
//
// Everything this file creates hangs under an institution whose slug starts with MARKER. It is
// deleted again in a finally block, and what survived is asserted. The sweep at beforeAll removes
// what a killed run left behind.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import {
  findPostgresDriverError,
  type PostgresDriverError,
} from "@/server/db/postgres-driver-error";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const MARKER = "cabangrace";

const LOCK_WAIT_MS = 500;

const openConnection = (): postgres.Sql =>
  postgres(TEST_DATABASE_URL!, {
    // One connection per racer, never recycled: the lock wait is read against the backend each
    // racer's queries land on.
    max: 1,
    idle_timeout: 0,
  });

let control: postgres.Sql;
let firstRacer: postgres.Sql;
let secondRacer: postgres.Sql;

const purgeOnSignal = (): void => {
  void sweepLeftovers().catch(() => undefined);
};

beforeAll(async () => {
  if (skipWithoutDatabase) return;
  control = openConnection();
  firstRacer = openConnection();
  secondRacer = openConnection();
  await sweepLeftovers();
  process.on("SIGINT", purgeOnSignal);
  process.on("SIGTERM", purgeOnSignal);
});

afterAll(async () => {
  process.off("SIGINT", purgeOnSignal);
  process.off("SIGTERM", purgeOnSignal);
  await control?.end();
  await firstRacer?.end();
  await secondRacer?.end();
});

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

// Starts the work immediately and captures its outcome, so a rejection is data rather than noise.
const settle = <T>(work: PromiseLike<T>): Promise<Settled<T>> =>
  Promise.resolve(work).then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// postgres.js types a transaction handle without its tagged-template call signature, though it is
// callable at runtime, so the handle is read through the Sql type.
const asSql = (transaction: postgres.TransactionSql): postgres.Sql =>
  transaction as unknown as postgres.Sql;

const closeAt = (day: number): string => `2027-01-${String(day).padStart(2, "0")}T16:59:00.000Z`;

type Survivors = { institutions: number; competitions: number; cabang: number };

const removeInstitutionTree = async (institutionId: string): Promise<Survivors> => {
  const competitions = await control<{ id: string }[]>`
    select id from competitions where institution_id = ${institutionId}`;
  const competitionIds = competitions.map((row) => row.id);

  await control`delete from competitions where institution_id = ${institutionId}`;
  await control`delete from institutions where id = ${institutionId}`;

  const institutions = await control<{ count: number }[]>`
    select count(*)::int as count from institutions where id = ${institutionId}`;
  const survivingCompetitions = await control<{ count: number }[]>`
    select count(*)::int as count from competitions where id in ${control(competitionIds.length > 0 ? competitionIds : [""])}`;
  const survivingCabang = await control<{ count: number }[]>`
    select count(*)::int as count from competition_categories
    where competition_id in ${control(competitionIds.length > 0 ? competitionIds : [""])}`;

  return {
    institutions: institutions[0]!.count,
    competitions: survivingCompetitions[0]!.count,
    cabang: survivingCabang[0]!.count,
  };
};

const sweepLeftovers = async (): Promise<void> => {
  const leftovers = await control<{ id: string }[]>`
    select id from institutions where slug like ${`${MARKER}-%`}`;
  for (const leftover of leftovers) {
    await removeInstitutionTree(leftover.id);
  }
};

type PlantedRace = { institutionId: string; repostId: string; cabangX: string; cabangY: string };

const plantCompleteCabang = async (
  sql: postgres.Sql,
  repostId: string,
  position: number,
  closeDay: number,
): Promise<string> => {
  const [cabang] = await sql<{ id: string }[]>`
    insert into competition_categories
      (competition_id, position, title, registration_end_at, registration_end_has_time, audience, fee_state)
    values
      (${repostId}, ${position}, ${`Cabang ${position}`}, ${closeAt(closeDay)}, false,
       '{sma_smk}'::competition_audience[], 'free')
    returning id`;
  await sql`
    insert into competition_category_topics (category_id, topic, position)
    values (${cabang!.id}, 'quiz', 0)`;
  return cabang!.id;
};

/** A committed published repost with cabang X closing on day 20 and cabang Y closing on day 10. */
const plantPublishedRepostWithTwoCabang = async (): Promise<PlantedRace> => {
  const suffix = `${Date.now()}`;
  return control.begin(async (transaction) => {
    const sql = asSql(transaction);
    const [institution] = await sql<{ id: string }[]>`
      insert into institutions (slug, institution_type, display_name)
      values (${`${MARKER}-${suffix}`}, 'company', ${`Cabang Race ${suffix}`})
      returning id`;
    const [repost] = await sql<{ id: string }[]>`
      insert into competitions
        (institution_id, slug, title, status, channel, source_platform, source_account,
         source_taken_on, original_post_url, original_post_url_key, registration_url,
         registration_url_key, registration_end_at, registration_end_has_time)
      values
        (${institution!.id}, ${`repost-${suffix}`}, 'Lomba Repost', 'published', 'staff_repost',
         'instagram', '@penyelenggara', '2026-12-01', ${`https://example.test/post-${suffix}`},
         ${`example.test/post-${suffix}`}, ${`https://example.test/daftar-${suffix}`},
         ${`example.test/daftar-${suffix}`}, ${closeAt(20)}, false)
      returning id`;
    const cabangX = await plantCompleteCabang(sql, repost!.id, 0, 20);
    const cabangY = await plantCompleteCabang(sql, repost!.id, 1, 10);
    return {
      institutionId: institution!.id,
      repostId: repost!.id,
      cabangX,
      cabangY,
    };
  });
};

describe.skipIf(skipWithoutDatabase)("repost cabang close race", () => {
  it("two concurrent edits never commit a close that differs from the latest cabang", async () => {
    const planted = await plantPublishedRepostWithTwoCabang();
    let releaseFirstRacer: () => void = () => undefined;
    const racersInFlight: Promise<unknown>[] = [];
    try {
      let firstRacerReady!: () => void;
      const firstRacerIsReady = new Promise<void>((resolve) => (firstRacerReady = resolve));
      const firstRacerMayCommit = new Promise<void>((resolve) => (releaseFirstRacer = resolve));

      const firstRacerDone = settle(
        firstRacer.begin(async (transaction) => {
          const tx = asSql(transaction);
          await tx`delete from competition_categories where id = ${planted.cabangX}`;
          await tx`update competitions set registration_end_at = ${closeAt(10)}
                   where id = ${planted.repostId}`;
          firstRacerReady();
          await firstRacerMayCommit;
        }),
      );
      racersInFlight.push(firstRacerDone);
      await Promise.race([
        firstRacerIsReady,
        firstRacerDone.then(() => {
          throw new Error("connection 1 ended before it held its changes");
        }),
      ]);

      const pidRows = await secondRacer<{ pid: number }[]>`select pg_backend_pid() as pid`;
      const secondRacerPid = pidRows[0]!.pid;
      let secondStatementFinished = false;
      let secondRacerStarted!: () => void;
      const secondRacerHasStarted = new Promise<void>((resolve) => (secondRacerStarted = resolve));

      const secondRacerDone = settle(
        secondRacer.begin(async (transaction) => {
          const tx = asSql(transaction);
          await tx`update competition_categories set registration_end_at = ${closeAt(15)}
                   where id = ${planted.cabangY}`;
          const immediateChecks = settle(tx.unsafe("set constraints all immediate"));
          void immediateChecks.then(() => {
            secondStatementFinished = true;
          });
          secondRacerStarted();
          const outcome = await immediateChecks;
          if (!outcome.ok) throw outcome.error;
        }),
      );
      racersInFlight.push(secondRacerDone);
      await Promise.race([
        secondRacerHasStarted,
        secondRacerDone.then(() => {
          throw new Error("connection 2 ended before it asked for its checks");
        }),
      ]);

      await sleep(LOCK_WAIT_MS);
      const waiting = await control<{ count: number }[]>`
        select count(*)::int as count from pg_stat_activity
        where pid = ${secondRacerPid} and wait_event_type = 'Lock'`;

      expect(secondStatementFinished).toBe(false);
      expect(waiting[0]!.count).toBe(1);

      releaseFirstRacer();
      const firstOutcome = await firstRacerDone;
      const secondOutcome = await secondRacerDone;

      expect(firstOutcome.ok).toBe(true);
      expect(secondOutcome.ok).toBe(false);
      if (secondOutcome.ok) throw new Error("connection 2 committed");
      const refusal = findPostgresDriverError(secondOutcome.error);
      const { message } = refusal as PostgresDriverError & { message?: string };
      expect(refusal?.code).toBe("23514");
      expect(message).toBe("repost_categories_invalid");

      const cabang = await control<{ id: string; registration_end_at: Date }[]>`
        select id, registration_end_at from competition_categories
        where competition_id = ${planted.repostId} order by position`;
      const [repost] = await control<{ registration_end_at: Date }[]>`
        select registration_end_at from competitions where id = ${planted.repostId}`;

      expect(cabang.map((row) => row.id)).toEqual([planted.cabangY]);
      expect(cabang[0]!.registration_end_at.toISOString()).toBe(closeAt(10));
      expect(repost!.registration_end_at.toISOString()).toBe(closeAt(10));
    } finally {
      releaseFirstRacer();
      await Promise.all(racersInFlight);
      const survivors = await removeInstitutionTree(planted.institutionId);
      expect(survivors).toEqual({ institutions: 0, competitions: 0, cabang: 0 });
    }
  });
});
