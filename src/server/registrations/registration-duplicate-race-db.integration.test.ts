// @vitest-environment node
//
// A registration that lands between another request's check and its insert is refused by the unique
// index, and that refusal answers as the check does. The row is held uncommitted on a second
// connection, so the service reads no row, inserts, and waits for the index.
//
// The rows are committed, because a second connection cannot contend over rows it cannot see, and
// are deleted again.

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import { competitions, institutions, users } from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import { createIndividualRegistration } from "@/server/registrations/registration-service";

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueRegistrationConfirmed: vi.fn(async () => undefined),
}));

const MARKER = "regduplicate";
const REGISTERED_AT = new Date("2026-09-01T03:00:00.000Z");
const BARRIER_TIMEOUT_MS = 5_000;
const BARRIER_POLL_MS = 5;

const openConnection = () => {
  const sql = postgres(TEST_DATABASE_URL!, { max: 1, idle_timeout: 0 });
  return { sql, db: drizzle(sql, { schema }) };
};

type Connection = ReturnType<typeof openConnection>;

const purgeMarkedRows = async (control: Connection): Promise<void> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;
  const markedCompetitions = control.sql`select id from competitions where slug like ${slug}`;

  await control.sql`
    delete from competition_registrations where competition_id in (${markedCompetitions})`;
  await control.sql`delete from competitions where slug like ${slug}`;
  await control.sql`delete from institutions where slug like ${slug}`;
  await control.sql`delete from users where username like ${username}`;
};

const seedFreeCompetition = async (database: Database) => {
  const suffix = Date.now().toString(36);
  const username = `${MARKER}_${suffix}`;
  const [candidate] = await database
    .insert(users)
    .values({
      email: `${username}@example.test`,
      username,
      candidateVerifiedAt: REGISTERED_AT,
    })
    .returning({ id: users.id });
  const [institution] = await database
    .insert(institutions)
    .values({
      slug: `${MARKER}-inst-${suffix}`,
      institutionType: "company",
      displayName: `Duplicate ${suffix}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  const [competition] = await database
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `${MARKER}-comp-${suffix}`,
      title: `Duplicate ${suffix}`,
      status: "published",
      mode: "individual",
      registrationStartAt: new Date("2026-08-25T00:00:00.000Z"),
      registrationEndAt: new Date("2026-10-01T00:00:00.000Z"),
      eventStartAt: new Date("2026-11-01T00:00:00.000Z"),
    })
    .returning({ id: competitions.id });
  const cabangId = await plantCabangFromCompetition(database as never, competition!.id);

  return { candidateId: candidate!.id, competitionId: competition!.id, cabangId };
};

const backendPidOf = async (connection: Connection): Promise<number> => {
  const [row] = await connection.sql<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return Number(row!.pid);
};

const awaitBlockedBy = async (control: Connection, waiterPid: number, holderPid: number) => {
  const deadline = Date.now() + BARRIER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const rows = await control.sql<{ pid: number }[]>`
      select unnest(pg_blocking_pids(${waiterPid})) as pid`;
    if (rows.some((row) => Number(row.pid) === holderPid)) return;
    await new Promise((resolve) => setTimeout(resolve, BARRIER_POLL_MS));
  }
  throw new Error("the registration never waited for the held row");
};

describe.skipIf(skipWithoutDatabase)("two registrations of one person at once", () => {
  let control: Connection;
  let holder: Connection;
  let racer: Connection;

  beforeAll(async () => {
    control = openConnection();
    holder = openConnection();
    racer = openConnection();
    await purgeMarkedRows(control);
  });

  afterAll(async () => {
    await purgeMarkedRows(control);
    for (const connection of [racer, holder, control]) await connection.sql.end({ timeout: 5 });
  });

  it("answers registration_already_exists to the one the index refuses", async () => {
    const seed = await seedFreeCompetition(control.db as unknown as Database);
    const holderPid = await backendPidOf(holder);
    const racerPid = await backendPidOf(racer);
    let second: Promise<unknown> | undefined;

    await holder.sql.begin(async (tx) => {
      await tx.unsafe(
        `insert into competition_registrations (competition_id, category_id, student_id, status)
         values ($1, $2, $3, 'confirmed')`,
        [seed.competitionId, seed.cabangId, seed.candidateId],
      );
      second = createIndividualRegistration(
        seed.candidateId,
        seed.competitionId,
        racer.db as unknown as Database,
        REGISTERED_AT,
        seed.cabangId,
      ).catch((error: unknown) => error);
      await awaitBlockedBy(control, racerPid, holderPid);
    });

    expect(await second).toMatchObject({ code: "registration_already_exists", status: 409 });
  }, 60_000);
});
