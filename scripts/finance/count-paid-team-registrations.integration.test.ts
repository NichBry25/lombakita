// @vitest-environment node
//
// The script opens its own connection, so what it counts has to be committed. Every planted row
// carries the marker and is removed again in the `finally` below.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { describe, expect, it } from "vitest";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import { parseDatabaseHost } from "../lib/local-database-host";

const MARKER = "countfx";
const DAY_MS = 24 * 60 * 60 * 1000;

const openConnection = () => {
  const sql = postgres(TEST_DATABASE_URL!, { max: 1 });
  return { sql, db: drizzle(sql, { schema }) };
};

type Connection = ReturnType<typeof openConnection>;

const seedUser = async (connection: Connection, label: string): Promise<string> => {
  const id = `${MARKER}_${Date.now()}_${label}`;
  const [user] = await connection.db
    .insert(schema.users)
    .values({ email: `${id}@example.test`, username: id, candidateVerifiedAt: new Date() })
    .returning({ id: schema.users.id });
  return user!.id;
};

const seedCompetition = async (
  connection: Connection,
  institutionId: string,
  label: string,
  feeAmount: number | null,
): Promise<{ competitionId: string; categoryId: string }> => {
  const [competition] = await connection.db
    .insert(schema.competitions)
    .values({
      institutionId,
      slug: `${MARKER}-comp-${Date.now()}-${label}`,
      title: `Count ${label}`,
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 4,
      registrationEndAt: new Date(Date.now() - DAY_MS),
      minimumParticipantEntries: 1,
      feeAmount,
      feeCurrency: feeAmount === null ? null : "IDR",
    })
    .returning({ id: schema.competitions.id });
  const categoryId = await plantCabangFromCompetition(connection.db, competition!.id);
  return { competitionId: competition!.id, categoryId };
};

// A cabang takes each team name once.
let teamCount = 0;

const seedTeam = async (
  connection: Connection,
  cabang: { competitionId: string; categoryId: string },
  status: "forming" | "submitted",
  memberIds: readonly string[],
  captainId: string,
): Promise<string> => {
  const [team] = await connection.db
    .insert(schema.teams)
    .values({ ...cabang, captainId, name: `Tim ${MARKER} ${teamCount++}`, status })
    .returning({ id: schema.teams.id });
  for (const userId of memberIds) {
    const role = userId === captainId ? "captain" : "member";
    await connection.db
      .insert(schema.teamMemberships)
      .values({ teamId: team!.id, userId, role, status: "active" });
  }
  return team!.id;
};

const seedConfirmedRow = async (
  connection: Connection,
  cabang: { competitionId: string; categoryId: string },
  teamId: string,
  studentId: string,
): Promise<void> => {
  await connection.db
    .insert(schema.competitionRegistrations)
    .values({ ...cabang, teamId, studentId, registrationType: "team", status: "confirmed" });
};

// One row for the first two numbers and one for each arm of the third, beside teams that must not
// be counted: a free one, a paid one with no confirmed row and a forming one.
const plantCountedRows = async (connection: Connection): Promise<void> => {
  const [institution] = await connection.db
    .insert(schema.institutions)
    .values({
      slug: `${MARKER}-inst-${Date.now()}`,
      institutionType: "company",
      displayName: `Count ${MARKER}`,
    })
    .returning({ id: schema.institutions.id });
  const institutionId = institution!.id;

  const captain = await seedUser(connection, "captain");
  const teammate = await seedUser(connection, "teammate");
  const outsider = await seedUser(connection, "outsider");
  const bothMembers = [captain, teammate];

  const paid = await seedCompetition(connection, institutionId, "paid", 150_000);
  const paidTeam = await seedTeam(connection, paid, "submitted", bothMembers, captain);
  await seedConfirmedRow(connection, paid, paidTeam, captain);
  await seedConfirmedRow(connection, paid, paidTeam, outsider);
  await seedTeam(connection, paid, "submitted", bothMembers, captain);
  await seedTeam(connection, paid, "forming", bothMembers, captain);

  const free = await seedCompetition(connection, institutionId, "free", null);
  const freeTeam = await seedTeam(connection, free, "submitted", bothMembers, captain);
  await seedConfirmedRow(connection, free, freeTeam, captain);

  const cancelledCabang = await seedCompetition(connection, institutionId, "cabang", null);
  await connection.sql`
    update competition_categories
    set cancelled_at = now(), cancellation_reason = 'insufficient_participants'
    where id = ${cancelledCabang.categoryId}`;
  await seedTeam(connection, cancelledCabang, "submitted", [], captain);

  const cancelledLomba = await seedCompetition(connection, institutionId, "lomba", null);
  await connection.sql`
    update competitions set cancelled_at = now(), cancellation_reason = 'fraud'
    where id = ${cancelledLomba.competitionId}`;
  await seedTeam(connection, cancelledLomba, "submitted", [], captain);
};

const purgeMarkedRows = async (connection: Connection): Promise<void> => {
  const slug = `${MARKER}-%`;
  await connection.sql`
    delete from competition_registrations where competition_id in
      (select id from competitions where slug like ${slug})`;
  await connection.sql`
    delete from teams where competition_id in
      (select id from competitions where slug like ${slug})`;
  await connection.sql`delete from competitions where slug like ${slug}`;
  await connection.sql`delete from institutions where slug like ${slug}`;
  await connection.sql`delete from users where username like ${`${MARKER}_%`}`;
};

const countMarkedRows = async (connection: Connection): Promise<number> => {
  const slug = `${MARKER}-%`;
  const [row] = await connection.sql<{ count: number }[]>`
    select (
      (select count(*) from competitions where slug like ${slug}) +
      (select count(*) from institutions where slug like ${slug}) +
      (select count(*) from users where username like ${`${MARKER}_%`})
    )::int as count`;
  return row!.count;
};

// Through the package.json entry, which is how the developer runs it.
const readPrintedLines = async (): Promise<string[]> => {
  const { stdout } = await promisify(execFile)(
    "npm",
    ["run", "--silent", "verify:paid-team-registrations"],
    { env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL } },
  );
  return stdout.trim().split("\n");
};

const numbersOf = (lines: readonly string[]): number[] =>
  lines.slice(1).map((line) => Number(line.split(": ").at(-1)));

describe.skipIf(skipWithoutDatabase)("the paid team registration count", () => {
  it("counts a planted row under each of its three numbers and prints no person's data", async () => {
    const connection = openConnection();
    const purgeOnSignal = () => {
      void purgeMarkedRows(connection).catch(() => undefined);
    };
    process.on("SIGINT", purgeOnSignal);
    process.on("SIGTERM", purgeOnSignal);

    try {
      await purgeMarkedRows(connection);
      const before = numbersOf(await readPrintedLines());

      await plantCountedRows(connection);
      const lines = await readPrintedLines();

      expect(lines[0]).toBe(`Database host: ${parseDatabaseHost(TEST_DATABASE_URL!)}`);
      expect(lines.slice(1).map((line) => line.split(": ")[0])).toEqual([
        "Active members of a submitted paid team without a confirmed row",
        "Confirmed team rows whose person is not an active member of that team",
        "Submitted teams in a cancelled cabang or a cancelled lomba",
      ]);
      const added = numbersOf(lines).map((count, index) => count - before[index]!);
      expect(added).toEqual([1, 1, 2]);
      expect(lines.join("\n")).not.toContain(MARKER);
      expect(lines.join("\n")).not.toContain("@");
    } finally {
      try {
        await purgeMarkedRows(connection);
        expect(await countMarkedRows(connection), "planted rows were left behind").toBe(0);
      } finally {
        process.off("SIGINT", purgeOnSignal);
        process.off("SIGTERM", purgeOnSignal);
        await connection.sql.end();
      }
    }
  });
});
