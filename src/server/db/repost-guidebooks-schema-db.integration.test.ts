// @vitest-environment node
//
// The guidebook list of a repost, the text on how to register of a cabang and what the two count for
// in the completeness check of a published repost, against a real Postgres. Each case runs inside a
// transaction that is always rolled back, on the DDL connection, and a refusal runs in a nested
// transaction so the outer one stays usable for the next statement. The database is the guard here,
// so the writes are direct, except in the one case that saves and publishes through the services.
//
// A rolled-back transaction never fires a deferred trigger, so a case about the completeness check
// sets the constraints immediate after its writes.

import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { SQL, TransactionRollbackError, sql } from "drizzle-orm";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import {
  findPostgresDriverError,
  type PostgresDriverError,
} from "@/server/db/postgres-driver-error";
import { parseRepostInput } from "@/server/reposts/repost-fields";
import {
  createStaffRepostDraft,
  publishStaffRepost,
  updateRepost,
} from "@/server/reposts/repost-staff-service";
import { TEST_DDL_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const client = TEST_DDL_DATABASE_URL ? postgres(TEST_DDL_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<NonNullable<typeof db>["transaction"]>[0]>[0];
type Row = Record<string, unknown>;

const inRollback = async (body: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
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
const FOREIGN_KEY_VIOLATION = "23503";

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

/** Writes and then runs the deferred checks, as the commit of those writes would. */
const writeAndCheck = async (tx: Tx, writes: (tx: Tx) => Promise<unknown>): Promise<void> => {
  await tx.execute(sql`set constraints all deferred`);
  await writes(tx);
  await tx.execute(sql`set constraints all immediate`);
};

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}_${seq++}`;

const CLOSE_AT = "2027-01-31T16:59:00.000Z";
const MARKED_AT = "2026-12-20T00:00:00.000Z";
const HOW_TO_REGISTER = "Daftar di stan panitia.";

const plantInstitution = async (tx: Tx): Promise<string> => {
  const suffix = uniqueSuffix();
  const row = await insertRow(tx, "institutions", {
    slug: `guidebooks-${suffix}`,
    institution_type: "company",
    display_name: `Guidebooks ${suffix}`,
  });
  return String(row.id);
};

const hostedCompetition = (institutionId: string): Row => ({
  institution_id: institutionId,
  slug: `hosted-${uniqueSuffix()}`,
  title: "Lomba Hosted",
  status: "draft",
});

const draftRepost = (institutionId: string, extra: Row = {}): Row => ({
  institution_id: institutionId,
  slug: `repost-${uniqueSuffix()}`,
  title: "Lomba Repost",
  status: "draft",
  channel: "staff_repost",
  ...extra,
});

const uniqueLink = (): { url: string; key: string } => {
  const suffix = uniqueSuffix();
  return { url: `https://example.test/${suffix}`, key: `example.test/${suffix}` };
};

const publishedRepost = (institutionId: string, extra: Row = {}): Row => {
  const post = uniqueLink();
  const registration = uniqueLink();
  return draftRepost(institutionId, {
    status: "published",
    organizer_display_name: "Penyelenggara Contoh",
    source_platform: "instagram",
    source_account: "@penyelenggara",
    source_taken_on: "2026-12-01",
    original_post_url: post.url,
    original_post_url_key: post.key,
    registration_url: registration.url,
    registration_url_key: registration.key,
    registration_end_at: CLOSE_AT,
    registration_end_has_time: true,
    ...extra,
  });
};

// The sign-up link of this repost row counts for no cabang.
const publishedMovedRepost = (institutionId: string): Row =>
  publishedRepost(institutionId, {
    cabang_fields_moved_at: MARKED_AT,
    registration_url_key: null,
  });

const cabangRow = (competitionId: unknown, position: number, extra: Row = {}): Row => ({
  competition_id: competitionId,
  position,
  title: `Cabang ${position}`,
  ...extra,
});

// Complete in every way but a way to register.
const completeCabangRow = (competitionId: unknown, position: number, extra: Row = {}): Row =>
  cabangRow(competitionId, position, {
    registration_end_at: CLOSE_AT,
    registration_end_has_time: true,
    audience_not_stated: true,
    topics_not_stated: true,
    fee_state: "free",
    ...extra,
  });

const guidebookFileRow = (competitionId: unknown): Row => ({
  competition_id: competitionId,
  r2_key: `repost-guidebooks/${String(competitionId)}/${uniqueSuffix()}.pdf`,
  file_name: "panduan.pdf",
  content_type: "application/pdf",
  byte_size: 1024,
});

const guidebookRow = (competitionId: unknown, position: number, extra: Row = {}): Row => ({
  competition_id: competitionId,
  position,
  name: `Panduan ${position}`,
  ...extra,
});

const readRepost = async (tx: Tx, competitionId: unknown): Promise<Row> => {
  const rows = await rowsOf(tx, sql`select * from competitions where id = ${competitionId}`);
  return rows[0]!;
};

const freshPart = (): string => randomUUID().slice(0, 8);

const DAY_MS = 24 * 60 * 60 * 1000;

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const completeFields = (suffix: string) => ({
  title: `Lomba Desain Poster ${suffix}`,
  organizerDisplayName: "Himpunan Contoh",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunancontoh",
  originalPostUrl: `https://instagram.com/p/${suffix}`,
  categories: [
    {
      title: "Cabang Poster",
      registrationUrl: `https://lomba.example/daftar/${suffix}`,
      location: "online",
      registrationEnd: { date: futureDate(20), time: null },
      audience: ["umum"],
      mode: "individual",
      feeState: "free",
      topics: ["design", "digital_art"],
    },
  ],
});

const seedStaff = async (tx: Tx): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `ops_repost_${suffix}@example.test`,
      username: `ops_repost_${suffix}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

describe.skipIf(skipWithoutDatabase)("repost guidebooks schema", () => {
  it("a guidebook is a link or a file, never both and never neither", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const file = await insertRow(tx, "repost_guidebook_files", guidebookFileRow(repost.id));
      const link = uniqueLink();
      const refusedCases: { label: string; extra: Row; constraint: string }[] = [
        {
          label: "a link and a file",
          extra: { url: link.url, file_id: file.id },
          constraint: "repost_guidebooks_link_or_file_chk",
        },
        {
          label: "neither a link nor a file",
          extra: {},
          constraint: "repost_guidebooks_link_or_file_chk",
        },
        {
          label: "a link of spaces",
          extra: { url: "   " },
          constraint: "repost_guidebooks_url_not_blank_chk",
        },
      ];

      for (const { label, extra, constraint } of refusedCases) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "repost_guidebooks", guidebookRow(repost.id, 0, extra)),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, label).toBe(constraint);
      }

      const linked = await insertRow(
        tx,
        "repost_guidebooks",
        guidebookRow(repost.id, 0, { url: link.url }),
      );
      const filed = await insertRow(
        tx,
        "repost_guidebooks",
        guidebookRow(repost.id, 1, { file_id: file.id }),
      );

      expect(linked.url).toBe(link.url);
      expect(filed.file_id).toBe(file.id);
    });
  });

  it("a guidebook has a name of 1 to 80 characters", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const { url } = uniqueLink();
      const refusedCases: { label: string; name: string }[] = [
        { label: "a name of spaces", name: "   " },
        { label: "a name of 81 characters", name: "x".repeat(81) },
      ];

      for (const { label, name } of refusedCases) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "repost_guidebooks", guidebookRow(repost.id, 0, { name, url })),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, label).toBe("repost_guidebooks_name_chk");
      }

      const atLimit = await insertRow(
        tx,
        "repost_guidebooks",
        guidebookRow(repost.id, 0, { name: "x".repeat(80), url }),
      );

      expect(String(atLimit.name)).toHaveLength(80);
    });
  });

  it("a guidebook never names the file of another repost, and a file is named once", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const other = await insertRow(tx, "competitions", draftRepost(institutionId));
      const ownFile = await insertRow(tx, "repost_guidebook_files", guidebookFileRow(repost.id));
      const otherFile = await insertRow(tx, "repost_guidebook_files", guidebookFileRow(other.id));

      const foreign = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "repost_guidebooks",
          guidebookRow(repost.id, 0, { file_id: otherFile.id }),
        ),
      );
      await insertRow(tx, "repost_guidebooks", guidebookRow(repost.id, 0, { file_id: ownFile.id }));
      const second = await refusalOf(tx, (nested) =>
        insertRow(nested, "repost_guidebooks", guidebookRow(repost.id, 1, { file_id: ownFile.id })),
      );

      expect(foreign.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(foreign.constraint).toBe("repost_guidebooks_file_fk");
      expect(second.code).toBe(UNIQUE_VIOLATION);
      expect(second.constraint).toBe("repost_guidebooks_file_id_unique_idx");
    });
  });

  it("a guidebook never sits on a hosted competition", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const { url } = uniqueLink();

      const refusal = await refusalOf(tx, (nested) =>
        insertRow(nested, "repost_guidebooks", guidebookRow(hosted.id, 0, { url })),
      );

      expect(refusal.code).toBe(CHECK_VIOLATION);
      expect(refusal.constraint).toBe("repost_guidebooks_requires_repost");
    });
  });

  it("a guidebook file that the list names cannot be deleted", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const file = await insertRow(tx, "repost_guidebook_files", guidebookFileRow(repost.id));
      await insertRow(tx, "repost_guidebooks", guidebookRow(repost.id, 0, { file_id: file.id }));

      const refusal = await refusalOf(tx, (nested) =>
        nested.execute(sql`delete from repost_guidebook_files where id = ${file.id}`),
      );

      expect(refusal.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(refusal.constraint).toBe("repost_guidebooks_file_fk");
    });
  });

  it("a cabang holds a text on how to register of 1 to 1000 characters", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const refusedCases: { label: string; text: string }[] = [
        { label: "a text of spaces", text: "   " },
        { label: "a text of 1001 characters", text: "x".repeat(1001) },
      ];

      for (const { label, text } of refusedCases) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(
            nested,
            "competition_categories",
            cabangRow(repost.id, 0, { registration_instructions: text }),
          ),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, label).toBe(
          "competition_categories_registration_instructions_chk",
        );
      }

      const atLimit = await insertRow(
        tx,
        "competition_categories",
        cabangRow(repost.id, 0, { registration_instructions: "x".repeat(1000) }),
      );

      expect(String(atLimit.registration_instructions)).toHaveLength(1000);
    });
  });

  it("a published repost passes with a text on how to register, or with a guidebook in its list", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const publishWith = (writer: Tx, cabang: Row[], guidebooks: Row[] = []): Promise<void> =>
        writeAndCheck(writer, async () => {
          const movedRepost = publishedMovedRepost(institutionId);
          const repost = await insertRow(writer, "competitions", movedRepost);
          for (const [position, extra] of cabang.entries()) {
            const row = completeCabangRow(repost.id, position, extra);
            await insertRow(writer, "competition_categories", row);
          }
          for (const [position, extra] of guidebooks.entries()) {
            const row = guidebookRow(repost.id, position, extra);
            await insertRow(writer, "repost_guidebooks", row);
          }
        });

      const refusal = await refusalOf(tx, (nested) => publishWith(nested, [{}]));

      expect(refusal.code).toBe(CHECK_VIOLATION);
      expect(refusal.message).toBe("repost_categories_invalid");
      expect(refusal.constraint).toBe("repost_categories_require_complete");
      await publishWith(tx, [{ registration_instructions: HOW_TO_REGISTER }]);
      await publishWith(tx, [{}, {}], [{ url: uniqueLink().url }]);
    });
  });

  it("removing the last guidebook of a repost that has no other way is refused", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const publishWithOneGuidebook = async (cabangExtra: Row): Promise<Row> => {
        let guidebook: Row | undefined;
        await writeAndCheck(tx, async () => {
          const movedRepost = publishedMovedRepost(institutionId);
          const repost = await insertRow(tx, "competitions", movedRepost);
          const cabang = completeCabangRow(repost.id, 0, cabangExtra);
          await insertRow(tx, "competition_categories", cabang);
          const listed = guidebookRow(repost.id, 0, { url: uniqueLink().url });
          guidebook = await insertRow(tx, "repost_guidebooks", listed);
        });
        return guidebook!;
      };
      const deleteGuidebook = (writer: Tx, id: unknown): Promise<void> =>
        writeAndCheck(writer, () =>
          writer.execute(sql`delete from repost_guidebooks where id = ${id}`),
        );

      const onlyWay = await publishWithOneGuidebook({});
      const besideText = await publishWithOneGuidebook({
        registration_instructions: HOW_TO_REGISTER,
      });
      const refusal = await refusalOf(tx, (nested) => deleteGuidebook(nested, onlyWay.id));
      await deleteGuidebook(tx, besideText.id);
      const left = await rowsOf(
        tx,
        sql`select id from repost_guidebooks where id = ${besideText.id}`,
      );

      expect(refusal.code).toBe(CHECK_VIOLATION);
      expect(refusal.constraint).toBe("repost_categories_require_complete");
      expect(left).toHaveLength(0);
    });
  });

  it("a competition with a guidebook in its list can be deleted", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", publishedRepost(institutionId));
      const file = await insertRow(tx, "repost_guidebook_files", guidebookFileRow(repost.id));
      await insertRow(tx, "competition_categories", completeCabangRow(repost.id, 0));
      await insertRow(tx, "repost_guidebooks", guidebookRow(repost.id, 0, { file_id: file.id }));

      await tx.execute(sql`delete from competitions where id = ${repost.id}`);
      await tx.execute(sql`set constraints all immediate`);

      const left = await rowsOf(
        tx,
        sql`select
              (select count(*) from competitions where id = ${repost.id})::int as competitions,
              (select count(*) from competition_categories where competition_id = ${repost.id})::int as cabang,
              (select count(*) from repost_guidebooks where competition_id = ${repost.id})::int as guidebooks,
              (select count(*) from repost_guidebook_files where competition_id = ${repost.id})::int as files`,
      );
      expect(left[0]).toEqual({ competitions: 0, cabang: 0, guidebooks: 0, files: 0 });
    });
  });

  it("the live save, publish and guidebook cleanup work as before", async () => {
    await inRollback(async (tx) => {
      const database = tx as unknown as Database;
      const staffId = await seedStaff(tx);
      const fields = completeFields(freshPart());
      const titleOnly = parseRepostInput({ title: fields.title });
      const completeInput = parseRepostInput(fields);
      const newTitle = parseRepostInput({ title: "Judul Baru" });

      const draft = await createStaffRepostDraft(staffId, titleOnly, database);
      await updateRepost(staffId, draft.id, completeInput, database);
      await publishStaffRepost(staffId, draft.id, database);
      await updateRepost(staffId, draft.id, newTitle, database);
      await tx.execute(sql`set constraints all immediate`);

      const stored = await readRepost(tx, draft.id);
      const listed = await rowsOf(
        tx,
        sql`select id from repost_guidebooks where competition_id = ${draft.id}`,
      );

      expect(stored.status).toBe("published");
      expect(listed).toHaveLength(0);
    });
  });
});
