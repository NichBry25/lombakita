// @vitest-environment node
//
// The repost values a cabang holds, the guidebook file table, the text prize rows of a repost and
// the completeness check of a published repost, against a real Postgres. Each case runs inside a
// transaction that is always rolled back, on the DDL connection, and a refusal runs in a nested
// transaction so the outer one stays usable for the next statement. The database is the guard here,
// so the writes are direct, except in the one case that saves and publishes through the services.
//
// A rolled-back transaction never fires a deferred trigger, so a case about the completeness check
// sets the constraints immediate after its writes.

import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { SQL, TransactionRollbackError, eq, sql } from "drizzle-orm";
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
import { plantUnmovedRepost } from "@/server/testing/repost-cabang-seed";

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

const updateRow = async (tx: Tx, table: string, id: unknown, changes: Row): Promise<Row> => {
  const assignments = sql.join(
    Object.entries(changes).map(([column, value]) => sql`${sql.identifier(column)} = ${value}`),
    sql`, `,
  );
  const rows = await rowsOf(
    tx,
    sql`update ${sql.identifier(table)} set ${assignments} where id = ${id} returning *`,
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

const plantInstitution = async (tx: Tx): Promise<string> => {
  const suffix = uniqueSuffix();
  const row = await insertRow(tx, "institutions", {
    slug: `cabang-fields-${suffix}`,
    institution_type: "company",
    display_name: `Cabang Fields ${suffix}`,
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

const cabangRow = (competitionId: unknown, position: number, extra: Row = {}): Row => ({
  competition_id: competitionId,
  position,
  title: `Cabang ${position}`,
  ...extra,
});

// Complete in every way but the links.
const completeCabangRow = (competitionId: unknown, position: number, extra: Row = {}): Row =>
  cabangRow(competitionId, position, {
    registration_end_at: CLOSE_AT,
    registration_end_has_time: true,
    audience_not_stated: true,
    topics_not_stated: true,
    fee_state: "free",
    ...extra,
  });

const guidebookFileRow = (competitionId: unknown, key?: string): Row => ({
  competition_id: competitionId,
  r2_key: key ?? `repost-guidebooks/${String(competitionId)}/${uniqueSuffix()}.pdf`,
  file_name: "panduan.pdf",
  content_type: "application/pdf",
  byte_size: 1024,
});

const readRepost = async (tx: Tx, competitionId: unknown): Promise<Row> => {
  const rows = await rowsOf(tx, sql`select * from competitions where id = ${competitionId}`);
  return rows[0]!;
};

const prizeOnCabang = (competitionId: unknown, categoryId: unknown, extra: Row = {}): Row => ({
  competition_id: competitionId,
  category_id: categoryId,
  title: "Juara 1",
  description: "Sertifikat dan uang pembinaan",
  ...extra,
});

const plantRepostCabang = async (tx: Tx): Promise<{ repost: Row; cabang: Row }> => {
  const institutionId = await plantInstitution(tx);
  const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
  const cabang = await insertRow(tx, "competition_categories", cabangRow(repost.id, 0));
  return { repost, cabang };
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
  registrationUrl: `https://lomba.example/daftar/${suffix}`,
  location: "online",
  categories: [
    {
      title: "Cabang Poster",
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

describe.skipIf(skipWithoutDatabase)("repost cabang fields schema", () => {
  it("a repost takes a text prize row of a cabang and refuses every other shape on insert", async () => {
    await inRollback(async (tx) => {
      const { repost, cabang } = await plantRepostCabang(tx);
      const institutionId = await plantInstitution(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const refusedCases: { label: string; extra: Row }[] = [
        { label: "category_id null", extra: { category_id: null } },
        { label: "cash_amount set", extra: { cash_amount: 100000 } },
        { label: "rank_label set", extra: { rank_label: "Juara 1" } },
        { label: "is_certificate true", extra: { is_certificate: true } },
        { label: "blank title", extra: { title: "  " } },
        { label: "title of 301 characters", extra: { title: "x".repeat(301) } },
        { label: "description null", extra: { description: null } },
        { label: "blank description", extra: { description: "  " } },
        { label: "description of 301 characters", extra: { description: "x".repeat(301) } },
      ];

      const accepted = await insertRow(
        tx,
        "competition_prizes",
        prizeOnCabang(repost.id, cabang.id, {
          title: "x".repeat(300),
          description: "y".repeat(300),
        }),
      );
      expect(accepted.category_id).toBe(cabang.id);

      for (const { label, extra } of refusedCases) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competition_prizes", prizeOnCabang(repost.id, cabang.id, extra)),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.message, label).toBe("repost_prize_invalid");
        expect(refusal.constraint, label).toBe("competition_prizes_repost_text_only");
      }

      const hostedPrize = await insertRow(tx, "competition_prizes", {
        competition_id: hosted.id,
        title: "Juara 1",
        cash_amount: 100000,
        rank_label: "Juara 1",
        is_certificate: true,
      });
      expect(hostedPrize.competition_id).toBe(hosted.id);
    });
  });

  it("a repost refuses a prize update that breaks the text row", async () => {
    await inRollback(async (tx) => {
      const { repost, cabang } = await plantRepostCabang(tx);
      const institutionId = await plantInstitution(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const stored = await insertRow(tx, "competition_prizes", prizeOnCabang(repost.id, cabang.id));
      const hostedPrize = await insertRow(tx, "competition_prizes", {
        competition_id: hosted.id,
        title: "Juara 1",
        cash_amount: 100000,
      });
      const refusedCases: { label: string; id: unknown; changes: Row }[] = [
        { label: "category_id null", id: stored.id, changes: { category_id: null } },
        { label: "cash_amount set", id: stored.id, changes: { cash_amount: 100000 } },
        { label: "rank_label set", id: stored.id, changes: { rank_label: "Juara 1" } },
        { label: "is_certificate true", id: stored.id, changes: { is_certificate: true } },
        { label: "blank title", id: stored.id, changes: { title: "  " } },
        { label: "description null", id: stored.id, changes: { description: null } },
        {
          label: "move of a hosted cash prize",
          id: hostedPrize.id,
          changes: { competition_id: repost.id },
        },
      ];

      for (const { label, id, changes } of refusedCases) {
        const refusal = await refusalOf(tx, (nested) =>
          updateRow(nested, "competition_prizes", id, changes),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.message, label).toBe("repost_prize_invalid");
        expect(refusal.constraint, label).toBe("competition_prizes_repost_text_only");
      }

      const renamed = await updateRow(tx, "competition_prizes", hostedPrize.id, {
        title: "Juara Utama",
      });
      expect(renamed.title).toBe("Juara Utama");
    });
  });

  it("a cabang holds its sign-up link and key both or neither, and a city only with offline or hybrid", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const first = await insertRow(tx, "competitions", draftRepost(institutionId));
      const second = await insertRow(tx, "competitions", draftRepost(institutionId));
      const link = uniqueLink();
      const refusedCases: { label: string; extra: Row; constraint: string }[] = [
        {
          label: "a link with no key",
          extra: { registration_url: link.url },
          constraint: "competition_categories_registration_url_pair_chk",
        },
        {
          label: "a key with no link",
          extra: { registration_url_key: link.key },
          constraint: "competition_categories_registration_url_pair_chk",
        },
        {
          label: "a city with online",
          extra: { location: "online", location_city: "Semarang" },
          constraint: "competition_categories_city_chk",
        },
        {
          label: "a city with no location",
          extra: { location_city: "Semarang" },
          constraint: "competition_categories_city_chk",
        },
      ];

      for (const { label, extra, constraint } of refusedCases) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competition_categories", cabangRow(first.id, 0, extra)),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, label).toBe(constraint);
      }

      const withLink = { registration_url: link.url, registration_url_key: link.key };
      const linked = await insertRow(
        tx,
        "competition_categories",
        cabangRow(first.id, 0, withLink),
      );
      const unlinked = await insertRow(tx, "competition_categories", cabangRow(first.id, 1));
      const offline = await insertRow(
        tx,
        "competition_categories",
        cabangRow(first.id, 2, { location: "offline", location_city: "Semarang" }),
      );
      const hybrid = await insertRow(
        tx,
        "competition_categories",
        cabangRow(first.id, 3, { location: "hybrid", location_city: "Semarang" }),
      );
      const sameKey = await insertRow(
        tx,
        "competition_categories",
        cabangRow(second.id, 0, withLink),
      );

      expect(linked.registration_url_key).toBe(link.key);
      expect(unlinked.registration_url).toBeNull();
      expect(unlinked.registration_url_key).toBeNull();
      expect(offline.location_city).toBe("Semarang");
      expect(hybrid.location_city).toBe("Semarang");
      expect(sameKey.registration_url_key).toBe(link.key);
    });
  });

  it("a cabang refuses the guidebook file of another competition", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const other = await insertRow(tx, "competitions", draftRepost(institutionId));
      const ownFile = await insertRow(tx, "repost_guidebook_files", guidebookFileRow(repost.id));
      const otherFile = await insertRow(tx, "repost_guidebook_files", guidebookFileRow(other.id));

      const refusal = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competition_categories",
          cabangRow(repost.id, 0, { guidebook_file_id: otherFile.id }),
        ),
      );
      const withOwnFile = await insertRow(
        tx,
        "competition_categories",
        cabangRow(repost.id, 0, { guidebook_file_id: ownFile.id }),
      );

      expect(refusal.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(refusal.constraint).toBe("competition_categories_guidebook_file_fk");
      expect(withOwnFile.guidebook_file_id).toBe(ownFile.id);
    });
  });

  it("a guidebook file key stays inside its own repost's guidebook folder", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const other = await insertRow(tx, "competitions", draftRepost(institutionId));
      const refusedKeys = [
        `repost-guidebooks/${String(other.id)}/a.pdf`,
        `repost-posters/${String(repost.id)}/a.pdf`,
        `repost-guidebooks/${String(repost.id)}/`,
        `repost-guidebooks/${String(repost.id)}/a/b.pdf`,
      ];

      for (const key of refusedKeys) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "repost_guidebook_files", guidebookFileRow(repost.id, key)),
        );
        expect(refusal.code, key).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, key).toBe("repost_guidebook_files_r2_key_prefix_chk");
      }

      const ownKey = `repost-guidebooks/${String(repost.id)}/a.pdf`;
      const stored = await insertRow(
        tx,
        "repost_guidebook_files",
        guidebookFileRow(repost.id, ownKey),
      );
      const duplicate = await refusalOf(tx, (nested) =>
        insertRow(nested, "repost_guidebook_files", guidebookFileRow(repost.id, ownKey)),
      );

      expect(stored.r2_key).toBe(ownKey);
      expect(duplicate.code).toBe(UNIQUE_VIOLATION);
      expect(duplicate.constraint).toBe("repost_guidebook_files_r2_key_unique_idx");
    });
  });

  it("a guidebook file never sits on a hosted competition", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));

      const refusal = await refusalOf(tx, (nested) =>
        insertRow(nested, "repost_guidebook_files", guidebookFileRow(hosted.id)),
      );

      expect(refusal.code).toBe(CHECK_VIOLATION);
      expect(refusal.message).toBe("hosted_not_repost");
      expect(refusal.constraint).toBe("repost_guidebook_files_requires_repost");
    });
  });

  it("a hosted competition refuses the cabang fields marker", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const marker = { cabang_fields_moved_at: MARKED_AT };

      const onInsert = await refusalOf(tx, (nested) =>
        insertRow(nested, "competitions", hostedCompetition(institutionId, marker)),
      );
      const onUpdate = await refusalOf(tx, (nested) =>
        updateRow(nested, "competitions", hosted.id, marker),
      );
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId, marker));

      expect(onInsert.code).toBe(CHECK_VIOLATION);
      expect(onInsert.constraint).toBe("competitions_hosted_no_repost_columns_chk");
      expect(onUpdate.code).toBe(CHECK_VIOLATION);
      expect(onUpdate.constraint).toBe("competitions_hosted_no_repost_columns_chk");
      expect(repost.cabang_fields_moved_at).not.toBeNull();
    });
  });

  it("a published repost needs an organiser name or a source account, and neither is blank", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const refusedCases: { label: string; extra: Row }[] = [
        { label: "both null", extra: { organizer_display_name: null, source_account: null } },
        { label: "blank account next to a name", extra: { source_account: "  " } },
        { label: "blank name next to an account", extra: { organizer_display_name: "  " } },
      ];

      const nameOnly = await insertRow(
        tx,
        "competitions",
        publishedRepost(institutionId, { source_account: null }),
      );
      const accountOnly = await insertRow(
        tx,
        "competitions",
        publishedRepost(institutionId, { organizer_display_name: null }),
      );
      expect(nameOnly.status).toBe("published");
      expect(accountOnly.status).toBe("published");

      for (const { label, extra } of refusedCases) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competitions", publishedRepost(institutionId, extra)),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, label).toBe("competitions_published_repost_not_blank_chk");
      }
    });
  });

  it("the required check of a published repost asks only for the close and its time flag", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const acceptedCases: { label: string; extra: Row }[] = [
        { label: "source_platform null", extra: { source_platform: null } },
        { label: "source_taken_on null", extra: { source_taken_on: null } },
        {
          label: "sign-up link and key null",
          extra: { registration_url: null, registration_url_key: null },
        },
        {
          label: "original post link and key null on an instagram source",
          extra: { original_post_url: null, original_post_url_key: null },
        },
      ];

      for (const { label, extra } of acceptedCases) {
        const row = await insertRow(tx, "competitions", publishedRepost(institutionId, extra));
        expect(row.status, label).toBe("published");
      }

      for (const column of ["registration_end_at", "registration_end_has_time"]) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competitions", publishedRepost(institutionId, { [column]: null })),
        );
        expect(refusal.code, column).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, column).toBe("competitions_repost_published_required_chk");
      }
    });
  });

  it("a repost link stands without its key only while the cabang fields marker is set", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const link = uniqueLink();

      const marked = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, {
          cabang_fields_moved_at: MARKED_AT,
          registration_url: link.url,
        }),
      );
      const keyWithNoLink = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          draftRepost(institutionId, {
            cabang_fields_moved_at: MARKED_AT,
            registration_url_key: link.key,
          }),
        ),
      );
      const unmarked = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          draftRepost(institutionId, { registration_url: link.url }),
        ),
      );

      expect(marked.registration_url).toBe(link.url);
      expect(marked.registration_url_key).toBeNull();
      expect(keyWithNoLink.code).toBe(CHECK_VIOLATION);
      expect(keyWithNoLink.constraint).toBe("competitions_registration_url_pair_chk");
      expect(unmarked.code).toBe(CHECK_VIOLATION);
      expect(unmarked.constraint).toBe("competitions_registration_url_pair_chk");
    });
  });

  it("a moved repost needs a sign-up link, a guidebook link or a guidebook file on every cabang", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const link = uniqueLink();
      const plantMovedRepost = (writer: Tx): Promise<Row> =>
        insertRow(
          writer,
          "competitions",
          publishedRepost(institutionId, {
            cabang_fields_moved_at: MARKED_AT,
            registration_url_key: null,
          }),
        );
      const publishWith = (writer: Tx, ...cabangExtras: Row[]): Promise<void> =>
        writeAndCheck(writer, async () => {
          const repost = await plantMovedRepost(writer);
          for (const [position, extra] of cabangExtras.entries()) {
            const row = completeCabangRow(repost.id, position, extra);
            await insertRow(writer, "competition_categories", row);
          }
        });
      const signUpLink = { registration_url: link.url, registration_url_key: link.key };
      const refusedCases: { label: string; cabang: Row[] }[] = [
        { label: "none of the three", cabang: [{}] },
        {
          label: "a sign-up link of spaces",
          cabang: [{ registration_url: "   ", registration_url_key: link.key }],
        },
        { label: "a guidebook link of spaces", cabang: [{ guidebook_url: "   " }] },
        { label: "a second cabang with none", cabang: [signUpLink, {}] },
      ];

      for (const { label, cabang } of refusedCases) {
        const refusal = await refusalOf(tx, (nested) => publishWith(nested, ...cabang));
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.message, label).toBe("repost_categories_invalid");
        expect(refusal.constraint, label).toBe("repost_categories_require_complete");
      }

      await publishWith(tx, signUpLink);
      await publishWith(tx, { guidebook_url: link.url });
      await writeAndCheck(tx, async () => {
        const repost = await plantMovedRepost(tx);
        const file = await insertRow(tx, "repost_guidebook_files", guidebookFileRow(repost.id));
        const row = completeCabangRow(repost.id, 0, { guidebook_file_id: file.id });
        await insertRow(tx, "competition_categories", row);
      });
    });
  });

  it("while the marker is null the sign-up link of the repost row serves every cabang", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const publishTwoCabang = (writer: Tx, extra: Row): Promise<void> =>
        writeAndCheck(writer, async () => {
          const repost = await insertRow(
            writer,
            "competitions",
            publishedRepost(institutionId, extra),
          );
          await insertRow(writer, "competition_categories", completeCabangRow(repost.id, 0));
          await insertRow(writer, "competition_categories", completeCabangRow(repost.id, 1));
        });

      await publishTwoCabang(tx, {});
      const refusal = await refusalOf(tx, (nested) =>
        publishTwoCabang(nested, { registration_url: null, registration_url_key: null }),
      );

      expect(refusal.code).toBe(CHECK_VIOLATION);
      expect(refusal.constraint).toBe("repost_categories_require_complete");
    });
  });

  it("a removed repost is not checked for completeness", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, {
          cabang_fields_moved_at: MARKED_AT,
          organizer_display_name: "Penyelenggara Contoh",
          registration_end_at: CLOSE_AT,
          registration_end_has_time: true,
        }),
      );
      await insertRow(tx, "competition_categories", completeCabangRow(repost.id, 0));

      await writeAndCheck(tx, () =>
        updateRow(tx, "competitions", repost.id, {
          status: "published",
          taken_down_at: MARKED_AT,
          taken_down_kind: "staff",
        }),
      );
      const restore = await refusalOf(tx, (nested) =>
        writeAndCheck(nested, () =>
          updateRow(nested, "competitions", repost.id, {
            taken_down_at: null,
            taken_down_kind: null,
          }),
        ),
      );

      expect(restore.code).toBe(CHECK_VIOLATION);
      expect(restore.constraint).toBe("repost_categories_require_complete");
    });
  });

  it("a sign-up key that appears on the repost row resets the cabang fields marker", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const link = uniqueLink();
      const marker = { cabang_fields_moved_at: MARKED_AT };
      const draft = await insertRow(tx, "competitions", draftRepost(institutionId, marker));

      const retitled = await updateRow(tx, "competitions", draft.id, { title: "Judul Baru" });
      const linked = await updateRow(tx, "competitions", draft.id, {
        registration_url: link.url,
        registration_url_key: link.key,
      });
      const first = uniqueLink();
      const keyed = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, {
          ...marker,
          registration_url: first.url,
          registration_url_key: first.key,
        }),
      );
      const rekeyed = await updateRow(tx, "competitions", keyed.id, {
        registration_url_key: uniqueLink().key,
      });

      expect(retitled.cabang_fields_moved_at).not.toBeNull();
      expect(linked.cabang_fields_moved_at).toBeNull();
      expect(rekeyed.cabang_fields_moved_at).not.toBeNull();
    });
  });

  it("a save of the live form on a moved repost puts its values back on the repost row", async () => {
    await inRollback(async (tx) => {
      const database = tx as unknown as Database;
      const staffId = await seedStaff(tx);
      const fields = completeFields(freshPart());
      const titleOnly = parseRepostInput({ title: fields.title });
      const completeInput = parseRepostInput(fields);
      const link = uniqueLink();

      const draft = await createStaffRepostDraft(staffId, titleOnly, database);
      await updateRepost(staffId, draft.id, completeInput, database);
      await publishStaffRepost(staffId, draft.id, database);

      const [cabang] = await tx
        .select()
        .from(schema.competitionCategories)
        .where(eq(schema.competitionCategories.competitionId, draft.id));
      await updateRow(tx, "competition_categories", cabang!.id, {
        registration_url: link.url,
        registration_url_key: link.key,
      });
      await updateRow(tx, "competitions", draft.id, {
        cabang_fields_moved_at: MARKED_AT,
        registration_url_key: null,
      });
      await tx.execute(sql`set constraints all immediate`);
      await tx.execute(sql`set constraints all deferred`);

      const moved = await readRepost(tx, draft.id);
      expect(moved.cabang_fields_moved_at).not.toBeNull();
      expect(moved.registration_url_key).toBeNull();

      await updateRepost(staffId, draft.id, completeInput, database);
      await tx.execute(sql`set constraints all immediate`);

      const stored = await readRepost(tx, draft.id);
      expect(stored.cabang_fields_moved_at).toBeNull();
      expect(stored.registration_url).toBe(fields.registrationUrl);
      expect(stored.registration_url_key).not.toBeNull();
    });
  });

  it("a seen post holds the not_lomba outcome and a permalink", async () => {
    await inRollback(async (tx) => {
      const seenPost = (extra: Row = {}): Row => ({
        post_id: `post-${uniqueSuffix()}`,
        account: "akunpromo",
        outcome: "not_lomba",
        ...extra,
      });
      const permalink = "https://www.instagram.com/p/contoh/";

      const without = await insertRow(tx, "instagram_seen_posts", seenPost());
      const withPermalink = await insertRow(tx, "instagram_seen_posts", seenPost({ permalink }));

      expect(without.outcome).toBe("not_lomba");
      expect(without.permalink).toBeNull();
      expect(withPermalink.permalink).toBe(permalink);
    });
  });

  it("a cabang holds a description of 2000 characters and not of 2001", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));

      const atLimit = await insertRow(
        tx,
        "competition_categories",
        cabangRow(repost.id, 0, { description: "x".repeat(2000) }),
      );
      const overLimit = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competition_categories",
          cabangRow(repost.id, 1, { description: "x".repeat(2001) }),
        ),
      );

      expect(String(atLimit.description)).toHaveLength(2000);
      expect(overLimit.code).toBe(CHECK_VIOLATION);
      expect(overLimit.constraint).toBe("competition_categories_description_length_chk");
    });
  });

  it("the new cabang columns and the marker start empty", async () => {
    await inRollback(async (tx) => {
      const { repost, cabang } = await plantRepostCabang(tx);
      const newColumns = [
        "registration_url",
        "registration_url_key",
        "guidebook_url",
        "guidebook_file_id",
        "registration_start_at",
        "event_start_at",
        "event_end_at",
        "location",
        "location_city",
      ];

      for (const column of newColumns) {
        expect(cabang[column], column).toBeNull();
      }
      expect(repost.cabang_fields_moved_at).toBeNull();
    });
  });

  it("a competition with an attached guidebook file can be deleted", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", publishedRepost(institutionId));
      const file = await insertRow(tx, "repost_guidebook_files", guidebookFileRow(repost.id));
      const row = completeCabangRow(repost.id, 0, { guidebook_file_id: file.id });
      await insertRow(tx, "competition_categories", row);

      await tx.execute(sql`delete from competitions where id = ${repost.id}`);
      await tx.execute(sql`set constraints all immediate`);

      const left = await rowsOf(
        tx,
        sql`select
              (select count(*) from competitions where id = ${repost.id})::int as competitions,
              (select count(*) from competition_categories where competition_id = ${repost.id})::int as cabang,
              (select count(*) from repost_guidebook_files where competition_id = ${repost.id})::int as files`,
      );
      expect(left[0]).toEqual({ competitions: 0, cabang: 0, files: 0 });
    });
  });

  it("a save of the title leaves an unmoved repost where its values are", async () => {
    await inRollback(async (tx) => {
      const database = tx as unknown as Database;
      const staffId = await seedStaff(tx);
      const { registrationUrl, location, categories, ...fields } = completeFields(freshPart());
      const titleOnly = parseRepostInput({ title: fields.title });
      const completeInput = parseRepostInput({
        ...fields,
        categories: categories.map((cabang) => ({ ...cabang, registrationUrl, location })),
      });
      const newTitle = parseRepostInput({ title: "Judul Baru" });

      const draft = await createStaffRepostDraft(staffId, titleOnly, database);
      await updateRepost(staffId, draft.id, completeInput, database);
      await publishStaffRepost(staffId, draft.id, database);
      await plantUnmovedRepost(database, draft.id, { registrationUrl, location: "online" });
      await updateRepost(staffId, draft.id, newTitle, database);
      await tx.execute(sql`set constraints all immediate`);

      const stored = await readRepost(tx, draft.id);
      const cabang = await tx
        .select()
        .from(schema.competitionCategories)
        .where(eq(schema.competitionCategories.competitionId, draft.id));

      expect(stored.status).toBe("published");
      expect(stored.cabang_fields_moved_at).toBeNull();
      expect(stored.registration_url).toBe(registrationUrl);
      expect(cabang).toHaveLength(1);
      expect(cabang[0]!.registrationUrl).toBeNull();
    });
  });
});
