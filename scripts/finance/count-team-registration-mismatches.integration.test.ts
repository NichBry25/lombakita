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
  status: "forming" | "submitted" | "cancelled",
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

const seedTeamRow = async (
  connection: Connection,
  cabang: { competitionId: string; categoryId: string },
  teamId: string,
  studentId: string,
  status: "confirmed" | "cancelled",
): Promise<void> => {
  await connection.db
    .insert(schema.competitionRegistrations)
    .values({ ...cabang, teamId, studentId, registrationType: "team", status });
};

const seedRemovedMembership = async (
  connection: Connection,
  teamId: string,
  userId: string,
): Promise<void> => {
  await connection.db
    .insert(schema.teamMemberships)
    .values({ teamId, userId, role: "member", status: "removed" });
};

// Two rows for each of the first two numbers and one for each arm of the third, beside teams and
// members that must not be counted: a free team, a paid one with no confirmed row, a forming one, a
// cancelled one in a cancelled cabang, a deleted account with no row and a removed member whose only
// row is cancelled.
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
  const cancelledRowHolder = await seedUser(connection, "cancelledrow");
  const removedRowHolder = await seedUser(connection, "removedrow");
  const removedCancelledHolder = await seedUser(connection, "removedcancelled");
  const deletedAccount = await seedUser(connection, "deleted");
  await connection.sql`update users set status = 'deactivated' where id = ${deletedAccount}`;

  const paid = await seedCompetition(connection, institutionId, "paid", 150_000);
  const paidMembers = [...bothMembers, cancelledRowHolder, deletedAccount];
  const paidTeam = await seedTeam(connection, paid, "submitted", paidMembers, captain);
  await seedTeamRow(connection, paid, paidTeam, captain, "confirmed");
  await seedTeamRow(connection, paid, paidTeam, outsider, "confirmed");
  await seedTeamRow(connection, paid, paidTeam, cancelledRowHolder, "cancelled");
  await seedRemovedMembership(connection, paidTeam, removedRowHolder);
  await seedTeamRow(connection, paid, paidTeam, removedRowHolder, "confirmed");
  await seedRemovedMembership(connection, paidTeam, removedCancelledHolder);
  await seedTeamRow(connection, paid, paidTeam, removedCancelledHolder, "cancelled");
  await seedTeam(connection, paid, "submitted", bothMembers, captain);
  await seedTeam(connection, paid, "forming", bothMembers, captain);

  const free = await seedCompetition(connection, institutionId, "free", null);
  const freeTeam = await seedTeam(connection, free, "submitted", bothMembers, captain);
  await seedTeamRow(connection, free, freeTeam, captain, "confirmed");

  const cancelledCabang = await seedCompetition(connection, institutionId, "cabang", null);
  await connection.sql`
    update competition_categories
    set cancelled_at = now(), cancellation_reason = 'insufficient_participants'
    where id = ${cancelledCabang.categoryId}`;
  await seedTeam(connection, cancelledCabang, "submitted", [], captain);
  await seedTeam(connection, cancelledCabang, "cancelled", [], captain);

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
    ["run", "--silent", "count:team-registration-mismatches"],
    { env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL } },
  );
  return stdout.trim().split("\n");
};

const numbersOf = (lines: readonly string[]): number[] =>
  lines.slice(1).map((line) => Number(line.split(": ").at(-1)));

describe.skipIf(skipWithoutDatabase)("the team registration mismatch count", () => {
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
      expect(added).toEqual([2, 2, 2]);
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

const PLANTED_PASSWORD = "countfx-planted-password";
const PLANTED_PASSWORD_WITH_AT_AND_COMMA = "front@piece,rest";

describe("the team registration mismatch count when its database cannot be read", () => {
  it("prints one sentence with the error code and no part of the connection string", async () => {
    // Nothing listens on port 1.
    const run = promisify(execFile)(
      "npm",
      ["run", "--silent", "count:team-registration-mismatches"],
      {
        env: {
          ...process.env,
          DATABASE_URL: `postgres://role_x:${PLANTED_PASSWORD}@localhost:1/db`,
        },
      },
    );

    await expect(run).rejects.toMatchObject({
      code: 1,
      stdout: "Database host: localhost\n",
      stderr: "The database could not be read (ECONNREFUSED)\n",
    });
  });
});

describe("a DATABASE_URL the team registration mismatch count refuses", () => {
  // The exact output, so no part of the value and so none of the password is printed.
  it.each([
    ["without its postgres:// start", `user:${PLANTED_PASSWORD}@db.example.test:5432/lombakita`],
    ["with one slash", `postgres:/user:${PLANTED_PASSWORD}@db.example.test:5432/lombakita`],
    ["with no host", `postgres:///lombakita?password=${PLANTED_PASSWORD}`],
    [
      "with an @ and then a slash in the password",
      `postgres://user:planted@${PLANTED_PASSWORD}/rest@db.example.test:5432/lombakita`,
    ],
    [
      "with an @ and then a question mark in the password",
      `postgres://user:planted@${PLANTED_PASSWORD}?rest@db.example.test:5432/lombakita`,
    ],
    [
      "with an @ and then a hash in the password",
      `postgres://user:planted@${PLANTED_PASSWORD}#rest@db.example.test:5432/lombakita`,
    ],
    [
      "with its user part percent-encoded into the host",
      `postgres://user%3A${PLANTED_PASSWORD}%40db.example.test:5432/lombakita`,
    ],
    [
      "with an @ and then a comma in the password",
      `postgres://role_x:${PLANTED_PASSWORD_WITH_AT_AND_COMMA}@real-db.example:1/db`,
    ],
  ])("%s", async (_, databaseUrl) => {
    const run = promisify(execFile)(
      "npm",
      ["run", "--silent", "count:team-registration-mismatches"],
      { env: { ...process.env, DATABASE_URL: databaseUrl } },
    );

    await expect(run).rejects.toMatchObject({
      code: 1,
      stdout: "",
      stderr: "DATABASE_URL must start with postgres:// or postgresql:// and name a host\n",
    });
  });
});
