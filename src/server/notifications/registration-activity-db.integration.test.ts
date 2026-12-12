// @vitest-environment node
//
// What the registration-activity migration adds, against a real Postgres: the notification's link to
// the recipient's registration, the seen marks, the paged dashboard read and the seen-mark write.
// Each case runs inside a transaction that is always rolled back, and a refusal or a write that may
// fail runs in a nested transaction so the outer one stays usable for the next statement. Rows are
// planted directly, with chosen times, and every link is written through the shared notification
// writers.

import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { SQL, TransactionRollbackError, sql } from "drizzle-orm";
import postgres from "postgres";
import type { Database as AppDatabase } from "@/server/db/client";
import {
  findPostgresDriverError,
  type PostgresDriverError,
} from "@/server/db/postgres-driver-error";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { listCandidateRegistrationsPage } from "@/server/candidate-registrations/candidate-registration-service";
import { markOwnRegistrationSeen } from "@/server/candidate-registrations/registration-seen-service";
import { writeRegistrationLinkedInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { writeNotification } from "@/server/notifications/notification-service";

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

const UNIQUE_VIOLATION = "23505";

const asAppDatabase = (tx: Tx): AppDatabase => tx as unknown as AppDatabase;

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
    slug: `activity-${uniqueSuffix()}`,
    institution_type: "company",
    display_name: `Activity ${uniqueSuffix()}`,
  });
  return String(row.id);
};

const plantUser = async (tx: Tx): Promise<string> => {
  const id = randomUUID();
  await insertRow(tx, "users", {
    id,
    email: `activity-${id}@example.test`,
    username: `activity_${id.slice(0, 8)}`,
    candidate_verified_at: new Date().toISOString(),
  });
  return id;
};

const plantCompetition = async (tx: Tx, institutionId: string): Promise<string> => {
  const row = await insertRow(tx, "competitions", {
    institution_id: institutionId,
    slug: `activity-${uniqueSuffix()}`,
    title: "Lomba Activity",
    status: "draft",
  });
  return String(row.id);
};

const plantCabang = async (tx: Tx, competitionId: string, extra: Row = {}): Promise<Row> =>
  insertRow(tx, "competition_categories", {
    competition_id: competitionId,
    position: 0,
    title: "Cabang Activity",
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
): Promise<string> => {
  const row = await insertRow(tx, "competition_registrations", {
    competition_id: cabang.competitionId,
    category_id: cabang.categoryId,
    student_id: userId,
    ...extra,
  });
  return String(row.id);
};

const plantNotice = async (
  tx: Tx,
  userId: string,
  type: string,
  registrationId: string,
  createdAt: string,
): Promise<void> => {
  await insertRow(tx, "notifications", {
    user_id: userId,
    type,
    title: `Notice ${type}`,
    body: "Isi",
    registration_id: registrationId,
    created_at: createdAt,
  });
};

const plantMark = async (
  tx: Tx,
  userId: string,
  registrationId: string,
  seenAt: string,
): Promise<void> => {
  await insertRow(tx, "registration_seen_marks", {
    user_id: userId,
    registration_id: registrationId,
    seen_at: seenAt,
  });
};

/** The registration a notice of this user and title points at, null when it points at none. */
const linkOfNotice = async (tx: Tx, userId: string, title: string): Promise<string | null> => {
  const rows = await rowsOf(
    tx,
    sql`select registration_id from notifications where user_id = ${userId} and title = ${title}`,
  );
  expect(rows).toHaveLength(1);
  return (rows[0]!.registration_id as string | null) ?? null;
};

const plantOwnedRegistration = async (tx: Tx, userId: string, extra: Row = {}): Promise<string> => {
  const cabang = await plantCompetitionWithCabang(tx);
  return plantRegistration(tx, cabang, userId, extra);
};

type SeenAtPosition = "at_transaction_start" | "one_day_later" | "elsewhere";

/** Where the mark sits against the transaction clock, which is what every write of it uses. */
const seenAtPositionOf = async (
  tx: Tx,
  userId: string,
  registrationId: string,
): Promise<SeenAtPosition> => {
  const rows = await rowsOf(
    tx,
    sql`select
        seen_at = now() as at_start,
        seen_at = now() + interval '1 day' as a_day_later
      from registration_seen_marks
      where user_id = ${userId} and registration_id = ${registrationId}`,
  );
  expect(rows).toHaveLength(1);
  if (rows[0]!.at_start) return "at_transaction_start";
  if (rows[0]!.a_day_later) return "one_day_later";
  return "elsewhere";
};

const dateOf = (iso: string): Date => new Date(iso);

describe.skipIf(skipWithoutDatabase)("registration activity, against a real Postgres", () => {
  it("the columns, keys and indexes after the migration", async () => {
    await inRollback(async (tx) => {
      const columns = await rowsOf(
        tx,
        sql`select table_name, column_name, data_type, is_nullable, column_default
          from information_schema.columns
          where (table_name = 'notifications' and column_name = 'registration_id')
            or table_name = 'registration_seen_marks'
          order by table_name, column_name`,
      );
      const columnFacts = columns.map(
        (column) =>
          `${column.table_name}.${column.column_name} ${column.data_type} ${column.is_nullable} ${column.column_default ?? "-"}`,
      );
      expect(columnFacts).toEqual([
        "notifications.registration_id text YES -",
        "registration_seen_marks.registration_id text NO -",
        "registration_seen_marks.seen_at timestamp with time zone NO now()",
        "registration_seen_marks.user_id text NO -",
      ]);

      const constraints = await rowsOf(
        tx,
        sql`select conname, confdeltype::text as delete_action, pg_get_constraintdef(oid) as definition
          from pg_constraint
          where conname in (
            'notifications_registration_id_competition_registrations_id_fk',
            'registration_seen_marks_user_id_users_id_fk',
            'registration_seen_marks_registration_id_fk',
            'registration_seen_marks_user_id_registration_id_pk'
          )
          order by conname`,
      );
      const constraintFacts = Object.fromEntries(
        constraints.map((constraint) => [
          String(constraint.conname),
          { deleteAction: constraint.delete_action, definition: String(constraint.definition) },
        ]),
      );
      expect(
        constraintFacts["notifications_registration_id_competition_registrations_id_fk"],
      ).toMatchObject({ deleteAction: "n" });
      expect(constraintFacts["registration_seen_marks_user_id_users_id_fk"]).toMatchObject({
        deleteAction: "c",
      });
      expect(constraintFacts["registration_seen_marks_registration_id_fk"]).toMatchObject({
        deleteAction: "c",
      });
      expect(
        constraintFacts["registration_seen_marks_user_id_registration_id_pk"]!.definition,
      ).toBe("PRIMARY KEY (user_id, registration_id)");

      const indexes = await rowsOf(
        tx,
        sql`select indexname, tablename, indexdef from pg_indexes
          where indexname in ('notifications_registration_id_idx', 'registration_seen_marks_registration_id_idx')
          order by indexname`,
      );
      expect(indexes.map((index) => [index.indexname, index.tablename])).toEqual([
        ["notifications_registration_id_idx", "notifications"],
        ["registration_seen_marks_registration_id_idx", "registration_seen_marks"],
      ]);
      for (const index of indexes) {
        expect(String(index.indexdef)).toContain("(registration_id)");
      }
    });
  });

  it("a notice links the row the job holds only when it is the recipient's", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const userA = await plantUser(tx);
      const userB = await plantUser(tx);
      const rA = await plantRegistration(tx, cabang, userA);
      const rB = await plantRegistration(tx, cabang, userB);
      const db = asAppDatabase(tx);

      await writeNotification(db, userA, "competition_cancelled", "Own row", "Isi", {
        kind: "registration",
        registrationId: rA,
      });
      await writeNotification(db, userA, "competition_cancelled", "Held row of another", "Isi", {
        kind: "registration",
        registrationId: rB,
      });
      await writeNotification(db, userA, "competition_cancelled", "Removed row", "Isi", {
        kind: "registration",
        registrationId: null,
      });

      expect(await linkOfNotice(tx, userA, "Own row")).toBe(rA);
      expect(await linkOfNotice(tx, userA, "Held row of another")).toBeNull();
      expect(await linkOfNotice(tx, userA, "Removed row")).toBeNull();
    });
  });

  it("a notice in a cabang links the recipient's row that is not cancelled, else the newest", async () => {
    await inRollback(async (tx) => {
      const k1 = await plantCompetitionWithCabang(tx);
      const k2Row = await plantCabang(tx, k1.competitionId, { position: 1, title: "Cabang K2" });
      const k2: PlantedCabang = { ...k1, categoryId: String(k2Row.id) };
      const userA = await plantUser(tx);
      const userB = await plantUser(tx);
      const userC = await plantUser(tx);

      const c1 = await plantRegistration(tx, k1, userA, {
        status: "cancelled",
        cancelled_at: "2026-01-02T00:00:00Z",
        registered_at: "2026-01-01T00:00:00Z",
      });
      const l1 = await plantRegistration(tx, k1, userA, { registered_at: "2025-12-01T00:00:00Z" });
      const b1 = await plantRegistration(tx, k1, userB, { registered_at: "2026-02-01T00:00:00Z" });
      await plantRegistration(tx, k2, userA);
      const db = asAppDatabase(tx);
      const linkViaB1 = { kind: "same_cabang_as_registration", registrationId: b1 } as const;

      await writeNotification(db, userA, "result_published", "First", "Isi", linkViaB1);
      expect(await linkOfNotice(tx, userA, "First")).toBe(l1);

      await tx.execute(
        sql`update competition_registrations set status = 'cancelled', cancelled_at = now() where id = ${l1}`,
      );
      await writeNotification(db, userA, "result_published", "Second", "Isi", linkViaB1);
      expect(await linkOfNotice(tx, userA, "Second")).toBe(c1);

      await writeNotification(db, userC, "result_published", "Third", "Isi", linkViaB1);
      expect(await linkOfNotice(tx, userC, "Third")).toBeNull();

      await writeNotification(db, userA, "result_published", "Fourth", "Isi", {
        kind: "same_cabang_as_registration",
        registrationId: randomUUID(),
      });
      expect(await linkOfNotice(tx, userA, "Fourth")).toBeNull();
    });
  });

  it("a notice through a document request links the recipient's row in the request's cabang", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const userA = await plantUser(tx);
      const userB = await plantUser(tx);
      const l1 = await plantRegistration(tx, cabang, userA);
      const b1 = await plantRegistration(tx, cabang, userB);
      const request = await insertRow(tx, "competition_document_requests", {
        registration_id: b1,
        title: "KTP",
        due_at: "2026-12-20T10:00:00Z",
      });
      const db = asAppDatabase(tx);

      await writeNotification(db, userA, "registration_document_requested", "Known", "Isi", {
        kind: "same_cabang_as_document_request",
        requestId: String(request.id),
      });
      await writeNotification(db, userA, "registration_document_requested", "Unknown", "Isi", {
        kind: "same_cabang_as_document_request",
        requestId: randomUUID(),
      });

      expect(await linkOfNotice(tx, userA, "Known")).toBe(l1);
      expect(await linkOfNotice(tx, userA, "Unknown")).toBeNull();
    });
  });

  it("a notice whose registration is gone is still written, unlinked", async () => {
    await inRollback(async (tx) => {
      const userA = await plantUser(tx);

      let rejection: unknown = null;
      try {
        await tx.transaction(async (nested) =>
          writeRegistrationLinkedInboxNotificationSafely(
            asAppDatabase(nested as unknown as Tx),
            {
              userId: userA,
              type: "participant_removed",
              title: "Dihapus penyelenggara",
              body: "Isi",
              registrationLink: { kind: "registration", registrationId: randomUUID() },
            },
            { event: "test" },
          ),
        );
      } catch (error) {
        rejection = error;
      }

      expect(rejection).toBeNull();
      expect(await countRowsWhere(tx, "notifications", "user_id", userA)).toBe(1);
      expect(await linkOfNotice(tx, userA, "Dihapus penyelenggara")).toBeNull();
    });
  });

  it("deleting a registration sets its notices' link to null and removes its seen marks", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const userA = await plantUser(tx);
      const rA = await plantRegistration(tx, cabang, userA);
      await plantNotice(tx, userA, "result_published", rA, "2026-03-01T00:00:00Z");
      await plantMark(tx, userA, rA, "2026-03-02T00:00:00Z");

      await tx.execute(sql`delete from competition_registrations where id = ${rA}`);

      expect(await countRowsWhere(tx, "notifications", "user_id", userA)).toBe(1);
      expect(await linkOfNotice(tx, userA, "Notice result_published")).toBeNull();
      expect(await countRowsWhere(tx, "registration_seen_marks", "registration_id", rA)).toBe(0);
    });
  });

  it("deleting an account removes its seen marks", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const userA = await plantUser(tx);
      const userB = await plantUser(tx);
      const rB = await plantRegistration(tx, cabang, userB);
      await plantMark(tx, userA, rB, "2026-03-02T00:00:00Z");

      await tx.execute(sql`delete from users where id = ${userA}`);

      expect(await countRowsWhere(tx, "registration_seen_marks", "user_id", userA)).toBe(0);
      expect(await countRowsWhere(tx, "competition_registrations", "id", rB)).toBe(1);
    });
  });

  it("a seen mark is one per account and registration", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const userA = await plantUser(tx);
      const rA = await plantRegistration(tx, cabang, userA);
      await plantMark(tx, userA, rA, "2026-03-02T00:00:00Z");

      const refusal = await refusalOf(tx, (nested) =>
        plantMark(nested, userA, rA, "2026-03-03T00:00:00Z"),
      );

      expect(refusal).toEqual({
        code: UNIQUE_VIOLATION,
        constraint: "registration_seen_marks_user_id_registration_id_pk",
      });
    });
  });

  it("opening your own registration writes the mark and only moves it forward", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const userA = await plantUser(tx);
      const rA = await plantRegistration(tx, cabang, userA);
      const db = asAppDatabase(tx);

      await markOwnRegistrationSeen(rA, userA, db);
      expect(await countRowsWhere(tx, "registration_seen_marks", "user_id", userA)).toBe(1);
      expect(await seenAtPositionOf(tx, userA, rA)).toBe("at_transaction_start");

      await tx.execute(
        sql`update registration_seen_marks set seen_at = '2026-01-01T00:00:00Z' where user_id = ${userA}`,
      );
      expect(await seenAtPositionOf(tx, userA, rA)).toBe("elsewhere");
      await markOwnRegistrationSeen(rA, userA, db);
      expect(await seenAtPositionOf(tx, userA, rA)).toBe("at_transaction_start");

      await tx.execute(
        sql`update registration_seen_marks set seen_at = now() + interval '1 day' where user_id = ${userA}`,
      );
      await markOwnRegistrationSeen(rA, userA, db);
      expect(await seenAtPositionOf(tx, userA, rA)).toBe("one_day_later");
    });
  });

  it("opening a registration that is not yours writes nothing", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const userA = await plantUser(tx);
      const userB = await plantUser(tx);
      const rB = await plantRegistration(tx, cabang, userB);
      const db = asAppDatabase(tx);

      await markOwnRegistrationSeen(rB, userA, db);
      expect(await countRowsWhere(tx, "registration_seen_marks", "registration_id", rB)).toBe(0);
      expect(await countRowsWhere(tx, "registration_seen_marks", "user_id", userA)).toBe(0);

      await markOwnRegistrationSeen(randomUUID(), userA, db);
      expect(await countRowsWhere(tx, "registration_seen_marks", "user_id", userA)).toBe(0);
    });
  });

  describe("the dashboard read", () => {
    type PlantedDashboard = {
      userA: string;
      userB: string;
      r1: string;
      r2: string;
      r3: string;
      r4: string;
    };

    const plantDashboard = async (tx: Tx): Promise<PlantedDashboard> => {
      const userA = await plantUser(tx);
      const userB = await plantUser(tx);
      const r1 = await plantOwnedRegistration(tx, userA, { created_at: "2026-01-01T00:00:00Z" });
      const r2 = await plantOwnedRegistration(tx, userA, { created_at: "2026-01-03T00:00:00Z" });
      const r3 = await plantOwnedRegistration(tx, userA, { created_at: "2026-01-02T00:00:00Z" });
      const r4 = await plantOwnedRegistration(tx, userA, {
        status: "cancelled",
        cancelled_at: "2026-01-05T00:00:00Z",
        created_at: "2026-01-04T00:00:00Z",
      });
      const rOfB = await plantOwnedRegistration(tx, userB);
      await plantNotice(tx, userA, "result_published", r1, "2026-03-01T00:00:00Z");
      await plantNotice(tx, userA, "payment_outcome", r2, "2026-03-02T00:00:00Z");
      await plantMark(tx, userA, r2, "2026-03-03T00:00:00Z");
      await plantNotice(tx, userA, "competition_cancelled", r4, "2026-03-06T00:00:00Z");
      await plantNotice(tx, userB, "result_published", rOfB, "2026-03-07T00:00:00Z");
      return { userA, userB, r1, r2, r3, r4 };
    };

    it("lists your own registrations with their news, unseen first", async () => {
      await inRollback(async (tx) => {
        const { userA, r1, r2, r3, r4 } = await plantDashboard(tx);

        const page = await listCandidateRegistrationsPage(userA, 1, asAppDatabase(tx));

        expect(page.registrations.map((item) => item.id)).toEqual([r4, r1, r2, r3]);
        expect(page.registrations.map((item) => item.unseen)).toEqual([true, true, false, false]);
        expect(page.registrations.map((item) => item.newestActivity)).toEqual([
          { type: "competition_cancelled", createdAt: dateOf("2026-03-06T00:00:00Z") },
          { type: "result_published", createdAt: dateOf("2026-03-01T00:00:00Z") },
          { type: "payment_outcome", createdAt: dateOf("2026-03-02T00:00:00Z") },
          null,
        ]);
        for (const item of page.registrations) {
          expect(item.registrationType).toBe("individual");
          expect(item.teamId).toBeNull();
          expect(item.teamName).toBeNull();
          expect(item.teamStatus).toBeNull();
          expect(item.isCaptain).toBe(false);
        }
        expect(page.total).toBe(4);
        expect(page.unseenCount).toBe(2);
      });
    });

    it("another account's notice on your row leaves its news unchanged", async () => {
      await inRollback(async (tx) => {
        const { userA, userB, r1, r2, r3, r4 } = await plantDashboard(tx);
        await plantNotice(tx, userB, "result_published", r2, "2026-03-08T00:00:00Z");

        const page = await listCandidateRegistrationsPage(userA, 1, asAppDatabase(tx));

        const byId = new Map(page.registrations.map((item) => [item.id, item]));
        expect(page.registrations.map((item) => item.id)).toEqual([r4, r1, r2, r3]);
        expect(byId.get(r2)!.unseen).toBe(false);
        expect(byId.get(r2)!.newestActivity).toEqual({
          type: "payment_outcome",
          createdAt: dateOf("2026-03-02T00:00:00Z"),
        });
        expect(page.total).toBe(4);
        expect(page.unseenCount).toBe(2);
      });
    });

    it("a newer notice makes a seen row unseen again, and two notices count once", async () => {
      await inRollback(async (tx) => {
        const { userA, r1, r2, r3, r4 } = await plantDashboard(tx);
        await plantNotice(tx, userA, "registration_document_reviewed", r2, "2026-03-04T00:00:00Z");
        await plantNotice(tx, userA, "registration_document_requested", r1, "2026-03-05T00:00:00Z");

        const page = await listCandidateRegistrationsPage(userA, 1, asAppDatabase(tx));

        expect(page.registrations.map((item) => item.id)).toEqual([r4, r2, r1, r3]);
        expect(page.registrations.map((item) => item.unseen)).toEqual([true, true, true, false]);
        const byId = new Map(page.registrations.map((item) => [item.id, item]));
        expect(byId.get(r2)!.newestActivity).toEqual({
          type: "registration_document_reviewed",
          createdAt: dateOf("2026-03-04T00:00:00Z"),
        });
        expect(byId.get(r1)!.newestActivity).toEqual({
          type: "registration_document_requested",
          createdAt: dateOf("2026-03-05T00:00:00Z"),
        });
        expect(page.total).toBe(4);
        expect(page.unseenCount).toBe(3);
      });
    });

    it("pages at 10 with the total", async () => {
      await inRollback(async (tx) => {
        const userA = await plantUser(tx);
        const registrationIds: string[] = [];
        for (let day = 1; day <= 12; day++) {
          const createdAt = `2026-01-${String(day).padStart(2, "0")}T00:00:00Z`;
          registrationIds.push(await plantOwnedRegistration(tx, userA, { created_at: createdAt }));
        }
        await plantNotice(
          tx,
          userA,
          "result_published",
          registrationIds[0]!,
          "2026-03-01T00:00:00Z",
        );
        const db = asAppDatabase(tx);

        const first = await listCandidateRegistrationsPage(userA, 1, db);
        const second = await listCandidateRegistrationsPage(userA, 2, db);

        const newestFirst = [...registrationIds].reverse();
        expect(first.registrations.map((item) => item.id)).toEqual([
          registrationIds[0],
          ...newestFirst.slice(0, 9),
        ]);
        expect(second.registrations.map((item) => item.id)).toEqual([
          registrationIds[2],
          registrationIds[1],
        ]);
        expect([first.total, second.total]).toEqual([12, 12]);
        expect([first.unseenCount, second.unseenCount]).toEqual([1, 1]);
      });
    });

    it("a deleted competition leaves the list and both counts", async () => {
      await inRollback(async (tx) => {
        const userA = await plantUser(tx);
        const keptCabang = await plantCompetitionWithCabang(tx);
        const deletedCabang = await plantCompetitionWithCabang(tx);
        const kept = await plantRegistration(tx, keptCabang, userA);
        const deleted = await plantRegistration(tx, deletedCabang, userA);
        await plantNotice(tx, userA, "result_published", kept, "2026-03-01T00:00:00Z");
        await plantNotice(tx, userA, "result_published", deleted, "2026-03-02T00:00:00Z");
        await tx.execute(
          sql`update competitions set deleted_at = now() where id = ${deletedCabang.competitionId}`,
        );

        const page = await listCandidateRegistrationsPage(userA, 1, asAppDatabase(tx));

        expect(page.registrations.map((item) => item.id)).toEqual([kept]);
        expect(page.total).toBe(1);
        expect(page.unseenCount).toBe(1);
      });
    });

    it("a team registration carries its team and the captain flag", async () => {
      await inRollback(async (tx) => {
        const cabang = await plantCompetitionWithCabang(tx);
        const userA = await plantUser(tx);
        const team = await insertRow(tx, "teams", {
          competition_id: cabang.competitionId,
          category_id: cabang.categoryId,
          name: "Tim Uji",
          captain_id: userA,
        });
        const registrationId = await plantRegistration(tx, cabang, userA, {
          registration_type: "team",
          team_id: team.id,
        });

        const page = await listCandidateRegistrationsPage(userA, 1, asAppDatabase(tx));

        expect(page.registrations).toHaveLength(1);
        const [item] = page.registrations;
        expect(item).toMatchObject({
          id: registrationId,
          registrationType: "team",
          teamId: String(team.id),
          teamName: "Tim Uji",
          teamStatus: "forming",
          isCaptain: true,
        });
      });
    });
  });
});
