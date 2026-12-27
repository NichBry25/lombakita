// @vitest-environment node
//
// The script opens its own connection, so what it reads has to be committed. Every planted row
// carries the marker and is removed again in the `finally` below. No run here passes --apply with
// counts that could match the database it reads.

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { describe, expect, it } from "vitest";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { parseDatabaseHost } from "../lib/local-database-host";

const MARKER = "movefx";
const DAY_MS = 24 * 60 * 60 * 1000;
const GENERAL_DESCRIPTION = `Keterangan umum ${MARKER}.`;
const CABANG_DESCRIPTION = `Uraian cabang ${MARKER}.`;
const COUNT_LABELS = [
  "Reposts to move: ",
  "Cabang of these reposts: ",
  "Reposts whose general description is shown nowhere afterwards: ",
];
const MOVE_WITH_UNREACHABLE_COUNTS = ["--apply", "--reposts=999999999", "--cabang=999999999"];

const openConnection = () => {
  const sql = postgres(TEST_DATABASE_URL!, { max: 1 });
  return { sql, db: drizzle(sql, { schema }) };
};

type Connection = ReturnType<typeof openConnection>;

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

const freshPart = (): string => randomUUID().slice(0, 8);

const plantStaff = async (connection: Connection): Promise<string> => {
  const id = `${MARKER}_${freshPart()}`;
  const [user] = await connection.db
    .insert(schema.users)
    .values({
      email: `${id}@example.test`,
      username: id,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  return user!.id;
};

const houseWorkspaceId = async (connection: Connection): Promise<string> => {
  const [row] = await connection.sql<{ id: string }[]>`
    select id from institutions where is_house_workspace`;
  return row!.id;
};

const unmovedRowValues = async (connection: Connection) => {
  const id = freshPart();
  const registrationUrl = `https://lomba.example/${MARKER}/${id}`;
  return {
    institutionId: await houseWorkspaceId(connection),
    createdByUserId: await plantStaff(connection),
    channel: "staff_repost" as const,
    slug: `${MARKER}-${id}`,
    title: `Lomba ${MARKER} ${id}`,
    description: GENERAL_DESCRIPTION,
    registrationUrl,
    registrationUrlKey: registrationUrl.replace("https://", ""),
  };
};

// One transaction, because the check of a published repost reads the cabang at the commit.
const plantPublishedOfTwoCabang = async (connection: Connection): Promise<string> => {
  const values = await unmovedRowValues(connection);
  const closeAt = new Date(Date.now() + 14 * DAY_MS);
  return connection.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.competitions)
      .values({
        ...values,
        status: "published",
        publishedAt: new Date(),
        location: "online",
        organizerDisplayName: `Penyelenggara ${MARKER}`,
        registrationEndAt: closeAt,
        registrationEndHasTime: true,
      })
      .returning({ id: schema.competitions.id });
    for (const position of [0, 1]) {
      const [category] = await tx
        .insert(schema.competitionCategories)
        .values({
          competitionId: row!.id,
          position,
          title: `Cabang ${MARKER} ${position}`,
          description: CABANG_DESCRIPTION,
          mode: "individual",
          registrationEndAt: closeAt,
          registrationEndHasTime: true,
          audience: ["umum"],
          feeState: "free",
        })
        .returning({ id: schema.competitionCategories.id });
      await tx
        .insert(schema.competitionCategoryTopics)
        .values({ categoryId: category!.id, topic: "design", position: 0 });
    }
    return row!.id;
  });
};

const plantDeletedDraftOfOneCabang = async (connection: Connection): Promise<string> => {
  const values = await unmovedRowValues(connection);
  const [row] = await connection.db
    .insert(schema.competitions)
    .values({ ...values, status: "draft", deletedAt: new Date() })
    .returning({ id: schema.competitions.id });
  await connection.db
    .insert(schema.competitionCategories)
    .values({ competitionId: row!.id, position: 0, title: `Cabang ${MARKER}` });
  return row!.id;
};

const plantTwoUnmovedReposts = async (connection: Connection): Promise<string[]> => [
  await plantPublishedOfTwoCabang(connection),
  await plantDeletedDraftOfOneCabang(connection),
];

const storedOf = async (connection: Connection, competitionId: string) => ({
  rows: await connection.db
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId)),
  cabang: await connection.db
    .select()
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position)),
});

const purgeMarkedRows = async (connection: Connection): Promise<void> => {
  await connection.sql`delete from competitions where slug like ${`${MARKER}-%`}`;
  await connection.sql`delete from users where username like ${`${MARKER}_%`}`;
};

const countMarkedRows = async (connection: Connection): Promise<number> => {
  const [row] = await connection.sql<{ count: number }[]>`
    select (
      (select count(*) from competitions where slug like ${`${MARKER}-%`}) +
      (select count(*) from competition_categories where title like ${`Cabang ${MARKER}%`}) +
      (select count(*) from users where username like ${`${MARKER}_%`})
    )::int as count`;
  return row!.count;
};

const withPlantedRows = async (body: (connection: Connection) => Promise<void>): Promise<void> => {
  const connection = openConnection();
  const purgeOnSignal = () => {
    void purgeMarkedRows(connection).catch(() => undefined);
  };
  process.on("SIGINT", purgeOnSignal);
  process.on("SIGTERM", purgeOnSignal);

  try {
    await purgeMarkedRows(connection);
    await body(connection);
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
};

// ── Runs ─────────────────────────────────────────────────────────────────────────────────────

// Through the package.json entry, which is how the developer runs it.
const runScript = (args: string[], databaseUrl = TEST_DATABASE_URL) =>
  promisify(execFile)("npm", ["run", "--silent", "move:repost-cabang-fields", "--", ...args], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });

const hostLine = (): string => `Database host: ${parseDatabaseHost(TEST_DATABASE_URL!)}`;

// The list, with the shape of its lines asserted and its three counts read from them.
const readList = async () => {
  const { stdout } = await runScript([]);
  const lines = stdout.trimEnd().split("\n");
  expect(lines).toHaveLength(5);
  expect(lines[0]).toBe(hostLine());

  const [reposts, cabang, hiddenDescriptions] = COUNT_LABELS.map((label, index) => {
    const line = lines[index + 1]!;
    expect(line.startsWith(label)).toBe(true);
    const count = line.slice(label.length);
    expect(count).toMatch(/^\d+$/);
    return Number(count);
  });
  const counts = {
    reposts: reposts!,
    cabang: cabang!,
    hiddenDescriptions: hiddenDescriptions!,
  };
  return { stdout, lastLine: lines[4], counts };
};

describe.skipIf(skipWithoutDatabase)("the move of the repost values to their cabang", () => {
  it("lists the counts and changes nothing", async () => {
    await withPlantedRows(async (connection) => {
      const before = await readList();
      const plantedIds = await plantTwoUnmovedReposts(connection);

      const after = await readList();

      const { reposts, cabang } = after.counts;
      expect(after.lastLine).toBe(
        `Nothing was changed. To move them run: npm run move:repost-cabang-fields -- --apply --reposts=${reposts} --cabang=${cabang}`,
      );
      expect({
        reposts: reposts - before.counts.reposts,
        cabang: cabang - before.counts.cabang,
        hiddenDescriptions: after.counts.hiddenDescriptions - before.counts.hiddenDescriptions,
      }).toEqual({ reposts: 2, cabang: 3, hiddenDescriptions: 1 });
      expect(after.stdout).not.toContain(MARKER);
      expect(after.stdout).not.toContain("@");
      expect(after.stdout).not.toContain("http");
      for (const competitionId of plantedIds) {
        const { rows } = await storedOf(connection, competitionId);
        expect(rows[0]!.cabangFieldsMovedAt).toBeNull();
      }
    });
  });

  it("refuses --apply without both counts, and counts without --apply", async () => {
    for (const args of [
      ["--apply"],
      ["--apply", "--reposts=1"],
      ["--apply", "--reposts=1", "--cabang=abc"],
      ["--reposts=1", "--cabang=1"],
      ["--aply"],
    ]) {
      await expect(runScript(args), args.join(" ")).rejects.toMatchObject({
        code: 1,
        stdout: "",
        stderr:
          "Use no argument to list, or --apply --reposts=<n> --cabang=<n> with the counts of the list. Nothing was moved.\n",
      });
    }
  });

  it("refuses counts that are not those of now", async () => {
    await withPlantedRows(async (connection) => {
      const plantedIds = await plantTwoUnmovedReposts(connection);
      const storedBefore = await Promise.all(plantedIds.map((id) => storedOf(connection, id)));

      await expect(runScript(MOVE_WITH_UNREACHABLE_COUNTS)).rejects.toMatchObject({
        code: 1,
        stdout: `${hostLine()}\n`,
        stderr: expect.stringMatching(
          /^The counts changed: \d+ reposts and \d+ cabang now\. Nothing was moved\. Run the list again\.\n$/,
        ),
      });

      const storedAfter = await Promise.all(plantedIds.map((id) => storedOf(connection, id)));
      expect(storedAfter).toEqual(storedBefore);
    });
  });
});

// Nothing listens on port 1.
const CLOSED_PORT_DATABASE_URL = "postgres://role_x:s3cret@localhost:1/db";

describe("the move of the repost values when its database cannot be read", () => {
  it("prints one sentence with the error code when the database cannot be read", async () => {
    for (const args of [[], MOVE_WITH_UNREACHABLE_COUNTS]) {
      await expect(runScript(args, CLOSED_PORT_DATABASE_URL)).rejects.toMatchObject({
        code: 1,
        stdout: "Database host: localhost\n",
        stderr: "The database could not be read (ECONNREFUSED)\n",
      });
    }
  });
});

const PLANTED_PASSWORD = "countfx-planted-password";
const PLANTED_PASSWORD_WITH_AT_AND_COMMA = "front@piece,rest";

describe("a DATABASE_URL the move of the repost values refuses", () => {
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
    await expect(runScript([], databaseUrl)).rejects.toMatchObject({
      code: 1,
      stdout: "",
      stderr: "DATABASE_URL must start with postgres:// or postgresql:// and name a host\n",
    });
  });
});
