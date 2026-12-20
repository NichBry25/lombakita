// @vitest-environment node
//
// The group links of a hosted cabang and the copy that moved each existing link into the new table,
// against a real Postgres. Each case runs inside a transaction that is always rolled back, and a
// refusal runs in a nested transaction so the outer one stays usable for the next statement. The
// database is the guard here, so the writes are direct and no service builds them.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { SQL, TransactionRollbackError, sql } from "drizzle-orm";
import postgres from "postgres";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const appClient = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const appDb = appClient ? drizzle(appClient) : null;

afterAll(async () => {
  await appClient?.end();
});

type Database = ReturnType<typeof drizzle>;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Row = Record<string, unknown>;

const inRollback = async (body: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!appDb) throw new Error("no database");
  try {
    await appDb.transaction(async (tx) => {
      await body(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

type Refusal = { code: string; constraint: string };

/** What the database refused with, or a throw when it accepted the write. */
const refusalOf = async (tx: Tx, body: (tx: Tx) => Promise<unknown>): Promise<Refusal> => {
  try {
    await tx.transaction(async (nested) => {
      await body(nested);
    });
  } catch (error) {
    const driverError = findPostgresDriverError(error);
    if (!driverError) throw error;
    return { code: driverError.code, constraint: driverError.constraint_name ?? "" };
  }
  throw new Error("expected the database to refuse this write, but it was accepted");
};

const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const NOT_NULL_VIOLATION = "23502";

const COPY_MIGRATION = resolve(process.cwd(), "drizzle/0119_cabang_group_links.sql");

const rowsOf = async (tx: Tx, query: SQL): Promise<Row[]> =>
  (await tx.execute(query)) as unknown as Row[];

const insertRow = async (tx: Tx, table: string, row: Row): Promise<Row> => {
  const columns = Object.keys(row);
  const columnList = sql.join(
    columns.map((column) => sql.identifier(column)),
    sql`, `,
  );
  const valueList = sql.join(
    columns.map((column) => sql`${row[column]}`),
    sql`, `,
  );
  const rows = await rowsOf(
    tx,
    sql`insert into ${sql.identifier(table)} (${columnList}) values (${valueList}) returning *`,
  );
  return rows[0]!;
};

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}_${seq++}`;

const plantInstitution = async (tx: Tx): Promise<string> => {
  const suffix = uniqueSuffix();
  const row = await insertRow(tx, "institutions", {
    slug: `group-links-${suffix}`,
    institution_type: "company",
    display_name: `Group Links ${suffix}`,
  });
  return String(row.id);
};

const plantHostedCompetition = async (tx: Tx): Promise<Row> => {
  const institutionId = await plantInstitution(tx);
  return insertRow(tx, "competitions", {
    institution_id: institutionId,
    slug: `hosted-${uniqueSuffix()}`,
    title: "Lomba Hosted",
    status: "draft",
  });
};

const plantCabang = (tx: Tx, competitionId: unknown, position: number, extra: Row = {}) =>
  insertRow(tx, "competition_categories", {
    competition_id: competitionId,
    position,
    title: `Cabang ${position}`,
    ...extra,
  });

const plantCabangOfNewCompetition = async (tx: Tx): Promise<unknown> => {
  const competition = await plantHostedCompetition(tx);
  const cabang = await plantCabang(tx, competition.id, 0);
  return cabang.id;
};

const linkRow = (
  categoryId: unknown,
  position: number,
  url: string | null,
  description: string | null = null,
): Row => ({ category_id: categoryId, position, url, description });

const insertLink = (
  tx: Tx,
  categoryId: unknown,
  position: number,
  url: string | null,
  description: string | null = null,
) =>
  insertRow(
    tx,
    "competition_category_group_links",
    linkRow(categoryId, position, url, description),
  );

const linksOf = (tx: Tx, categoryId: unknown): Promise<Row[]> =>
  rowsOf(
    tx,
    sql`select position, url, description from competition_category_group_links
        where category_id = ${categoryId} order by position`,
  );

const addressOfLength = (length: number): string => `https://${"a".repeat(length - 8)}`;

const copyStatement = (): string => {
  const statements = readFileSync(COPY_MIGRATION, "utf8")
    .split(/^--> statement-breakpoint$/m)
    .map((statement) => statement.trim());
  const copy = statements.find((statement) =>
    statement.includes('INSERT INTO "competition_category_group_links"'),
  );
  if (copy === undefined) throw new Error("migration 0119 holds no copy statement");
  return copy;
};

const runCopyStatement = (tx: Tx) => tx.execute(sql.raw(copyStatement()));

const deleteEveryLink = (tx: Tx) => tx.execute(sql`delete from competition_category_group_links`);

describe.skipIf(skipWithoutDatabase)("the group links of a hosted cabang", () => {
  it("keeps five links of a cabang in positions 0 to 4 and refuses a sixth position", async () => {
    await inRollback(async (tx) => {
      const categoryId = await plantCabangOfNewCompetition(tx);
      for (let position = 0; position <= 4; position += 1) {
        await insertLink(tx, categoryId, position, `https://t.me/Grup${position}`);
      }

      const sixth = await refusalOf(tx, (nested) =>
        insertLink(nested, categoryId, 5, "https://t.me/Grup5"),
      );

      expect(await linksOf(tx, categoryId)).toHaveLength(5);
      expect(sixth.code).toBe(CHECK_VIOLATION);
      expect(sixth.constraint).toBe("competition_category_group_links_position_chk");
    });
  });

  it("keeps one link per cabang and position", async () => {
    await inRollback(async (tx) => {
      const categoryId = await plantCabangOfNewCompetition(tx);
      await insertLink(tx, categoryId, 0, "https://t.me/A");

      const second = await refusalOf(tx, (nested) =>
        insertLink(nested, categoryId, 0, "https://t.me/B"),
      );

      expect(second.code).toBe(UNIQUE_VIOLATION);
      expect(second.constraint).toBe("competition_category_group_links_category_id_position_pk");
    });
  });

  it("accepts an http or https address in any letter case and refuses another scheme or no address", async () => {
    await inRollback(async (tx) => {
      const categoryId = await plantCabangOfNewCompetition(tx);
      await insertLink(tx, categoryId, 0, "Https://chat.whatsapp.com/AbC");
      await insertLink(tx, categoryId, 1, "HTTP://t.me/Grup");

      const otherScheme = await refusalOf(tx, (nested) =>
        insertLink(nested, categoryId, 2, "ftp://chat.example/g"),
      );
      const noAddress = await refusalOf(tx, (nested) => insertLink(nested, categoryId, 2, null));

      const stored = await linksOf(tx, categoryId);
      expect(stored.map((row) => row.url)).toEqual([
        "Https://chat.whatsapp.com/AbC",
        "HTTP://t.me/Grup",
      ]);
      expect(otherScheme.code).toBe(CHECK_VIOLATION);
      expect(otherScheme.constraint).toBe("competition_category_group_links_url_scheme_chk");
      expect(noAddress.code).toBe(NOT_NULL_VIOLATION);
    });
  });

  it("refuses an address over 2048 characters", async () => {
    await inRollback(async (tx) => {
      const categoryId = await plantCabangOfNewCompetition(tx);
      await insertLink(tx, categoryId, 0, addressOfLength(2048));

      const tooLong = await refusalOf(tx, (nested) =>
        insertLink(nested, categoryId, 1, addressOfLength(2049)),
      );

      expect(await linksOf(tx, categoryId)).toHaveLength(1);
      expect(tooLong.code).toBe(CHECK_VIOLATION);
      expect(tooLong.constraint).toBe("competition_category_group_links_url_length_chk");
    });
  });

  it("refuses an empty description and one over 80 characters", async () => {
    await inRollback(async (tx) => {
      const categoryId = await plantCabangOfNewCompetition(tx);
      await insertLink(tx, categoryId, 0, "https://t.me/A", "a".repeat(80));
      await insertLink(tx, categoryId, 1, "https://t.me/B", null);

      const empty = await refusalOf(tx, (nested) =>
        insertLink(nested, categoryId, 2, "https://t.me/C", ""),
      );
      const tooLong = await refusalOf(tx, (nested) =>
        insertLink(nested, categoryId, 2, "https://t.me/C", "a".repeat(81)),
      );

      expect(await linksOf(tx, categoryId)).toHaveLength(2);
      expect(empty.code).toBe(CHECK_VIOLATION);
      expect(empty.constraint).toBe("competition_category_group_links_description_length_chk");
      expect(tooLong.code).toBe(CHECK_VIOLATION);
      expect(tooLong.constraint).toBe("competition_category_group_links_description_length_chk");
    });
  });

  it("removes the links of a deleted cabang", async () => {
    await inRollback(async (tx) => {
      const categoryId = await plantCabangOfNewCompetition(tx);
      await insertLink(tx, categoryId, 0, "https://t.me/A");
      await insertLink(tx, categoryId, 1, "https://t.me/B");

      await tx.execute(sql`delete from competition_categories where id = ${categoryId}`);

      expect(await linksOf(tx, categoryId)).toHaveLength(0);
    });
  });

  it("the copy of migration 0119 moves each group link into position 0 unchanged", async () => {
    await inRollback(async (tx) => {
      const competition = await plantHostedCompetition(tx);
      const cabangA = await plantCabang(tx, competition.id, 0, {
        group_link: "Https://chat.whatsapp.com/SalinUji",
      });
      const cabangB = await plantCabang(tx, competition.id, 1, { group_link: null });
      await deleteEveryLink(tx);

      await runCopyStatement(tx);

      expect(await linksOf(tx, cabangA.id)).toEqual([
        { position: 0, url: "Https://chat.whatsapp.com/SalinUji", description: null },
      ]);
      expect(await linksOf(tx, cabangB.id)).toEqual([]);
      const counts = await rowsOf(
        tx,
        sql`select
              (select count(*)::int from competition_category_group_links) as links,
              (select count(*)::int from competition_categories where group_link is not null) as old_links,
              (select count(*)::int
                 from competition_categories c
                 left join competition_category_group_links l
                   on l.category_id = c.id and l.position = 0
                where c.group_link is distinct from l.url) as differing`,
      );
      expect(counts[0]!.links).toBe(counts[0]!.old_links);
      expect(counts[0]!.differing).toBe(0);
    });
  });

  it("the copy of migration 0119 fails on a group link the new table refuses", async () => {
    await inRollback(async (tx) => {
      const competition = await plantHostedCompetition(tx);
      await plantCabang(tx, competition.id, 0, { group_link: "ftp://chat.example/g" });
      await deleteEveryLink(tx);

      const refused = await refusalOf(tx, (nested) => runCopyStatement(nested));

      expect(refused.code).toBe(CHECK_VIOLATION);
      expect(refused.constraint).toBe("competition_category_group_links_url_scheme_chk");
    });
  });
});
