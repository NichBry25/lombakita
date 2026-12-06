// @vitest-environment node
//
// The cabang columns of a hosted competition, the keys that tie a row to a cabang of its own
// competition, the all-cabang cancel arm of the competition cancellation check, the repriced event
// type and the backfill file, against a real Postgres. Each case runs inside a transaction that is
// always rolled back, and a refusal runs in a nested transaction so the outer one stays usable for
// the next statement. The database is the guard here, so the writes are direct and no service builds
// them.
//
// A control that drops a constraint needs the table owner, so it runs on the DDL connection in its
// own rolled-back transaction, with its own fixtures.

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
import {
  TEST_DATABASE_URL,
  TEST_DDL_DATABASE_URL,
  skipWithoutDatabase,
} from "@/server/testing/database-url";

const appClient = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const ddlClient = TEST_DDL_DATABASE_URL ? postgres(TEST_DDL_DATABASE_URL, { max: 1 }) : null;
const appDb = appClient ? drizzle(appClient) : null;
const ddlDb = ddlClient ? drizzle(ddlClient) : null;

afterAll(async () => {
  await appClient?.end();
  await ddlClient?.end();
});

type Database = ReturnType<typeof drizzle>;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Row = Record<string, unknown>;

const inRollbackOn = async (
  database: Database | null,
  body: (tx: Tx) => Promise<void>,
): Promise<void> => {
  if (!database) throw new Error("no database");
  try {
    await database.transaction(async (tx) => {
      await body(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const inRollback = (body: (tx: Tx) => Promise<void>): Promise<void> => inRollbackOn(appDb, body);

const inDdlRollback = (body: (tx: Tx) => Promise<void>): Promise<void> => inRollbackOn(ddlDb, body);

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

const FOREIGN_KEY_VIOLATION = "23503";
const CHECK_VIOLATION = "23514";

const BACKFILL_MIGRATION = resolve(process.cwd(), "drizzle/0102_hosted_cabang_backfill.sql");

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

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

const isoAfter = (base: Date, offsetMs: number): string =>
  new Date(base.getTime() + offsetMs).toISOString();

const plantInstitution = async (tx: Tx): Promise<string> => {
  const suffix = uniqueSuffix();
  const row = await insertRow(tx, "institutions", {
    slug: `hosted-cabang-${suffix}`,
    institution_type: "company",
    display_name: `Hosted Cabang ${suffix}`,
  });
  return String(row.id);
};

const plantUser = async (tx: Tx): Promise<string> => {
  const id = randomUUID();
  await insertRow(tx, "users", {
    id,
    email: `hosted-cabang-${id}@example.test`,
    username: `hosted_cabang_${id.slice(0, 8)}`,
    candidate_verified_at: new Date().toISOString(),
  });
  return id;
};

const plantFeeRule = async (tx: Tx): Promise<string> => {
  const row = await insertRow(tx, "finance_fee_rules", {
    institution_id: null,
    currency: "IDR",
    basis_points: 250,
    flat_amount: 0,
    effective_from: new Date(Date.now() - 30 * DAY_MS).toISOString(),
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

const categoryRow = (competitionId: unknown, position: number, extra: Row = {}): Row => ({
  competition_id: competitionId,
  position,
  title: `Cabang ${position}`,
  ...extra,
});

const audienceOf = (...values: string[]): SQL =>
  sql`${sql.raw(`ARRAY[${values.map((value) => `'${value}'`).join(", ")}]`)}::competition_audience[]`;

type AcknowledgementOwner = {
  institutionId: string;
  userId: string;
  feeRuleId: string;
};

const acknowledgementRow = (
  competitionId: unknown,
  owner: AcknowledgementOwner,
  categoryId: unknown,
): Row => ({
  competition_id: competitionId,
  category_id: categoryId,
  institution_id: owner.institutionId,
  acknowledged_by_user_id: owner.userId,
  fee_rule_id: owner.feeRuleId,
  fee_basis_points: 250,
  fee_flat_amount: 0,
  fee_amount: 50000,
  fee_currency: "IDR",
});

const individualRegistrationRow = (
  competitionId: unknown,
  studentId: string,
  categoryId: unknown,
): Row => ({
  competition_id: competitionId,
  student_id: studentId,
  registration_type: "individual",
  category_id: categoryId,
});

const teamRow = (competitionId: unknown, captainId: string, categoryId: unknown): Row => ({
  competition_id: competitionId,
  captain_id: captainId,
  name: `Tim ${uniqueSuffix()}`,
  category_id: categoryId,
});

const prizeRow = (competitionId: unknown, categoryId: unknown): Row => ({
  competition_id: competitionId,
  category_id: categoryId,
  title: "Juara 1",
});

const plantHostedWithCabang = async (
  tx: Tx,
  institutionId: string,
): Promise<{ competition: Row; cabang: Row }> => {
  const competition = await insertRow(tx, "competitions", hostedCompetition(institutionId));
  const cabang = await insertRow(tx, "competition_categories", categoryRow(competition.id, 0));
  return { competition, cabang };
};

const deleteCabang = (tx: Tx, categoryId: unknown) =>
  tx.execute(sql`delete from competition_categories where id = ${categoryId}`);

/** Lets a row with no cabang be written again, as it was before the contract migration. */
const allowRowsWithNoCabang = async (tx: Tx): Promise<void> => {
  await tx.execute(
    sql`alter table competition_registrations alter column category_id drop not null`,
  );
  await tx.execute(sql`alter table teams alter column category_id drop not null`);
};

/** The schema that the batch 1 backfill file was written for: no required cabang, no cabang key. */
const restoreSchemaBeforeContract = async (tx: Tx): Promise<void> => {
  await allowRowsWithNoCabang(tx);
  await tx.execute(
    sql`alter table competition_registrations drop constraint competition_registrations_cabang_team_fk`,
  );
};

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

describe.skipIf(skipWithoutDatabase)("hosted cabang schema", () => {
  it("a row points only at a cabang of its own competition", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const feeRuleId = await plantFeeRule(tx);
      const owner = { institutionId, userId, feeRuleId };
      const competitionA = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const competitionB = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const cabangA = await insertRow(
        tx,
        "competition_categories",
        categoryRow(competitionA.id, 0),
      );
      const cabangB = await insertRow(
        tx,
        "competition_categories",
        categoryRow(competitionB.id, 0),
      );

      const registrationOfOther = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competition_registrations",
          individualRegistrationRow(competitionA.id, userId, cabangB.id),
        ),
      );
      const teamOfOther = await refusalOf(tx, (nested) =>
        insertRow(nested, "teams", teamRow(competitionA.id, userId, cabangB.id)),
      );
      const prizeOfOther = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_prizes", prizeRow(competitionA.id, cabangB.id)),
      );
      const acknowledgementOfOther = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "finance_fee_disclosure_acknowledgements",
          acknowledgementRow(competitionA.id, owner, cabangB.id),
        ),
      );

      const ownRegistration = await insertRow(
        tx,
        "competition_registrations",
        individualRegistrationRow(competitionA.id, userId, cabangA.id),
      );
      const ownTeam = await insertRow(tx, "teams", teamRow(competitionA.id, userId, cabangA.id));
      const ownPrize = await insertRow(
        tx,
        "competition_prizes",
        prizeRow(competitionA.id, cabangA.id),
      );
      const ownAcknowledgement = await insertRow(
        tx,
        "finance_fee_disclosure_acknowledgements",
        acknowledgementRow(competitionA.id, owner, cabangA.id),
      );

      expect(registrationOfOther.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(registrationOfOther.constraint).toBe("competition_registrations_category_fk");
      expect(teamOfOther.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(teamOfOther.constraint).toBe("teams_category_fk");
      expect(prizeOfOther.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(prizeOfOther.constraint).toBe("competition_prizes_category_fk");
      expect(acknowledgementOfOther.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(acknowledgementOfOther.constraint).toBe(
        "finance_fee_disclosure_acknowledgements_category_fk",
      );
      expect(ownRegistration.category_id).toBe(cabangA.id);
      expect(ownTeam.category_id).toBe(cabangA.id);
      expect(ownPrize.category_id).toBe(cabangA.id);
      expect(ownAcknowledgement.category_id).toBe(cabangA.id);
    });

    // The control: the owner connection drops the registration key, so the registration of A with
    // B's cabang that was refused is now stored.
    await inDdlRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const competitionA = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const competitionB = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      await insertRow(tx, "competition_categories", categoryRow(competitionA.id, 0));
      const cabangB = await insertRow(
        tx,
        "competition_categories",
        categoryRow(competitionB.id, 0),
      );
      const insertRegistrationWithOtherCabang = (db: Tx) =>
        insertRow(
          db,
          "competition_registrations",
          individualRegistrationRow(competitionA.id, userId, cabangB.id),
        );

      const withKey = await refusalOf(tx, insertRegistrationWithOtherCabang);
      expect(withKey.constraint).toBe("competition_registrations_category_fk");

      // The planted cabang left trigger events pending, and Postgres refuses an ALTER TABLE on a
      // table that has them.
      await tx.execute(sql`set constraints all immediate`);
      await tx.execute(
        sql`alter table competition_registrations drop constraint competition_registrations_category_fk`,
      );
      const withoutKey = await insertRegistrationWithOtherCabang(tx);

      expect(withoutKey.category_id).toBe(cabangB.id);
    });
  });

  it("a cabang that a registration, a team or an acknowledgement points at is never deleted, and its prizes go with it", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const feeRuleId = await plantFeeRule(tx);
      const owner = { institutionId, userId, feeRuleId };
      const withRegistration = await plantHostedWithCabang(tx, institutionId);
      const withTeam = await plantHostedWithCabang(tx, institutionId);
      const withAcknowledgement = await plantHostedWithCabang(tx, institutionId);
      const withPrizes = await plantHostedWithCabang(tx, institutionId);
      await insertRow(
        tx,
        "competition_registrations",
        individualRegistrationRow(
          withRegistration.competition.id,
          userId,
          withRegistration.cabang.id,
        ),
      );
      await insertRow(tx, "teams", teamRow(withTeam.competition.id, userId, withTeam.cabang.id));
      await insertRow(
        tx,
        "finance_fee_disclosure_acknowledgements",
        acknowledgementRow(
          withAcknowledgement.competition.id,
          owner,
          withAcknowledgement.cabang.id,
        ),
      );
      await insertRow(tx, "competition_prizes", {
        ...prizeRow(withPrizes.competition.id, withPrizes.cabang.id),
        sort_order: 0,
      });
      await insertRow(tx, "competition_prizes", {
        ...prizeRow(withPrizes.competition.id, withPrizes.cabang.id),
        title: "Juara 2",
        sort_order: 1,
      });

      const registrationRefusal = await refusalOf(tx, (nested) =>
        deleteCabang(nested, withRegistration.cabang.id),
      );
      const teamRefusal = await refusalOf(tx, (nested) => deleteCabang(nested, withTeam.cabang.id));
      const acknowledgementRefusal = await refusalOf(tx, (nested) =>
        deleteCabang(nested, withAcknowledgement.cabang.id),
      );
      const registrationCabangLeft = await countRowsWhere(
        tx,
        "competition_categories",
        "id",
        withRegistration.cabang.id,
      );
      const teamCabangLeft = await countRowsWhere(
        tx,
        "competition_categories",
        "id",
        withTeam.cabang.id,
      );
      const acknowledgementCabangLeft = await countRowsWhere(
        tx,
        "competition_categories",
        "id",
        withAcknowledgement.cabang.id,
      );
      const prizesBeforeDelete = await countRowsWhere(
        tx,
        "competition_prizes",
        "category_id",
        withPrizes.cabang.id,
      );
      await deleteCabang(tx, withPrizes.cabang.id);
      const prizesCabangLeft = await countRowsWhere(
        tx,
        "competition_categories",
        "id",
        withPrizes.cabang.id,
      );
      const prizesLeft = await countRowsWhere(
        tx,
        "competition_prizes",
        "category_id",
        withPrizes.cabang.id,
      );

      expect(registrationRefusal.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(registrationRefusal.constraint).toBe("competition_registrations_category_fk");
      expect(registrationCabangLeft).toBe(1);
      expect(teamRefusal.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(teamRefusal.constraint).toBe("teams_category_fk");
      expect(teamCabangLeft).toBe(1);
      expect(acknowledgementRefusal.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(acknowledgementRefusal.constraint).toBe(
        "finance_fee_disclosure_acknowledgements_category_fk",
      );
      expect(acknowledgementCabangLeft).toBe(1);
      expect(prizesBeforeDelete).toBe(2);
      expect(prizesCabangLeft).toBe(0);
      expect(prizesLeft).toBe(0);
    });

    // The control: the owner connection drops the team key, so the delete that the key refused goes
    // through while the team still points at the deleted cabang.
    await inDdlRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const { competition, cabang } = await plantHostedWithCabang(tx, institutionId);
      const team = await insertRow(tx, "teams", teamRow(competition.id, userId, cabang.id));

      const withKey = await refusalOf(tx, (nested) => deleteCabang(nested, cabang.id));
      expect(withKey.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(withKey.constraint).toBe("teams_category_fk");

      // The planted cabang left trigger events pending, and Postgres refuses an ALTER TABLE on a
      // table that has them.
      await tx.execute(sql`set constraints all immediate`);
      await tx.execute(sql`alter table teams drop constraint teams_category_fk`);
      await deleteCabang(tx, cabang.id);
      const cabangLeft = await countRowsWhere(tx, "competition_categories", "id", cabang.id);
      const teamLeft = await countRowsWhere(tx, "teams", "id", team.id);

      expect(cabangLeft).toBe(0);
      expect(teamLeft).toBe(1);
    });
  });

  it("a hard delete of a hosted competition removes its cabang, registrations and teams", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const captainId = await plantUser(tx);
      const teammateId = await plantUser(tx);
      const individualId = await plantUser(tx);
      const { competition, cabang } = await plantHostedWithCabang(tx, institutionId);
      const team = await insertRow(tx, "teams", teamRow(competition.id, captainId, cabang.id));
      for (const studentId of [captainId, teammateId]) {
        await insertRow(tx, "competition_registrations", {
          ...individualRegistrationRow(competition.id, studentId, cabang.id),
          team_id: team.id,
          registration_type: "team",
        });
      }
      await insertRow(
        tx,
        "competition_registrations",
        individualRegistrationRow(competition.id, individualId, cabang.id),
      );
      const registrationsBefore = await countRowsWhere(
        tx,
        "competition_registrations",
        "competition_id",
        competition.id,
      );

      await tx.execute(sql`delete from competitions where id = ${competition.id}`);
      const cabangLeft = await countRowsWhere(
        tx,
        "competition_categories",
        "competition_id",
        competition.id,
      );
      const teamsLeft = await countRowsWhere(tx, "teams", "competition_id", competition.id);
      const registrationsLeft = await countRowsWhere(
        tx,
        "competition_registrations",
        "competition_id",
        competition.id,
      );

      expect(registrationsBefore).toBe(3);
      expect(cabangLeft).toBe(0);
      expect(teamsLeft).toBe(0);
      expect(registrationsLeft).toBe(0);
    });
  });

  it("a cabang keeps its minimum and cancel values consistent", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const decidedAt = "2027-02-01T10:00:00.000Z";
      // A cancel or a confirmation also needs a minimum and a close at or before it, so each case
      // below is refused only by the check it names.
      const minimumAndCloseBeforeDecision: Row = {
        minimum_participant_entries: 5,
        registration_end_at: "2027-01-31T10:00:00.000Z",
        registration_end_has_time: true,
      };
      const refusedCases: { label: string; extra: Row; constraint: string }[] = [
        {
          label: "minimum_participant_entries -1",
          extra: { minimum_participant_entries: -1 },
          constraint: "competition_categories_minimum_entries_chk",
        },
        {
          label: "cancelled_at without cancellation_reason",
          extra: {
            ...minimumAndCloseBeforeDecision,
            cancelled_at: decidedAt,
            cancellation_reason: null,
          },
          constraint: "competition_categories_cancelled_pair_chk",
        },
        {
          label: "cancellation_reason insufficient_participants without cancelled_at",
          extra: { cancelled_at: null, cancellation_reason: "insufficient_participants" },
          constraint: "competition_categories_cancelled_pair_chk",
        },
        {
          label: "cancellation_reason fraud",
          extra: {
            ...minimumAndCloseBeforeDecision,
            cancelled_at: decidedAt,
            cancellation_reason: "fraud",
          },
          constraint: "competition_categories_cancellation_reason_chk",
        },
        {
          label: "cancelled_at and participation_confirmed_at together",
          extra: {
            ...minimumAndCloseBeforeDecision,
            cancelled_at: decidedAt,
            cancellation_reason: "insufficient_participants",
            participation_confirmed_at: decidedAt,
          },
          constraint: "competition_categories_participation_terminal_chk",
        },
      ];

      for (const { label, extra, constraint } of refusedCases) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competition_categories", categoryRow(hosted.id, 0, extra)),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, label).toBe(constraint);
      }

      const cancelledBelowMinimum = await insertRow(
        tx,
        "competition_categories",
        categoryRow(hosted.id, 0, {
          ...minimumAndCloseBeforeDecision,
          cancelled_at: decidedAt,
          cancellation_reason: "insufficient_participants",
        }),
      );

      expect(Number(cancelledBelowMinimum.minimum_participant_entries)).toBe(5);
      expect(cancelledBelowMinimum.cancellation_reason).toBe("insufficient_participants");
    });
  });

  it("a hosted competition can be cancelled because all its cabang were cancelled", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const closeAt = new Date("2027-06-10T10:00:00.000Z");
      const allCancelled = {
        status: "published",
        registration_end_at: closeAt.toISOString(),
        event_start_at: isoAfter(closeAt, 10 * DAY_MS),
        cancelled_at: isoAfter(closeAt, DAY_MS),
        cancellation_reason: "all_cabang_cancelled",
      };
      const refusedCases: { label: string; competition: Row }[] = [
        {
          label: "a staff_repost competition",
          competition: draftRepost(institutionId, {
            ...allCancelled,
            source_platform: "instagram",
            source_account: "@penyelenggara",
            source_taken_on: "2026-12-01",
            original_post_url: "https://example.test/all-cancelled",
            original_post_url_key: "example.test/all-cancelled",
            registration_url: "https://example.test/all-cancelled-register",
            registration_url_key: "example.test/all-cancelled-register",
            registration_end_has_time: true,
          }),
        },
        {
          label: "cancelled_at at event_start_at",
          competition: hostedCompetition(institutionId, {
            ...allCancelled,
            cancelled_at: isoAfter(closeAt, 10 * DAY_MS),
          }),
        },
        {
          label: "a draft hosted competition",
          competition: hostedCompetition(institutionId, { ...allCancelled, status: "draft" }),
        },
        {
          label: "cancelled_at an hour before registration_end_at",
          competition: hostedCompetition(institutionId, {
            ...allCancelled,
            cancelled_at: isoAfter(closeAt, -HOUR_MS),
          }),
        },
        {
          label: "registration_end_at NULL",
          competition: hostedCompetition(institutionId, {
            ...allCancelled,
            registration_end_at: null,
          }),
        },
        {
          label: "event_start_at NULL",
          competition: hostedCompetition(institutionId, {
            ...allCancelled,
            event_start_at: null,
          }),
        },
      ];

      const cancelled = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, allCancelled),
      );

      for (const { label, competition } of refusedCases) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competitions", competition),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, label).toBe("competitions_cancellation_state_chk");
      }

      expect(cancelled.cancellation_reason).toBe("all_cabang_cancelled");
    });
  });

  it("the payment event type list holds repriced", async () => {
    await inRollback(async (tx) => {
      const rows = await rowsOf(
        tx,
        sql`select e.enumlabel as label
          from pg_enum e
          join pg_type t on t.oid = e.enumtypid
          where t.typname = 'finance_payment_event_type'
          order by e.enumsortorder`,
      );

      expect(rows.map((row) => row.label)).toEqual([
        "initiated",
        "succeeded",
        "failed",
        "expired",
        "refunded",
        "corrected",
        "repriced",
      ]);
    });
  });

  const epochMs = (column: string): SQL =>
    sql.raw(`(extract(epoch from ${column}) * 1000)::float8 as ${column}_ms`);

  const cabangOf = (tx: Tx, competitionId: unknown): Promise<Row[]> =>
    rowsOf(
      tx,
      sql`select id, position, title,
        ${epochMs("registration_end_at")}, registration_end_has_time,
        ${epochMs("submission_deadline_at")}, submission_deadline_has_time,
        audience::text as audience, mode::text as mode, min_team_size, max_team_size,
        fee_state::text as fee_state, fee_basis::text as fee_basis,
        prize_total_amount, prize_first_amount, description,
        minimum_participant_entries, ${epochMs("participation_confirmed_at")},
        ${epochMs("cancelled_at")}, cancellation_reason,
        ${epochMs("result_announcement_at")}
        from competition_categories where competition_id = ${competitionId}
        order by position`,
    );

  const feeWavesOf = (tx: Tx, categoryId: unknown): Promise<Row[]> =>
    rowsOf(
      tx,
      sql`select position, amount, ends_on from competition_category_fee_waves
        where category_id = ${categoryId} order by position`,
    );

  const topicsOf = (tx: Tx, categoryId: unknown): Promise<Row[]> =>
    rowsOf(
      tx,
      sql`select topic::text as topic, position from competition_category_topics
        where category_id = ${categoryId} order by position`,
    );

  const categoryIdsOf = async (
    tx: Tx,
    table: string,
    competitionId: unknown,
  ): Promise<unknown[]> => {
    const rows = await rowsOf(
      tx,
      sql`select category_id from ${sql.identifier(table)} where competition_id = ${competitionId}`,
    );
    return rows.map((row) => row.category_id);
  };

  const countRowsOf = async (tx: Tx, competitionIds: unknown[]): Promise<Row> => {
    const idList = sql.join(
      competitionIds.map((id) => sql`${id}`),
      sql`, `,
    );
    const rows = await rowsOf(
      tx,
      sql`select
        (select count(*) from competition_categories where competition_id in (${idList}))::int as categories,
        (select count(*) from competition_category_fee_waves w
          join competition_categories c on c.id = w.category_id
          where c.competition_id in (${idList}))::int as fee_waves,
        (select count(*) from competition_category_topics t
          join competition_categories c on c.id = t.category_id
          where c.competition_id in (${idList}))::int as topics`,
    );
    return rows[0]!;
  };

  it("the backfill moves an existing hosted competition into one cabang", async () => {
    await inDdlRollback(async (tx) => {
      await restoreSchemaBeforeContract(tx);
      const institutionId = await plantInstitution(tx);
      const captainId = await plantUser(tx);
      const teammateId = await plantUser(tx);
      const individualId = await plantUser(tx);
      const feeRuleId = await plantFeeRule(tx);
      const closeAt = new Date("2027-03-10T16:59:00.000Z");

      const competitionH = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, {
          status: "published",
          title: "Olimpiade Sains",
          fee_amount: 50000,
          fee_currency: "IDR",
          registration_end_at: closeAt.toISOString(),
          event_start_at: isoAfter(closeAt, 5 * DAY_MS),
          event_end_at: isoAfter(closeAt, 7 * DAY_MS),
          result_announcement_at: isoAfter(closeAt, 9 * DAY_MS),
          audience: audienceOf("sma_smk"),
          mode: "team",
          min_team_size: 2,
          max_team_size: 3,
          minimum_participant_entries: 5,
        }),
      );
      await insertRow(tx, "competition_topics", {
        competition_id: competitionH.id,
        topic: "essay",
        position: 0,
      });
      await insertRow(tx, "competition_topics", {
        competition_id: competitionH.id,
        topic: "debate",
        position: 1,
      });
      await insertRow(tx, "competition_prizes", {
        competition_id: competitionH.id,
        title: "Juara 1",
        sort_order: 0,
      });
      await insertRow(tx, "competition_prizes", {
        competition_id: competitionH.id,
        title: "Juara 2",
        sort_order: 1,
      });
      const team = await insertRow(tx, "teams", {
        competition_id: competitionH.id,
        captain_id: captainId,
        name: "Tim Garuda",
      });
      for (const studentId of [captainId, teammateId]) {
        await insertRow(tx, "competition_registrations", {
          competition_id: competitionH.id,
          student_id: studentId,
          team_id: team.id,
          registration_type: "team",
        });
      }
      await insertRow(tx, "competition_registrations", {
        competition_id: competitionH.id,
        student_id: individualId,
        registration_type: "individual",
      });
      await insertRow(
        tx,
        "finance_fee_disclosure_acknowledgements",
        acknowledgementRow(competitionH.id, { institutionId, userId: captainId, feeRuleId }, null),
      );

      const competitionI = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, {
          status: "published",
          mode: "individual",
          min_team_size: 1,
          max_team_size: 1,
          audience: audienceOf(),
          fee_amount: 0,
        }),
      );
      const competitionD = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, {
          status: "draft",
          deleted_at: new Date().toISOString(),
          fee_amount: null,
        }),
      );
      const competitionP = await insertRow(tx, "competitions", draftRepost(institutionId));
      const cabangP = await insertRow(
        tx,
        "competition_categories",
        categoryRow(competitionP.id, 0),
      );
      const plantedIds = [competitionH.id, competitionI.id, competitionD.id, competitionP.id];

      const migration = sql.raw(readFileSync(BACKFILL_MIGRATION, "utf8"));
      await tx.execute(migration);

      const cabangOfH = await cabangOf(tx, competitionH.id);
      const cabangOfI = await cabangOf(tx, competitionI.id);
      const cabangOfD = await cabangOf(tx, competitionD.id);
      const cabangOfP = await cabangOf(tx, competitionP.id);
      const cabangIdOfH = cabangOfH[0]!.id;
      const wavesOfH = await feeWavesOf(tx, cabangIdOfH);
      const topicsOfH = await topicsOf(tx, cabangIdOfH);
      const wavesOfD = await feeWavesOf(tx, cabangOfD[0]!.id);
      const topicsOfD = await topicsOf(tx, cabangOfD[0]!.id);
      const prizeCabang = await categoryIdsOf(tx, "competition_prizes", competitionH.id);
      const teamCabang = await categoryIdsOf(tx, "teams", competitionH.id);
      const registrationCabang = await categoryIdsOf(
        tx,
        "competition_registrations",
        competitionH.id,
      );
      const acknowledgementCabang = await categoryIdsOf(
        tx,
        "finance_fee_disclosure_acknowledgements",
        competitionH.id,
      );
      const afterFirstRun = await countRowsOf(tx, plantedIds);

      await tx.execute(migration);
      const afterSecondRun = await countRowsOf(tx, plantedIds);

      expect(cabangOfH).toHaveLength(1);
      expect(cabangOfH[0]).toMatchObject({
        position: 0,
        title: "Olimpiade Sains",
        registration_end_at_ms: closeAt.getTime(),
        registration_end_has_time: true,
        submission_deadline_at_ms: closeAt.getTime() + 7 * DAY_MS,
        submission_deadline_has_time: true,
        audience: "{sma_smk}",
        mode: "team",
        min_team_size: 2,
        max_team_size: 3,
        fee_state: "stated",
        fee_basis: null,
        minimum_participant_entries: 5,
        participation_confirmed_at_ms: null,
        cancelled_at_ms: null,
        result_announcement_at_ms: closeAt.getTime() + 9 * DAY_MS,
      });
      expect(wavesOfH).toHaveLength(1);
      expect(wavesOfH[0]).toMatchObject({ position: 0, ends_on: null });
      expect(Number(wavesOfH[0]!.amount)).toBe(50000);
      expect(topicsOfH).toEqual([
        { topic: "essay", position: 0 },
        { topic: "debate", position: 1 },
      ]);
      expect(prizeCabang).toEqual([cabangIdOfH, cabangIdOfH]);
      expect(teamCabang).toEqual([cabangIdOfH]);
      expect(registrationCabang).toEqual([cabangIdOfH, cabangIdOfH, cabangIdOfH]);
      expect(acknowledgementCabang).toEqual([cabangIdOfH]);

      expect(cabangOfD).toHaveLength(1);
      expect(cabangOfD[0]).toMatchObject({ fee_state: "free" });
      expect(wavesOfD).toHaveLength(0);
      expect(topicsOfD).toHaveLength(0);

      expect(cabangOfI).toHaveLength(1);
      expect(cabangOfI[0]).toMatchObject({
        mode: "individual",
        min_team_size: null,
        max_team_size: null,
        audience: null,
        fee_state: "free",
      });

      expect(cabangOfP).toHaveLength(1);
      expect(cabangOfP[0]!.id).toBe(cabangP.id);

      expect(afterFirstRun).toEqual({ categories: 4, fee_waves: 1, topics: 2 });
      expect(afterSecondRun).toEqual(afterFirstRun);
    });
  });

  it("the backfill copies a minimum cancellation onto the cabang", async () => {
    await inDdlRollback(async (tx) => {
      await restoreSchemaBeforeContract(tx);
      const institutionId = await plantInstitution(tx);
      const closeAt = new Date("2027-06-10T10:00:00.000Z");
      const cancelledAt = new Date(closeAt.getTime() + DAY_MS);
      const publishedWindow = {
        status: "published",
        registration_end_at: closeAt.toISOString(),
        event_start_at: isoAfter(closeAt, 10 * DAY_MS),
        event_end_at: isoAfter(closeAt, 12 * DAY_MS),
      };
      const belowMinimum = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, {
          ...publishedWindow,
          minimum_participant_entries: 3,
          cancelled_at: cancelledAt.toISOString(),
          cancellation_reason: "insufficient_participants",
        }),
      );
      const fraud = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, {
          ...publishedWindow,
          cancelled_at: cancelledAt.toISOString(),
          cancellation_reason: "fraud",
        }),
      );

      const confirmedAt = new Date(closeAt.getTime() + DAY_MS);
      const confirmed = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, {
          ...publishedWindow,
          minimum_participant_entries: 4,
          participation_confirmed_at: confirmedAt.toISOString(),
        }),
      );

      await tx.execute(sql.raw(readFileSync(BACKFILL_MIGRATION, "utf8")));

      const cabangBelowMinimum = await cabangOf(tx, belowMinimum.id);
      const cabangFraud = await cabangOf(tx, fraud.id);
      const cabangConfirmed = await cabangOf(tx, confirmed.id);

      expect(cabangBelowMinimum).toHaveLength(1);
      expect(cabangBelowMinimum[0]).toMatchObject({
        cancelled_at_ms: cancelledAt.getTime(),
        cancellation_reason: "insufficient_participants",
      });
      expect(cabangFraud).toHaveLength(1);
      expect(cabangFraud[0]).toMatchObject({
        cancelled_at_ms: null,
        cancellation_reason: null,
      });
      expect(cabangConfirmed).toHaveLength(1);
      expect(cabangConfirmed[0]).toMatchObject({
        participation_confirmed_at_ms: confirmedAt.getTime(),
        cancelled_at_ms: null,
        minimum_participant_entries: 4,
      });
    });
  });

  it("the backfill attaches rows to a single existing cabang, leaves a competition with two cabang alone, and copies team sizes for both", async () => {
    await inDdlRollback(async (tx) => {
      await restoreSchemaBeforeContract(tx);
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);

      const competitionE = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const existingCabang = await insertRow(
        tx,
        "competition_categories",
        categoryRow(competitionE.id, 0),
      );
      await insertRow(
        tx,
        "competition_registrations",
        individualRegistrationRow(competitionE.id, userId, null),
      );
      await insertRow(tx, "competition_prizes", prizeRow(competitionE.id, null));

      const competitionM = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      await insertRow(tx, "competition_categories", categoryRow(competitionM.id, 0));
      await insertRow(tx, "competition_categories", categoryRow(competitionM.id, 1));
      await insertRow(
        tx,
        "competition_registrations",
        individualRegistrationRow(competitionM.id, userId, null),
      );

      const competitionB = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, { mode: "both", min_team_size: 1, max_team_size: 4 }),
      );

      await tx.execute(sql.raw(readFileSync(BACKFILL_MIGRATION, "utf8")));

      const cabangOfE = await cabangOf(tx, competitionE.id);
      const registrationCabangOfE = await categoryIdsOf(
        tx,
        "competition_registrations",
        competitionE.id,
      );
      const prizeCabangOfE = await categoryIdsOf(tx, "competition_prizes", competitionE.id);
      const cabangOfM = await cabangOf(tx, competitionM.id);
      const registrationCabangOfM = await categoryIdsOf(
        tx,
        "competition_registrations",
        competitionM.id,
      );
      const cabangOfB = await cabangOf(tx, competitionB.id);

      expect(cabangOfE).toHaveLength(1);
      expect(cabangOfE[0]!.id).toBe(existingCabang.id);
      expect(registrationCabangOfE).toEqual([existingCabang.id]);
      expect(prizeCabangOfE).toEqual([existingCabang.id]);

      expect(cabangOfM).toHaveLength(2);
      expect(registrationCabangOfM).toEqual([null]);

      expect(cabangOfB).toHaveLength(1);
      expect(cabangOfB[0]).toMatchObject({ mode: "both", min_team_size: 1, max_team_size: 4 });
    });
  });

  it("S1 the active registration index holds one row per candidate per cabang", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const withCabang = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const cabangX = await insertRow(tx, "competition_categories", categoryRow(withCabang.id, 0));
      const cabangY = await insertRow(tx, "competition_categories", categoryRow(withCabang.id, 1));
      const confirmedIn = (competitionId: unknown, categoryId: unknown): Row => ({
        ...individualRegistrationRow(competitionId, userId, categoryId),
        status: "confirmed",
      });

      await insertRow(tx, "competition_registrations", confirmedIn(withCabang.id, cabangX.id));
      await insertRow(tx, "competition_registrations", confirmedIn(withCabang.id, cabangY.id));
      const thirdInX = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_registrations", confirmedIn(withCabang.id, cabangX.id)),
      );
      await insertRow(tx, "competition_registrations", {
        ...confirmedIn(withCabang.id, cabangX.id),
        status: "cancelled",
        cancelled_at: new Date().toISOString(),
      });

      expect(thirdInX).toMatchObject({
        code: "23505",
        constraint: "competition_registrations_student_category_active_unique_idx",
      });
    });
  });

  it("S2 the team name index holds one name per cabang", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const { competition, cabang: cabangX } = await plantHostedWithCabang(tx, institutionId);
      const cabangY = await insertRow(tx, "competition_categories", categoryRow(competition.id, 1));
      const garudaIn = (categoryId: unknown): Row => ({
        ...teamRow(competition.id, userId, categoryId),
        name: "Tim Garuda",
      });

      const firstInX = await insertRow(tx, "teams", garudaIn(cabangX.id));
      await insertRow(tx, "teams", garudaIn(cabangY.id));
      const secondInX = await refusalOf(tx, (nested) =>
        insertRow(nested, "teams", garudaIn(cabangX.id)),
      );
      await tx.execute(sql`update teams set status = 'cancelled' where id = ${firstInX.id}`);
      await insertRow(tx, "teams", garudaIn(cabangX.id));

      expect(secondInX).toMatchObject({
        code: "23505",
        constraint: "teams_category_name_unique_idx",
      });
    });
  });

  describe("the contract migration", () => {
    const CONTRACT_BACKFILL_MIGRATION = resolve(
      process.cwd(),
      "drizzle/0104_hosted_cabang_contract_backfill.sql",
    );
    const NO_CABANG_MESSAGE =
      "hosted cabang contract: a registration, team or prize of a hosted competition has no cabang";
    const R = new Date("2027-02-12T03:00:00.000Z");

    const contractBackfillStatements = (): string[] =>
      readFileSync(CONTRACT_BACKFILL_MIGRATION, "utf8")
        .split(/^--> statement-breakpoint$/m)
        .map((statement) => statement.trim())
        .filter((statement) => statement !== "");

    const runStatements = async (tx: Tx, statements: string[]): Promise<void> => {
      for (const statement of statements) {
        await tx.execute(sql.raw(statement));
      }
    };

    const runContractBackfill = (tx: Tx): Promise<void> =>
      runStatements(tx, contractBackfillStatements());

    const settleDeferredChecks = (tx: Tx) => tx.execute(sql`set constraints all immediate`);

    const teamRegistrationRow = (
      competitionId: unknown,
      studentId: string,
      teamId: unknown,
      categoryId: unknown,
    ): Row => ({
      ...individualRegistrationRow(competitionId, studentId, categoryId),
      team_id: teamId,
      registration_type: "team",
    });

    const wavesSummaryOf = async (tx: Tx, categoryId: unknown): Promise<Row[]> =>
      (await feeWavesOf(tx, categoryId)).map((wave) => ({
        position: wave.position,
        amount: Number(wave.amount),
        ends_on: wave.ends_on,
      }));

    const cabangSnapshotOf = async (tx: Tx, competitionId: unknown) => {
      const cabang = await cabangOf(tx, competitionId);
      const categoryId = cabang[0]!.id;
      return {
        cabang,
        waves: await wavesSummaryOf(tx, categoryId),
        topics: await topicsOf(tx, categoryId),
      };
    };

    it("N1 category_id is required on registrations and teams", async () => {
      await inRollback(async (tx) => {
        const institutionId = await plantInstitution(tx);
        const userId = await plantUser(tx);
        const { competition, cabang } = await plantHostedWithCabang(tx, institutionId);

        const registrationWithNoCabang = await refusalOf(tx, (nested) =>
          insertRow(
            nested,
            "competition_registrations",
            individualRegistrationRow(competition.id, userId, null),
          ),
        );
        const teamWithNoCabang = await refusalOf(tx, (nested) =>
          insertRow(nested, "teams", teamRow(competition.id, userId, null)),
        );
        const registration = await insertRow(
          tx,
          "competition_registrations",
          individualRegistrationRow(competition.id, userId, cabang.id),
        );
        const team = await insertRow(tx, "teams", teamRow(competition.id, userId, cabang.id));

        expect(registrationWithNoCabang.code).toBe("23502");
        expect(registrationWithNoCabang.message).toBe(
          'null value in column "category_id" of relation "competition_registrations" violates not-null constraint',
        );
        expect(teamWithNoCabang.code).toBe("23502");
        expect(teamWithNoCabang.message).toBe(
          'null value in column "category_id" of relation "teams" violates not-null constraint',
        );
        expect(registration.category_id).toBe(cabang.id);
        expect(team.category_id).toBe(cabang.id);
      });

      // The control: with the requirement dropped, the registration with no cabang is stored.
      await inDdlRollback(async (tx) => {
        const institutionId = await plantInstitution(tx);
        const userId = await plantUser(tx);
        const { competition } = await plantHostedWithCabang(tx, institutionId);

        await settleDeferredChecks(tx);
        await allowRowsWithNoCabang(tx);
        const withoutRequirement = await insertRow(
          tx,
          "competition_registrations",
          individualRegistrationRow(competition.id, userId, null),
        );

        expect(withoutRequirement.category_id).toBeNull();
      });
    });

    it("N2 a team's registrations stay in the team's cabang", async () => {
      const seedTwoCabangAndATeam = async (tx: Tx) => {
        const institutionId = await plantInstitution(tx);
        const captainId = await plantUser(tx);
        const memberId = await plantUser(tx);
        const { competition, cabang: cabangX } = await plantHostedWithCabang(tx, institutionId);
        const cabangY = await insertRow(
          tx,
          "competition_categories",
          categoryRow(competition.id, 1),
        );
        const team = await insertRow(tx, "teams", teamRow(competition.id, captainId, cabangX.id));
        return { competition, cabangX, cabangY, team, memberId };
      };

      await inRollback(async (tx) => {
        const { competition, cabangX, cabangY, team, memberId } = await seedTwoCabangAndATeam(tx);

        const inOtherCabang = await refusalOf(tx, (nested) =>
          insertRow(
            nested,
            "competition_registrations",
            teamRegistrationRow(competition.id, memberId, team.id, cabangY.id),
          ),
        );
        const inTeamCabang = await insertRow(
          tx,
          "competition_registrations",
          teamRegistrationRow(competition.id, memberId, team.id, cabangX.id),
        );
        const individualInOtherCabang = await insertRow(
          tx,
          "competition_registrations",
          individualRegistrationRow(competition.id, memberId, cabangY.id),
        );

        expect(inOtherCabang.code).toBe(FOREIGN_KEY_VIOLATION);
        expect(inOtherCabang.constraint).toBe("competition_registrations_cabang_team_fk");
        expect(inTeamCabang.category_id).toBe(cabangX.id);
        expect(individualInOtherCabang.category_id).toBe(cabangY.id);
      });

      // The control: with the key dropped, the team registration in the other cabang is stored.
      await inDdlRollback(async (tx) => {
        const { competition, cabangY, team, memberId } = await seedTwoCabangAndATeam(tx);

        await settleDeferredChecks(tx);
        await tx.execute(
          sql`alter table competition_registrations drop constraint competition_registrations_cabang_team_fk`,
        );
        const withoutKey = await insertRow(
          tx,
          "competition_registrations",
          teamRegistrationRow(competition.id, memberId, team.id, cabangY.id),
        );

        expect(withoutKey.category_id).toBe(cabangY.id);
      });
    });

    it("N3 a cabang cancel and a cabang confirmation need a minimum and fall at or after the cabang close", async () => {
      const closeSettings: Row = {
        registration_end_at: R.toISOString(),
        registration_end_has_time: true,
      };
      const cancelled = (extra: Row): Row => ({
        ...closeSettings,
        cancellation_reason: "insufficient_participants",
        ...extra,
      });
      // A cabang with no minimum is not a case here: the comparison with NULL is NULL, which a
      // CHECK accepts.
      const refusedCancels: { label: string; extra: Row }[] = [
        {
          label: "a cancel a day after the close with minimum 0",
          extra: cancelled({ cancelled_at: isoAfter(R, DAY_MS), minimum_participant_entries: 0 }),
        },
        {
          label: "a cancel an hour before the close",
          extra: cancelled({ cancelled_at: isoAfter(R, -HOUR_MS), minimum_participant_entries: 5 }),
        },
        {
          label: "a cancel on a cabang with no close",
          extra: cancelled({
            registration_end_at: null,
            registration_end_has_time: null,
            cancelled_at: isoAfter(R, DAY_MS),
            minimum_participant_entries: 5,
          }),
        },
      ];
      const refusedConfirmations: { label: string; extra: Row }[] = [
        {
          label: "a confirmation a day after the close with minimum 0",
          extra: {
            ...closeSettings,
            participation_confirmed_at: isoAfter(R, DAY_MS),
            minimum_participant_entries: 0,
          },
        },
        {
          label: "a confirmation an hour before the close",
          extra: {
            ...closeSettings,
            participation_confirmed_at: isoAfter(R, -HOUR_MS),
            minimum_participant_entries: 5,
          },
        },
        {
          label: "a confirmation on a cabang with no close",
          extra: {
            participation_confirmed_at: isoAfter(R, DAY_MS),
            minimum_participant_entries: 5,
          },
        },
      ];

      await inRollback(async (tx) => {
        const institutionId = await plantInstitution(tx);
        const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));

        for (const { label, extra } of refusedCancels) {
          const refusal = await refusalOf(tx, (nested) =>
            insertRow(nested, "competition_categories", categoryRow(hosted.id, 0, extra)),
          );
          expect(refusal.code, label).toBe(CHECK_VIOLATION);
          expect(refusal.constraint, label).toBe("competition_categories_cancellation_window_chk");
        }
        for (const { label, extra } of refusedConfirmations) {
          const refusal = await refusalOf(tx, (nested) =>
            insertRow(nested, "competition_categories", categoryRow(hosted.id, 0, extra)),
          );
          expect(refusal.code, label).toBe(CHECK_VIOLATION);
          expect(refusal.constraint, label).toBe(
            "competition_categories_participation_confirmation_chk",
          );
        }

        const cancelAtClose = await insertRow(
          tx,
          "competition_categories",
          categoryRow(
            hosted.id,
            0,
            cancelled({ cancelled_at: R.toISOString(), minimum_participant_entries: 5 }),
          ),
        );
        const confirmAtClose = await insertRow(
          tx,
          "competition_categories",
          categoryRow(hosted.id, 1, {
            ...closeSettings,
            participation_confirmed_at: R.toISOString(),
            minimum_participant_entries: 5,
          }),
        );

        expect(cancelAtClose.cancellation_reason).toBe("insufficient_participants");
        expect(confirmAtClose.participation_confirmed_at).not.toBeNull();
      });

      // Control: with the cancel check dropped, a cancel with minimum 0 is stored.
      await inDdlRollback(async (tx) => {
        const institutionId = await plantInstitution(tx);
        const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));

        await tx.execute(
          sql`alter table competition_categories drop constraint competition_categories_cancellation_window_chk`,
        );
        const withoutCheck = await insertRow(
          tx,
          "competition_categories",
          categoryRow(hosted.id, 0, refusedCancels[0]!.extra),
        );

        expect(withoutCheck.cancellation_reason).toBe("insufficient_participants");
      });

      // Control: with the confirmation check dropped, a confirmation with minimum 0 is stored.
      await inDdlRollback(async (tx) => {
        const institutionId = await plantInstitution(tx);
        const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));

        await tx.execute(
          sql`alter table competition_categories drop constraint competition_categories_participation_confirmation_chk`,
        );
        const withoutCheck = await insertRow(
          tx,
          "competition_categories",
          categoryRow(hosted.id, 0, refusedConfirmations[0]!.extra),
        );

        expect(withoutCheck.participation_confirmed_at).not.toBeNull();
      });
    });

    it("N5 the contract backfill copies a single cabang again from its competition, and a second run changes nothing", async () => {
      await inDdlRollback(async (tx) => {
        const institutionId = await plantInstitution(tx);
        const competitionH = await insertRow(
          tx,
          "competitions",
          hostedCompetition(institutionId, {
            status: "published",
            title: "Olimpiade Sains",
            fee_amount: 50000,
            fee_currency: "IDR",
            registration_end_at: R.toISOString(),
            event_start_at: isoAfter(R, 5 * DAY_MS),
            event_end_at: isoAfter(R, 7 * DAY_MS),
            result_announcement_at: isoAfter(R, 9 * DAY_MS),
            audience: audienceOf("sma_smk"),
            mode: "team",
            min_team_size: 2,
            max_team_size: 3,
            minimum_participant_entries: 5,
          }),
        );
        await insertRow(tx, "competition_topics", {
          competition_id: competitionH.id,
          topic: "essay",
          position: 0,
        });
        await insertRow(tx, "competition_topics", {
          competition_id: competitionH.id,
          topic: "debate",
          position: 1,
        });
        const staleCabang = await insertRow(
          tx,
          "competition_categories",
          categoryRow(competitionH.id, 0, {
            title: "Cabang Lama",
            registration_end_at: isoAfter(R, -2 * DAY_MS),
            registration_end_has_time: true,
            submission_deadline_at: isoAfter(R, 6 * DAY_MS),
            submission_deadline_has_time: true,
            audience: audienceOf("umum"),
            mode: "individual",
            min_team_size: null,
            max_team_size: null,
            fee_state: "stated",
            minimum_participant_entries: 2,
            result_announcement_at: isoAfter(R, 8 * DAY_MS),
            description: "Deskripsi lama",
          }),
        );
        await insertRow(tx, "competition_category_fee_waves", {
          category_id: staleCabang.id,
          position: 0,
          amount: 30000,
          ends_on: null,
        });
        await insertRow(tx, "competition_category_topics", {
          category_id: staleCabang.id,
          topic: "essay",
          position: 0,
        });

        const competitionF = await insertRow(
          tx,
          "competitions",
          hostedCompetition(institutionId, {
            status: "draft",
            fee_amount: null,
            mode: "individual",
            min_team_size: 1,
            max_team_size: 1,
          }),
        );
        const cabangG = await insertRow(
          tx,
          "competition_categories",
          categoryRow(competitionF.id, 0, { fee_state: "stated" }),
        );
        await insertRow(tx, "competition_category_fee_waves", {
          category_id: cabangG.id,
          position: 0,
          amount: 20000,
          ends_on: null,
        });

        await runContractBackfill(tx);

        const afterFirstRunH = await cabangSnapshotOf(tx, competitionH.id);
        const afterFirstRunF = await cabangSnapshotOf(tx, competitionF.id);

        await runContractBackfill(tx);

        const afterSecondRunH = await cabangSnapshotOf(tx, competitionH.id);
        const afterSecondRunF = await cabangSnapshotOf(tx, competitionF.id);

        expect(afterFirstRunH.cabang).toHaveLength(1);
        expect(afterFirstRunH.cabang[0]).toMatchObject({
          id: staleCabang.id,
          position: 0,
          title: "Olimpiade Sains",
          registration_end_at_ms: R.getTime(),
          registration_end_has_time: true,
          submission_deadline_at_ms: R.getTime() + 7 * DAY_MS,
          submission_deadline_has_time: true,
          audience: "{sma_smk}",
          mode: "team",
          min_team_size: 2,
          max_team_size: 3,
          fee_state: "stated",
          fee_basis: null,
          minimum_participant_entries: 5,
          participation_confirmed_at_ms: null,
          cancelled_at_ms: null,
          cancellation_reason: null,
          result_announcement_at_ms: R.getTime() + 9 * DAY_MS,
          description: "Deskripsi lama",
        });
        expect(afterFirstRunH.waves).toEqual([{ position: 0, amount: 50000, ends_on: null }]);
        expect(afterFirstRunH.topics).toEqual([
          { topic: "essay", position: 0 },
          { topic: "debate", position: 1 },
        ]);
        expect(afterFirstRunF.cabang).toHaveLength(1);
        expect(afterFirstRunF.cabang[0]).toMatchObject({
          id: cabangG.id,
          fee_state: "free",
          mode: "individual",
          min_team_size: null,
          max_team_size: null,
        });
        expect(afterFirstRunF.waves).toEqual([]);

        expect(afterSecondRunH).toEqual(afterFirstRunH);
        expect(afterSecondRunF).toEqual(afterFirstRunF);
      });
    });

    it("N6 the contract backfill gives a hosted competition with no cabang one and attaches its rows", async () => {
      await inDdlRollback(async (tx) => {
        await allowRowsWithNoCabang(tx);
        const institutionId = await plantInstitution(tx);
        const captainId = await plantUser(tx);
        const memberId = await plantUser(tx);
        const individualId = await plantUser(tx);
        const feeRuleId = await plantFeeRule(tx);
        const competition = await insertRow(
          tx,
          "competitions",
          hostedCompetition(institutionId, { title: "Lomba Tanpa Cabang" }),
        );
        const team = await insertRow(tx, "teams", teamRow(competition.id, captainId, null));
        for (const studentId of [captainId, memberId]) {
          await insertRow(
            tx,
            "competition_registrations",
            teamRegistrationRow(competition.id, studentId, team.id, null),
          );
        }
        await insertRow(
          tx,
          "competition_registrations",
          individualRegistrationRow(competition.id, individualId, null),
        );
        await insertRow(tx, "competition_prizes", prizeRow(competition.id, null));
        await insertRow(
          tx,
          "finance_fee_disclosure_acknowledgements",
          acknowledgementRow(competition.id, { institutionId, userId: captainId, feeRuleId }, null),
        );

        await runContractBackfill(tx);

        const cabang = await cabangOf(tx, competition.id);
        const cabangId = cabang[0]!.id;
        const teamCabang = await categoryIdsOf(tx, "teams", competition.id);
        const registrationCabang = await categoryIdsOf(
          tx,
          "competition_registrations",
          competition.id,
        );
        const prizeCabang = await categoryIdsOf(tx, "competition_prizes", competition.id);
        const acknowledgementCabang = await categoryIdsOf(
          tx,
          "finance_fee_disclosure_acknowledgements",
          competition.id,
        );

        expect(cabang).toHaveLength(1);
        expect(cabang[0]).toMatchObject({ position: 0, title: "Lomba Tanpa Cabang" });
        expect(teamCabang).toEqual([cabangId]);
        expect(registrationCabang).toEqual([cabangId, cabangId, cabangId]);
        expect(prizeCabang).toEqual([cabangId]);
        expect(acknowledgementCabang).toEqual([cabangId]);
      });
    });

    it("N7 the contract backfill attaches nothing to a competition holding two cabang, and refuses while such a row remains", async () => {
      await inDdlRollback(async (tx) => {
        await allowRowsWithNoCabang(tx);
        const institutionId = await plantInstitution(tx);
        const captainId = await plantUser(tx);
        const feeRuleId = await plantFeeRule(tx);
        const owner = { institutionId, userId: captainId, feeRuleId };
        const competitionM = await insertRow(tx, "competitions", hostedCompetition(institutionId));
        await insertRow(tx, "competition_categories", categoryRow(competitionM.id, 0));
        await insertRow(tx, "competition_categories", categoryRow(competitionM.id, 1));
        await insertRow(tx, "teams", teamRow(competitionM.id, captainId, null));
        await insertRow(tx, "competition_prizes", prizeRow(competitionM.id, null));
        await insertRow(
          tx,
          "finance_fee_disclosure_acknowledgements",
          acknowledgementRow(competitionM.id, owner, null),
        );
        const competitionE = await insertRow(tx, "competitions", hostedCompetition(institutionId));
        const cabangE = await insertRow(
          tx,
          "competition_categories",
          categoryRow(competitionE.id, 0),
        );
        await insertRow(tx, "teams", teamRow(competitionE.id, captainId, null));
        await insertRow(tx, "competition_prizes", prizeRow(competitionE.id, null));
        await insertRow(
          tx,
          "finance_fee_disclosure_acknowledgements",
          acknowledgementRow(competitionE.id, owner, null),
        );

        const statements = contractBackfillStatements();
        await runStatements(tx, statements.slice(0, -1));

        const attached = async (competitionId: unknown) => ({
          teams: await categoryIdsOf(tx, "teams", competitionId),
          prizes: await categoryIdsOf(tx, "competition_prizes", competitionId),
          acknowledgements: await categoryIdsOf(
            tx,
            "finance_fee_disclosure_acknowledgements",
            competitionId,
          ),
        });
        const rowsOfM = await attached(competitionM.id);
        const rowsOfE = await attached(competitionE.id);
        const countRefusal = await refusalOf(tx, (nested) =>
          nested.execute(sql.raw(statements.at(-1)!)),
        );

        expect(rowsOfM).toEqual({ teams: [null], prizes: [null], acknowledgements: [null] });
        expect(rowsOfE).toEqual({
          teams: [cabangE.id],
          prizes: [cabangE.id],
          acknowledgements: [cabangE.id],
        });
        expect(countRefusal.code).toBe("P0001");
        expect(countRefusal.message).toBe(NO_CABANG_MESSAGE);
      });
    });

    it("N8 a candidate holding a row with no cabang and a row in the single cabang makes the contract backfill refuse", async () => {
      await inDdlRollback(async (tx) => {
        await allowRowsWithNoCabang(tx);
        const institutionId = await plantInstitution(tx);
        const userId = await plantUser(tx);
        const { competition, cabang } = await plantHostedWithCabang(tx, institutionId);
        await insertRow(tx, "competition_registrations", {
          ...individualRegistrationRow(competition.id, userId, cabang.id),
          status: "confirmed",
        });
        await insertRow(tx, "competition_registrations", {
          ...individualRegistrationRow(competition.id, userId, null),
          status: "confirmed",
        });

        const refusal = await refusalOf(tx, runContractBackfill);

        expect(refusal.code).toBe("23505");
        expect(refusal.constraint).toBe(
          "competition_registrations_student_category_active_unique_idx",
        );
      });
    });

    it("N9 the contract backfill leaves no deferred cabang check pending", async () => {
      const addProbeCheck = (tx: Tx) =>
        tx.execute(
          sql`alter table competition_categories add constraint n9_probe_chk check (true)`,
        );

      await inDdlRollback(async (tx) => {
        const institutionId = await plantInstitution(tx);
        await plantHostedWithCabang(tx, institutionId);

        await runContractBackfill(tx);
        await addProbeCheck(tx);
      });

      // Control: the same run without its first statement leaves the events pending, and Postgres
      // refuses the alter.
      await inDdlRollback(async (tx) => {
        const institutionId = await plantInstitution(tx);
        await plantHostedWithCabang(tx, institutionId);

        await runStatements(tx, contractBackfillStatements().slice(1));
        const refusal = await refusalOf(tx, addProbeCheck);

        expect(refusal.code).toBe("55006");
      });
    });
  });
});
