// @vitest-environment node
//
// The Instagram worker's columns, tables and account, against a real Postgres. Each case runs inside
// a transaction that is always rolled back, and a refusal runs in a nested transaction so the outer
// one stays usable for the next statement. The database is the guard here, so the writes are direct
// and no service builds them.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { SQL, TransactionRollbackError, sql } from "drizzle-orm";
import postgres from "postgres";
import {
  findPostgresDriverError,
  type PostgresDriverError,
} from "@/server/db/postgres-driver-error";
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

type Refusal = { code: string; constraint: string; message: string };

/** What the database refused with, or a throw when it accepted the write. */
const refusalOf = async (tx: Tx, body: (tx: Tx) => Promise<unknown>): Promise<Refusal> => {
  try {
    await tx.transaction(async (nested) => {
      await body(nested);
    });
  } catch (error) {
    const driverError = findPostgresDriverError(error);
    if (!driverError) throw error;
    const { message } = driverError as PostgresDriverError & { message?: string };
    return {
      code: driverError.code,
      constraint: driverError.constraint_name ?? "",
      message: message ?? "",
    };
  }
  throw new Error("expected the database to refuse this write, but it was accepted");
};

const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const NOT_NULL_VIOLATION = "23502";
const FOREIGN_KEY_VIOLATION = "23503";
const ENUM_VALUE_REFUSAL = "22P02";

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
    slug: `instagram-worker-schema-${suffix}`,
    institution_type: "company",
    display_name: `Instagram Worker Schema ${suffix}`,
  });
  return String(row.id);
};

const hostedCompetition = (institutionId: string, extra: Row = {}): Row => ({
  institution_id: institutionId,
  slug: `hosted-${uniqueSuffix()}`,
  title: "Lomba Hosted",
  status: "draft",
  ...extra,
});

const draftRepost = (institutionId: string, extra: Row = {}): Row => ({
  institution_id: institutionId,
  slug: `repost-${uniqueSuffix()}`,
  title: "Lomba Repost",
  status: "draft",
  channel: "staff_repost",
  ...extra,
});

const WORKER = "8d3f6a2e-5b1c-4e7a-9f20-6c4b1a7e9d35";
const WORKER_COLUMNS = [
  "repost_origin",
  "possible_duplicate_of_id",
  "worker_review_notes",
  "organizer_instagram_handle",
];
const SEEN_POST_OUTCOMES = [
  "in_progress",
  "draft_created",
  "borderline_draft",
  "no_image_draft",
  "duplicate",
  "no_title",
  "closed",
  "school_only",
  "carousel",
  "video",
  "reading_failed",
];
const RUN_OUTCOMES = [
  "running",
  "completed",
  "failed",
  "token_refused",
  "key_refused",
  "config_missing",
];

const readWorkerAccountStatement = (): string => {
  const migration = readFileSync(
    resolve(process.cwd(), "drizzle/0121_instagram_repost_worker.sql"),
    "utf8",
  );
  const statements = migration.split("--> statement-breakpoint");
  const holdingTheAccount = statements.filter((statement) =>
    statement.includes("pembaca_instagram"),
  );
  expect(holdingTheAccount).toHaveLength(1);
  return holdingTheAccount[0]!;
};

const countRowsOfUser = async (tx: Tx, table: string, userId: string): Promise<number> => {
  const rows = await rowsOf(
    tx,
    sql`select count(*)::int as n from ${sql.identifier(table)} where user_id = ${userId}`,
  );
  return Number(rows[0]!.n);
};

const readUserRows = (tx: Tx, userId: string): Promise<Row[]> =>
  rowsOf(tx, sql`select * from users where id = ${userId}`);

describe.skipIf(skipWithoutDatabase)("instagram worker schema", () => {
  it("a hosted competition and a staff draft start with every worker column empty", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);

      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const draft = await insertRow(tx, "competitions", draftRepost(institutionId));

      for (const column of WORKER_COLUMNS) {
        expect(hosted[column], `hosted ${column}`).toBeNull();
        expect(draft[column], `draft ${column}`).toBeNull();
      }
    });
  });

  it("a staff draft keeps every worker column", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const draftA = await insertRow(tx, "competitions", draftRepost(institutionId));

      const draftB = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, {
          repost_origin: "instagram_worker",
          possible_duplicate_of_id: draftA.id,
          worker_review_notes: '[{"field":"registrationEndAt","reason":"Perlu dicek"}]',
          organizer_instagram_handle: "olimnas.id",
        }),
      );

      expect(draftB.repost_origin).toBe("instagram_worker");
      expect(draftB.possible_duplicate_of_id).toBe(draftA.id);
      expect(draftB.worker_review_notes).toEqual([
        { field: "registrationEndAt", reason: "Perlu dicek" },
      ]);
      expect(draftB.organizer_instagram_handle).toBe("olimnas.id");
    });
  });

  it("a hosted competition refuses each worker column, on insert and on update", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const draftA = await insertRow(tx, "competitions", draftRepost(institutionId));
      const workerValues: Row = {
        repost_origin: "instagram_worker",
        possible_duplicate_of_id: draftA.id,
        worker_review_notes: "[]",
        organizer_instagram_handle: "olimnas.id",
      };

      for (const column of WORKER_COLUMNS) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(
            nested,
            "competitions",
            hostedCompetition(institutionId, { [column]: workerValues[column] }),
          ),
        );
        expect(refusal.code, column).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, column).toBe("competitions_hosted_no_repost_columns_chk");
      }

      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const updateRefusal = await refusalOf(tx, (nested) =>
        nested.execute(
          sql`update competitions set repost_origin = 'instagram_worker' where id = ${hosted.id}`,
        ),
      );
      const afterRefusal = await rowsOf(
        tx,
        sql`select repost_origin from competitions where id = ${hosted.id}`,
      );

      expect(updateRefusal.code).toBe(CHECK_VIOLATION);
      expect(updateRefusal.constraint).toBe("competitions_hosted_no_repost_columns_chk");
      expect(afterRefusal[0]!.repost_origin).toBeNull();
    });
  });

  it("a repost origin outside its one value is refused", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);

      const refusal = await refusalOf(tx, (nested) =>
        insertRow(nested, "competitions", draftRepost(institutionId, { repost_origin: "manual" })),
      );

      expect(refusal.code).toBe(ENUM_VALUE_REFUSAL);
    });
  });

  it("removing the listing a draft may repeat keeps the draft and clears the link", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const draftA = await insertRow(tx, "competitions", draftRepost(institutionId));
      const draftB = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, { possible_duplicate_of_id: draftA.id }),
      );

      await tx.execute(sql`delete from competitions where id = ${draftA.id}`);
      const kept = await rowsOf(
        tx,
        sql`select id, possible_duplicate_of_id from competitions where id = ${draftB.id}`,
      );
      const dangling = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          draftRepost(institutionId, { possible_duplicate_of_id: "no-such-listing" }),
        ),
      );

      expect(kept).toHaveLength(1);
      expect(kept[0]!.possible_duplicate_of_id).toBeNull();
      expect(dangling.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(dangling.constraint).toBe("competitions_possible_duplicate_of_id_fk");
    });
  });

  it("a seen post is one row per post id with its defaults", async () => {
    await inRollback(async (tx) => {
      const row = await insertRow(tx, "instagram_seen_posts", {
        post_id: "17900000000000001",
        account: "infolomba",
        outcome: "in_progress",
      });
      const second = await refusalOf(tx, (nested) =>
        insertRow(nested, "instagram_seen_posts", {
          post_id: "17900000000000001",
          account: "lomba_mahasiswa",
          outcome: "duplicate",
        }),
      );

      expect(row.attempts).toBe(0);
      expect(row.model_calls).toBe(0);
      expect(row.claimed_at).not.toBeNull();
      expect(row.seen_at).not.toBeNull();
      expect(row.draft_id).toBeNull();
      expect(row.duplicate_of_id).toBeNull();
      expect(row.judul_key).toBeNull();
      expect(row.organizer_key).toBeNull();
      expect(row.latest_close_at).toBeNull();
      expect(second.code).toBe(UNIQUE_VIOLATION);
      expect(second.constraint).toBe("instagram_seen_posts_pkey");
    });
  });

  it("a seen post takes each of its eleven outcomes and refuses any other", async () => {
    await inRollback(async (tx) => {
      for (const [index, outcome] of SEEN_POST_OUTCOMES.entries()) {
        const row = await insertRow(tx, "instagram_seen_posts", {
          post_id: `1790000000000010${index}`,
          account: "infolomba",
          outcome,
        });
        expect(row.outcome).toBe(outcome);
      }

      const unknownOutcome = await refusalOf(tx, (nested) =>
        insertRow(nested, "instagram_seen_posts", {
          post_id: "17900000000000200",
          account: "infolomba",
          outcome: "skipped",
        }),
      );
      const noOutcome = await refusalOf(tx, (nested) =>
        insertRow(nested, "instagram_seen_posts", {
          post_id: "17900000000000201",
          account: "infolomba",
        }),
      );

      expect(SEEN_POST_OUTCOMES).toHaveLength(11);
      expect(unknownOutcome.code).toBe(ENUM_VALUE_REFUSAL);
      expect(noOutcome.code).toBe(NOT_NULL_VIOLATION);
    });
  });

  it("takes the two new seen-post outcomes", async () => {
    await inRollback(async (tx) => {
      const watermark = await insertRow(tx, "instagram_seen_posts", {
        post_id: "17900000000000300",
        account: "infolomba",
        outcome: "watermark",
      });
      const belowBar = await insertRow(tx, "instagram_seen_posts", {
        post_id: "17900000000000301",
        account: "infolomba",
        outcome: "below_bar_draft",
      });

      expect(watermark.outcome).toBe("watermark");
      expect(belowBar.outcome).toBe("below_bar_draft");
    });
  });

  it("refuses missing fields on a listing the worker did not make", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);

      const refusal = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          draftRepost(institutionId, { worker_missing_fields: '["images"]' }),
        ),
      );
      const accepted = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, {
          repost_origin: "instagram_worker",
          worker_missing_fields: '["images"]',
        }),
      );

      expect(refusal.code).toBe(CHECK_VIOLATION);
      expect(refusal.constraint).toBe("competitions_worker_missing_fields_worker_only_chk");
      expect(accepted.worker_missing_fields).toEqual(["images"]);
    });
  });

  it("a seen post has no column for the caption", async () => {
    await inRollback(async (tx) => {
      const rows = await rowsOf(
        tx,
        sql`select column_name from information_schema.columns
          where table_schema = 'public' and table_name = 'instagram_seen_posts'`,
      );

      const columnNames = rows.map((row) => String(row.column_name)).sort();

      expect(columnNames).toEqual([
        "account",
        "attempts",
        "claimed_at",
        "draft_id",
        "duplicate_of_id",
        "judul_key",
        "latest_close_at",
        "model_calls",
        "organizer_key",
        "outcome",
        "permalink",
        "post_id",
        "seen_at",
      ]);
    });
  });

  it("removing a worker draft keeps its seen row and clears the draft id", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const draftA = await insertRow(tx, "competitions", draftRepost(institutionId));
      await insertRow(tx, "instagram_seen_posts", {
        post_id: "17900000000000301",
        account: "infolomba",
        outcome: "draft_created",
        draft_id: draftA.id,
      });

      await tx.execute(sql`delete from competitions where id = ${draftA.id}`);
      const kept = await rowsOf(
        tx,
        sql`select post_id, draft_id from instagram_seen_posts where post_id = '17900000000000301'`,
      );
      const dangling = await refusalOf(tx, (nested) =>
        insertRow(nested, "instagram_seen_posts", {
          post_id: "17900000000000302",
          account: "infolomba",
          outcome: "draft_created",
          draft_id: "no-such-listing",
        }),
      );

      expect(kept).toHaveLength(1);
      expect(kept[0]!.draft_id).toBeNull();
      expect(dangling.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(dangling.constraint).toBe("instagram_seen_posts_draft_id_competitions_id_fk");
    });
  });

  it("removing the listing a post repeats keeps the seen row and clears duplicate_of_id", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const draftA = await insertRow(tx, "competitions", draftRepost(institutionId));
      await insertRow(tx, "instagram_seen_posts", {
        post_id: "17900000000000401",
        account: "infolomba",
        outcome: "duplicate",
        duplicate_of_id: draftA.id,
      });

      await tx.execute(sql`delete from competitions where id = ${draftA.id}`);
      const kept = await rowsOf(
        tx,
        sql`select post_id, duplicate_of_id from instagram_seen_posts where post_id = '17900000000000401'`,
      );
      const dangling = await refusalOf(tx, (nested) =>
        insertRow(nested, "instagram_seen_posts", {
          post_id: "17900000000000402",
          account: "infolomba",
          outcome: "duplicate",
          duplicate_of_id: "no-such-listing",
        }),
      );

      expect(kept).toHaveLength(1);
      expect(kept[0]!.duplicate_of_id).toBeNull();
      expect(dangling.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(dangling.constraint).toBe("instagram_seen_posts_duplicate_of_id_competitions_id_fk");
    });
  });

  it("a worker run starts running with zero counts and takes only its six outcomes", async () => {
    await inRollback(async (tx) => {
      const rows = await rowsOf(
        tx,
        sql`insert into instagram_worker_runs default values returning *`,
      );
      const run = rows[0]!;

      for (const outcome of RUN_OUTCOMES) {
        const row = await insertRow(tx, "instagram_worker_runs", { outcome });
        expect(row.outcome).toBe(outcome);
      }
      const unknownOutcome = await refusalOf(tx, (nested) =>
        insertRow(nested, "instagram_worker_runs", { outcome: "paused" }),
      );

      expect(run.outcome).toBe("running");
      expect(run.new_posts).toBe(0);
      expect(run.drafts).toBe(0);
      expect(run.started_at).not.toBeNull();
      expect(run.finished_at).toBeNull();
      expect(String(run.id).length).toBeGreaterThan(0);
      expect(RUN_OUTCOMES).toHaveLength(6);
      expect(unknownOutcome.code).toBe(ENUM_VALUE_REFUSAL);
    });
  });

  it("a call day holds 0 to 100 calls", async () => {
    await inRollback(async (tx) => {
      const first = await insertRow(tx, "instagram_worker_call_days", { wib_date: "1999-12-31" });
      await tx.execute(
        sql`update instagram_worker_call_days set calls = 100 where wib_date = '1999-12-31'`,
      );
      const atCeiling = await rowsOf(
        tx,
        sql`select calls from instagram_worker_call_days where wib_date = '1999-12-31'`,
      );
      const overCeiling = await refusalOf(tx, (nested) =>
        nested.execute(
          sql`update instagram_worker_call_days set calls = 101 where wib_date = '1999-12-31'`,
        ),
      );
      const afterRefusal = await rowsOf(
        tx,
        sql`select calls from instagram_worker_call_days where wib_date = '1999-12-31'`,
      );
      const negative = await refusalOf(tx, (nested) =>
        insertRow(nested, "instagram_worker_call_days", { wib_date: "2000-01-01", calls: -1 }),
      );
      const secondForTheDay = await refusalOf(tx, (nested) =>
        insertRow(nested, "instagram_worker_call_days", { wib_date: "1999-12-31" }),
      );

      expect(first.calls).toBe(0);
      expect(atCeiling[0]!.calls).toBe(100);
      expect(overCeiling.code).toBe(CHECK_VIOLATION);
      expect(overCeiling.constraint).toBe("instagram_worker_call_days_calls_chk");
      expect(afterRefusal[0]!.calls).toBe(100);
      expect(negative.code).toBe(CHECK_VIOLATION);
      expect(negative.constraint).toBe("instagram_worker_call_days_calls_chk");
      expect(secondForTheDay.code).toBe(UNIQUE_VIOLATION);
      expect(secondForTheDay.constraint).toBe("instagram_worker_call_days_pkey");
    });
  });

  it("the alert table holds one row", async () => {
    await inRollback(async (tx) => {
      await tx.execute(sql`delete from instagram_worker_alert`);

      const only = await insertRow(tx, "instagram_worker_alert", {
        id: 1,
        cause: "token_refused",
      });
      const otherId = await refusalOf(tx, (nested) =>
        insertRow(nested, "instagram_worker_alert", { id: 2 }),
      );
      const secondOne = await refusalOf(tx, (nested) =>
        insertRow(nested, "instagram_worker_alert", { id: 1 }),
      );

      expect(only.cause).toBe("token_refused");
      expect(otherId.code).toBe(CHECK_VIOLATION);
      expect(otherId.constraint).toBe("instagram_worker_alert_one_row_chk");
      expect(secondOne.code).toBe(UNIQUE_VIOLATION);
      expect(secondOne.constraint).toBe("instagram_worker_alert_pkey");
    });
  });

  it("the worker account is one platform_ops row that no sign-in path reaches", async () => {
    await inRollback(async (tx) => {
      const rows = await readUserRows(tx, WORKER);

      expect(rows).toHaveLength(1);
      const account = rows[0]!;
      expect(account.name).toBe("Pembaca Instagram");
      expect(account.email).toBe("pembaca-instagram@lombakita.invalid");
      expect(account.username).toBe("pembaca_instagram");
      expect(account.role).toBe("platform_ops");
      expect(account.status).toBe("active");
      expect(account.email_verified).toBeNull();
      expect(account.recruiter_verified_at).toBeNull();
      expect(account.suspended_at).toBeNull();
      expect(account.candidate_verified_at).not.toBeNull();
      expect(await countRowsOfUser(tx, "user_password_credentials", WORKER)).toBe(0);
      expect(await countRowsOfUser(tx, "accounts", WORKER)).toBe(0);
      expect(await countRowsOfUser(tx, "mfa_factors", WORKER)).toBe(0);
    });
  });

  it("the worker account migration writes nothing on a rerun", async () => {
    await inRollback(async (tx) => {
      const statement = readWorkerAccountStatement();
      const before = (await readUserRows(tx, WORKER))[0]!;

      await tx.execute(sql.raw(statement));
      const afterRows = await readUserRows(tx, WORKER);

      expect(afterRows).toHaveLength(1);
      const after = afterRows[0]!;
      expect(after.name).toEqual(before.name);
      expect(after.email).toEqual(before.email);
      expect(after.username).toEqual(before.username);
      expect(after.role).toEqual(before.role);
      expect(after.candidate_verified_at).toEqual(before.candidate_verified_at);
    });
  });

  it("the worker account migration refuses a held slug or a held address and writes nothing", async () => {
    await inRollback(async (tx) => {
      const fresh = randomUUID();
      const statementForFreshId = readWorkerAccountStatement().replaceAll(WORKER, fresh);

      const addressHeld = await refusalOf(tx, (nested) =>
        nested.execute(sql.raw(statementForFreshId)),
      );
      expect(addressHeld.code).toBe(UNIQUE_VIOLATION);
      expect(await readUserRows(tx, fresh)).toHaveLength(0);

      await tx.execute(
        sql`update users set username = 'pembaca_instagram_lama',
          email = 'pembaca-instagram-lama@lombakita.invalid' where id = ${WORKER}`,
      );
      await insertRow(tx, "institutions", {
        slug: "pembaca-instagram",
        institution_type: "company",
        display_name: "Held Elsewhere",
      });
      const slugHeld = await refusalOf(tx, (nested) =>
        nested.execute(sql.raw(statementForFreshId)),
      );
      expect(slugHeld.message).toContain("institution slug pembaca-instagram is already held");
      expect(await readUserRows(tx, fresh)).toHaveLength(0);

      await tx.execute(sql`delete from institutions where slug = 'pembaca-instagram'`);
      await tx.execute(sql.raw(statementForFreshId));
      const created = await readUserRows(tx, fresh);

      expect(created).toHaveLength(1);
      const account = created[0]!;
      expect(account.name).toBe("Pembaca Instagram");
      expect(account.email).toBe("pembaca-instagram@lombakita.invalid");
      expect(account.username).toBe("pembaca_instagram");
      expect(account.role).toBe("platform_ops");
      expect(account.status).toBe("active");
      expect(account.email_verified).toBeNull();
      expect(account.candidate_verified_at).not.toBeNull();
    });
  });
});
