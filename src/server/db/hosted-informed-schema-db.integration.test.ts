// @vitest-environment node
//
// What the hosted-informed migration adds, against a real Postgres: the cabang group link, the
// LEGAL_DOCUMENT version columns on registrations and memberships, the winner flag and first
// published time on results, the three reminder and notice tables, and the first published backfill.
// Each case runs inside a transaction that is always rolled back, and a refusal runs in a nested
// transaction so the outer one stays usable for the next statement. The database is the guard here,
// so the writes are direct and no service builds them.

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
    const { code, constraint_name } = driverError as PostgresDriverError;
    return { code, constraint: constraint_name ?? "" };
  }
  throw new Error("expected the database to refuse this write, but it was accepted");
};

const FOREIGN_KEY_VIOLATION = "23503";
const UNIQUE_VIOLATION = "23505";
const INVALID_ENUM_TEXT = "22P02";

const FIRST_PUBLISHED_BACKFILL_MIGRATION = resolve(
  process.cwd(),
  "drizzle/0111_hosted_informed_schema.sql",
);

const DAY_MS = 24 * 60 * 60 * 1000;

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

const isoAfter = (base: string, offsetMs: number): string =>
  new Date(new Date(base).getTime() + offsetMs).toISOString();

const countRowsWhere = async (
  tx: Tx,
  table: string,
  column: string,
  value: unknown,
): Promise<number> => {
  const rows = await rowsOf(
    tx,
    sql`select count(*)::int as total from ${sql.identifier(table)}
      where ${sql.identifier(column)} = ${value}`,
  );
  return Number(rows[0]!.total);
};

const plantInstitution = async (tx: Tx): Promise<string> => {
  const row = await insertRow(tx, "institutions", {
    slug: `informed-${uniqueSuffix()}`,
    institution_type: "company",
    display_name: `Informed ${uniqueSuffix()}`,
  });
  return String(row.id);
};

const plantUser = async (tx: Tx): Promise<string> => {
  const id = randomUUID();
  await insertRow(tx, "users", {
    id,
    email: `informed-${id}@example.test`,
    username: `informed_${id.slice(0, 8)}`,
    candidate_verified_at: new Date().toISOString(),
  });
  return id;
};

const plantCompetition = async (tx: Tx, institutionId: string): Promise<string> => {
  const row = await insertRow(tx, "competitions", {
    institution_id: institutionId,
    slug: `informed-${uniqueSuffix()}`,
    title: "Lomba Informed",
    status: "draft",
  });
  return String(row.id);
};

const plantCabang = async (tx: Tx, competitionId: string, extra: Row = {}): Promise<Row> =>
  insertRow(tx, "competition_categories", {
    competition_id: competitionId,
    position: 0,
    title: "Cabang Informed",
    ...extra,
  });

type PlantedCabang = { institutionId: string; competitionId: string; categoryId: string };

const plantCompetitionWithCabang = async (tx: Tx): Promise<PlantedCabang> => {
  const institutionId = await plantInstitution(tx);
  const competitionId = await plantCompetition(tx, institutionId);
  const cabang = await plantCabang(tx, competitionId);
  return { institutionId, competitionId, categoryId: String(cabang.id) };
};

const plantRegistration = async (
  tx: Tx,
  cabang: PlantedCabang,
  userId: string,
  extra: Row = {},
): Promise<Row> =>
  insertRow(tx, "competition_registrations", {
    competition_id: cabang.competitionId,
    category_id: cabang.categoryId,
    student_id: userId,
    ...extra,
  });

const plantResult = async (
  tx: Tx,
  cabang: PlantedCabang,
  registrationId: unknown,
  extra: Row = {},
): Promise<Row> =>
  insertRow(tx, "competition_results", {
    registration_id: registrationId,
    competition_id: cabang.competitionId,
    ...extra,
  });

const plantTeamMembership = async (tx: Tx, cabang: PlantedCabang, userId: string): Promise<Row> => {
  const team = await insertRow(tx, "teams", {
    competition_id: cabang.competitionId,
    category_id: cabang.categoryId,
    name: `Tim Informed ${uniqueSuffix()}`,
    captain_id: userId,
  });
  return insertRow(tx, "team_memberships", { team_id: team.id, user_id: userId, role: "captain" });
};

const plantPublishAudit = async (
  tx: Tx,
  institutionId: string,
  metadata: Row,
  createdAt: string,
): Promise<void> => {
  await tx.execute(
    sql`insert into institution_audit_logs (institution_id, action, metadata, created_at)
      values (${institutionId}, 'result_published', ${JSON.stringify(metadata)}::text::jsonb,
        ${createdAt}::timestamptz)`,
  );
};

const auditMetadata = (competitionId: string, registrationId: unknown): Row => ({
  competitionId,
  registrationId,
  registrationType: "individual",
});

const firstPublishedAtOf = async (tx: Tx, resultId: unknown): Promise<string | null> => {
  const rows = await rowsOf(
    tx,
    sql`select to_char(first_published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as value
      from competition_results where id = ${resultId}`,
  );
  return rows[0]!.value as string | null;
};

const firstPublishedBackfillStatements = (): string[] =>
  readFileSync(FIRST_PUBLISHED_BACKFILL_MIGRATION, "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement.includes('UPDATE "competition_results"'));

const runFirstPublishedBackfill = async (tx: Tx): Promise<void> => {
  for (const statement of firstPublishedBackfillStatements()) {
    await tx.execute(sql.raw(statement));
  }
};

const DUE_FOR = "2027-03-01T03:00:00.000Z";
const SENT_AT = "2027-02-28T03:00:00.000Z";

const reminderRow = (categoryId: unknown, userId: unknown, extra: Row = {}): Row => ({
  category_id: categoryId,
  user_id: userId,
  reminder_kind: "submission_three_days",
  due_for: DUE_FOR,
  sent_at: SENT_AT,
  ...extra,
});

const noticeRow = (competitionId: unknown, categoryId: unknown, extra: Row = {}): Row => ({
  category_id: categoryId,
  competition_id: competitionId,
  changed_fields: "{title,description}",
  first_at: SENT_AT,
  last_edit_at: SENT_AT,
  ...extra,
});

const activityRow = (categoryId: unknown, kind: string, extra: Row = {}): Row => ({
  category_id: categoryId,
  activity_kind: kind,
  count: 3,
  first_at: SENT_AT,
  last_at: SENT_AT,
  ...extra,
});

const columnFactsOf = async (tx: Tx, table: string, column: string): Promise<Row> => {
  const rows = await rowsOf(
    tx,
    sql`select data_type, is_nullable, column_default from information_schema.columns
      where table_schema = 'public' and table_name = ${table} and column_name = ${column}`,
  );
  return rows[0]!;
};

describe.skipIf(skipWithoutDatabase)("hosted informed schema", () => {
  it("the new columns start empty or false", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const userId = await plantUser(tx);
      const registration = await plantRegistration(tx, cabang, userId);
      const membership = await plantTeamMembership(tx, cabang, userId);
      const result = await plantResult(tx, cabang, registration.id);
      const [storedLinks] = await rowsOf(
        tx,
        sql`select count(*)::int as count from competition_category_group_links where category_id = ${cabang.categoryId}`,
      );

      expect(storedLinks!.count).toBe(0);
      expect(registration.legal_version).toBeNull();
      expect(membership.legal_version).toBeNull();
      expect(result.is_winner).toBe(false);
      expect(result.first_published_at).toBeNull();
    });
  });

  it("the legal_version columns are text, nullable and have no default", async () => {
    await inRollback(async (tx) => {
      const registrationVersion = await columnFactsOf(
        tx,
        "competition_registrations",
        "legal_version",
      );
      const membershipVersion = await columnFactsOf(tx, "team_memberships", "legal_version");
      const winnerFlag = await columnFactsOf(tx, "competition_results", "is_winner");

      expect(registrationVersion).toEqual({
        data_type: "text",
        is_nullable: "YES",
        column_default: null,
      });
      expect(membershipVersion).toEqual({
        data_type: "text",
        is_nullable: "YES",
        column_default: null,
      });
      expect(winnerFlag).toEqual({
        data_type: "boolean",
        is_nullable: "NO",
        column_default: "false",
      });
    });
  });

  it("registrant_reminders holds one row per cabang, user, kind and due time", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const userId = await plantUser(tx);
      await insertRow(tx, "registrant_reminders", reminderRow(cabang.categoryId, userId));

      const sameRowAgain = await refusalOf(tx, (nested) =>
        insertRow(nested, "registrant_reminders", reminderRow(cabang.categoryId, userId)),
      );
      await insertRow(
        tx,
        "registrant_reminders",
        reminderRow(cabang.categoryId, userId, { due_for: isoAfter(DUE_FOR, DAY_MS) }),
      );
      await insertRow(
        tx,
        "registrant_reminders",
        reminderRow(cabang.categoryId, userId, { reminder_kind: "event_start_one_day" }),
      );
      const unknownKind = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "registrant_reminders",
          reminderRow(cabang.categoryId, userId, { reminder_kind: "weekly" }),
        ),
      );
      const unknownCabang = await refusalOf(tx, (nested) =>
        insertRow(nested, "registrant_reminders", reminderRow(randomUUID(), userId)),
      );
      const unknownUser = await refusalOf(tx, (nested) =>
        insertRow(nested, "registrant_reminders", reminderRow(cabang.categoryId, randomUUID())),
      );

      expect(sameRowAgain).toEqual({
        code: UNIQUE_VIOLATION,
        constraint: "registrant_reminders_pk",
      });
      expect(unknownKind.code).toBe(INVALID_ENUM_TEXT);
      expect(unknownCabang).toEqual({
        code: FOREIGN_KEY_VIOLATION,
        constraint: "registrant_reminders_category_id_fk",
      });
      expect(unknownUser).toEqual({
        code: FOREIGN_KEY_VIOLATION,
        constraint: "registrant_reminders_user_id_fk",
      });
      expect(
        await countRowsWhere(tx, "registrant_reminders", "category_id", cabang.categoryId),
      ).toBe(3);
    });
  });

  it("pending_cabang_edit_notices holds one row per cabang of its own competition", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const otherCompetitionId = await plantCompetition(tx, cabang.institutionId);
      // Tried while the cabang has no row yet: a stored row would answer with its primary key first.
      const otherCompetitionRow = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "pending_cabang_edit_notices",
          noticeRow(otherCompetitionId, cabang.categoryId),
        ),
      );
      const stored = await insertRow(
        tx,
        "pending_cabang_edit_notices",
        noticeRow(cabang.competitionId, cabang.categoryId),
      );

      const secondRowForCabang = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "pending_cabang_edit_notices",
          noticeRow(cabang.competitionId, cabang.categoryId),
        ),
      );

      expect(stored.changed_fields).toEqual(["title", "description"]);
      expect(secondRowForCabang).toEqual({
        code: UNIQUE_VIOLATION,
        constraint: "pending_cabang_edit_notices_pk",
      });
      expect(otherCompetitionRow).toEqual({
        code: FOREIGN_KEY_VIOLATION,
        constraint: "pending_cabang_edit_notices_cabang_fk",
      });
    });
  });

  it("pending_organizer_activity holds one row per cabang and kind", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      await insertRow(
        tx,
        "pending_organizer_activity",
        activityRow(cabang.categoryId, "registration"),
      );

      const sameKindAgain = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "pending_organizer_activity",
          activityRow(cabang.categoryId, "registration"),
        ),
      );
      await insertRow(tx, "pending_organizer_activity", activityRow(cabang.categoryId, "document"));
      const unknownKind = await refusalOf(tx, (nested) =>
        insertRow(nested, "pending_organizer_activity", activityRow(cabang.categoryId, "upload")),
      );

      expect(sameKindAgain).toEqual({
        code: UNIQUE_VIOLATION,
        constraint: "pending_organizer_activity_pk",
      });
      expect(unknownKind.code).toBe(INVALID_ENUM_TEXT);
      expect(
        await countRowsWhere(tx, "pending_organizer_activity", "category_id", cabang.categoryId),
      ).toBe(2);
    });
  });

  it("deleting a cabang deletes its rows in the three new tables", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const userId = await plantUser(tx);
      await insertRow(tx, "registrant_reminders", reminderRow(cabang.categoryId, userId));
      await insertRow(
        tx,
        "pending_cabang_edit_notices",
        noticeRow(cabang.competitionId, cabang.categoryId),
      );
      await insertRow(
        tx,
        "pending_organizer_activity",
        activityRow(cabang.categoryId, "submission"),
      );

      const before = {
        reminders: await countRowsWhere(
          tx,
          "registrant_reminders",
          "category_id",
          cabang.categoryId,
        ),
        notices: await countRowsWhere(
          tx,
          "pending_cabang_edit_notices",
          "category_id",
          cabang.categoryId,
        ),
        activity: await countRowsWhere(
          tx,
          "pending_organizer_activity",
          "category_id",
          cabang.categoryId,
        ),
      };
      await tx.execute(sql`delete from competition_categories where id = ${cabang.categoryId}`);
      const after = {
        reminders: await countRowsWhere(
          tx,
          "registrant_reminders",
          "category_id",
          cabang.categoryId,
        ),
        notices: await countRowsWhere(
          tx,
          "pending_cabang_edit_notices",
          "category_id",
          cabang.categoryId,
        ),
        activity: await countRowsWhere(
          tx,
          "pending_organizer_activity",
          "category_id",
          cabang.categoryId,
        ),
      };

      expect(before).toEqual({ reminders: 1, notices: 1, activity: 1 });
      expect(after).toEqual({ reminders: 0, notices: 0, activity: 0 });
      expect(await countRowsWhere(tx, "competitions", "id", cabang.competitionId)).toBe(1);
    });
  });

  it("deleting a user deletes its registrant reminders and nothing else", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const userId = await plantUser(tx);
      await insertRow(tx, "registrant_reminders", reminderRow(cabang.categoryId, userId));
      await insertRow(
        tx,
        "pending_cabang_edit_notices",
        noticeRow(cabang.competitionId, cabang.categoryId),
      );
      await insertRow(
        tx,
        "pending_organizer_activity",
        activityRow(cabang.categoryId, "submission"),
      );

      await tx.execute(sql`delete from users where id = ${userId}`);

      expect(await countRowsWhere(tx, "registrant_reminders", "user_id", userId)).toBe(0);
      expect(
        await countRowsWhere(tx, "pending_cabang_edit_notices", "category_id", cabang.categoryId),
      ).toBe(1);
      expect(
        await countRowsWhere(tx, "pending_organizer_activity", "category_id", cabang.categoryId),
      ).toBe(1);
      expect(await countRowsWhere(tx, "competition_categories", "id", cabang.categoryId)).toBe(1);
    });
  });

  it("the first published backfill writes the right rows and no others", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const registrations: Row[] = [];
      for (let index = 0; index < 5; index++) {
        registrations.push(await plantRegistration(tx, cabang, await plantUser(tx)));
      }
      const [publishedReg, twiceAuditedReg, unauditedReg, otherCompetitionReg, alreadySetReg] =
        registrations;

      const published = await plantResult(tx, cabang, publishedReg!.id, {
        result_status: "published",
        result_label: "Juara 1",
        published_at: "2026-11-05T03:00:00.000Z",
      });
      await plantPublishAudit(
        tx,
        cabang.institutionId,
        auditMetadata(cabang.competitionId, publishedReg!.id),
        "2026-11-01T03:00:00.000Z",
      );

      const twiceAudited = await plantResult(tx, cabang, twiceAuditedReg!.id);
      for (const createdAt of ["2026-11-03T03:00:00.000Z", "2026-11-02T03:00:00.000Z"]) {
        await plantPublishAudit(
          tx,
          cabang.institutionId,
          auditMetadata(cabang.competitionId, twiceAuditedReg!.id),
          createdAt,
        );
      }

      const unaudited = await plantResult(tx, cabang, unauditedReg!.id);

      const otherCompetition = await plantResult(tx, cabang, otherCompetitionReg!.id);
      await plantPublishAudit(
        tx,
        cabang.institutionId,
        auditMetadata(randomUUID(), otherCompetitionReg!.id),
        "2026-11-04T03:00:00.000Z",
      );

      const alreadySet = await plantResult(tx, cabang, alreadySetReg!.id, {
        first_published_at: "2026-10-01T03:00:00.000Z",
      });
      await plantPublishAudit(
        tx,
        cabang.institutionId,
        auditMetadata(cabang.competitionId, alreadySetReg!.id),
        "2026-11-04T03:00:00.000Z",
      );

      const expected = [
        "2026-11-05T03:00:00.000Z",
        "2026-11-02T03:00:00.000Z",
        null,
        null,
        "2026-10-01T03:00:00.000Z",
      ];
      const storedValues = async (): Promise<(string | null)[]> => [
        await firstPublishedAtOf(tx, published.id),
        await firstPublishedAtOf(tx, twiceAudited.id),
        await firstPublishedAtOf(tx, unaudited.id),
        await firstPublishedAtOf(tx, otherCompetition.id),
        await firstPublishedAtOf(tx, alreadySet.id),
      ];

      await runFirstPublishedBackfill(tx);
      const afterFirstRun = await storedValues();
      await runFirstPublishedBackfill(tx);
      const afterSecondRun = await storedValues();

      expect(afterFirstRun).toEqual(expected);
      expect(afterSecondRun).toEqual(expected);
    });
  });
});
