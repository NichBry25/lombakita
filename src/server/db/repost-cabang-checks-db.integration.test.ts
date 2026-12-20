// @vitest-environment node
//
// The cabang, cabang topic, fee wave and repost image tables, the retired and relaxed checks on
// competitions, the hosted-only triggers and the reminder key, against a real Postgres. Each case
// runs inside a transaction that is always rolled back, and a refusal runs in a nested transaction
// so the outer one stays usable for the next statement. The database is the guard here, so the
// writes are direct and no service builds them.
//
// A control that drops a trigger needs the table owner, so it runs on the DDL connection in its own
// rolled-back transaction, with its own fixtures.

import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { SQL, TransactionRollbackError, sql } from "drizzle-orm";
import postgres from "postgres";
import { COMPETITION_TOPIC_VALUES } from "@/lib/competitions/topics";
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
    slug: `repost-cabang-${suffix}`,
    institution_type: "company",
    display_name: `Repost Cabang ${suffix}`,
  });
  return String(row.id);
};

const plantUser = async (tx: Tx): Promise<string> => {
  const id = randomUUID();
  await insertRow(tx, "users", {
    id,
    email: `repost-cabang-${id}@example.test`,
    username: `repost_cabang_${id.slice(0, 8)}`,
    candidate_verified_at: new Date().toISOString(),
  });
  return id;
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
    source_platform: "instagram",
    source_account: "@penyelenggara",
    source_taken_on: "2026-12-01",
    original_post_url: post.url,
    original_post_url_key: post.key,
    registration_url: registration.url,
    registration_url_key: registration.key,
    registration_end_at: "2027-01-31T16:59:00.000Z",
    registration_end_has_time: false,
    ...extra,
  });
};

const categoryRow = (competitionId: unknown, position: number, extra: Row = {}): Row => ({
  competition_id: competitionId,
  position,
  title: `Cabang ${position}`,
  ...extra,
});

const imageRow = (competitionId: unknown, key: string, position: number): Row => ({
  competition_id: competitionId,
  r2_key: key,
  position,
});

const audienceOf = (...values: string[]): SQL =>
  sql`${sql.raw(`ARRAY[${values.map((value) => `'${value}'`).join(", ")}]`)}::competition_audience[]`;

const selectColumnAsText = (column: string) => sql.raw(`${column}::text as ${column}`);

describe.skipIf(skipWithoutDatabase)("repost cabang checks", () => {
  it("a hosted competition holds a cabang and a repost holds a cabang and an image", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));

      const cabangOnHosted = await insertRow(
        tx,
        "competition_categories",
        categoryRow(hosted.id, 0),
      );
      const cabangOnRepost = await insertRow(
        tx,
        "competition_categories",
        categoryRow(repost.id, 0),
      );
      const imageOnRepost = await insertRow(
        tx,
        "competition_images",
        imageRow(repost.id, `repost-posters/${repost.id}/a.jpg`, 0),
      );

      expect(cabangOnHosted.competition_id).toBe(hosted.id);
      expect(cabangOnRepost.competition_id).toBe(repost.id);
      expect(imageOnRepost.competition_id).toBe(repost.id);
    });
  });

  it("a cabang never moves to another competition", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const first = await insertRow(tx, "competitions", draftRepost(institutionId));
      const second = await insertRow(tx, "competitions", draftRepost(institutionId));
      const cabang = await insertRow(tx, "competition_categories", categoryRow(first.id, 0));

      const moved = await refusalOf(tx, (nested) =>
        nested.execute(
          sql`update competition_categories set competition_id = ${second.id} where id = ${cabang.id}`,
        ),
      );
      await tx.execute(
        sql`update competition_categories set competition_id = ${first.id} where id = ${cabang.id}`,
      );
      const stillThere = await rowsOf(
        tx,
        sql`select competition_id from competition_categories where id = ${cabang.id}`,
      );

      expect(moved.code).toBe(CHECK_VIOLATION);
      expect(moved.message).toBe("category_competition_locked");
      expect(moved.constraint).toBe("competition_categories_competition_locked");
      expect(stillThere[0]!.competition_id).toBe(first.id);
    });
  });

  it("a cabang, its topics, its prices and the images stay within their limits", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const cabang = await insertRow(tx, "competition_categories", categoryRow(repost.id, 0));

      const lastCabang = await insertRow(tx, "competition_categories", categoryRow(repost.id, 19));
      const twentyFirstCabang = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_categories", categoryRow(repost.id, 20)),
      );
      const repeatedCabangPosition = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_categories", categoryRow(repost.id, 0)),
      );

      const fifthTopic = await insertRow(tx, "competition_category_topics", {
        category_id: cabang.id,
        topic: "quiz",
        position: 4,
      });
      const sixthTopic = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_category_topics", {
          category_id: cabang.id,
          topic: "film",
          position: 5,
        }),
      );

      const fifthWave = await insertRow(tx, "competition_category_fee_waves", {
        category_id: cabang.id,
        position: 4,
        amount: 25000,
        ends_on: "2027-01-05",
      });
      const sixthWave = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_category_fee_waves", {
          category_id: cabang.id,
          position: 5,
          amount: 30000,
          ends_on: "2027-01-06",
        }),
      );
      await insertRow(tx, "competition_category_fee_waves", {
        category_id: cabang.id,
        position: 0,
        amount: 50000,
        ends_on: null,
      });
      const secondOpenEndedWave = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_category_fee_waves", {
          category_id: cabang.id,
          position: 1,
          amount: 60000,
          ends_on: null,
        }),
      );

      const tenthImage = await insertRow(
        tx,
        "competition_images",
        imageRow(repost.id, `repost-posters/${repost.id}/9.jpg`, 9),
      );
      const eleventhImage = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competition_images",
          imageRow(repost.id, `repost-posters/${repost.id}/10.jpg`, 10),
        ),
      );

      const repeatedTopicPosition = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_category_topics", {
          category_id: cabang.id,
          topic: "film",
          position: 4,
        }),
      );
      const repeatedTopic = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_category_topics", {
          category_id: cabang.id,
          topic: "quiz",
          position: 3,
        }),
      );
      const repeatedWavePosition = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_category_fee_waves", {
          category_id: cabang.id,
          position: 4,
          amount: 20000,
          ends_on: "2027-01-04",
        }),
      );
      const repeatedImagePosition = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competition_images",
          imageRow(repost.id, `repost-posters/${repost.id}/other-9.jpg`, 9),
        ),
      );

      expect(Number(lastCabang.position)).toBe(19);
      expect(twentyFirstCabang.code).toBe(CHECK_VIOLATION);
      expect(twentyFirstCabang.constraint).toBe("competition_categories_position_chk");
      expect(repeatedCabangPosition.code).toBe(UNIQUE_VIOLATION);
      expect(repeatedCabangPosition.constraint).toBe(
        "competition_categories_competition_id_position_idx",
      );
      expect(Number(fifthTopic.position)).toBe(4);
      expect(sixthTopic.code).toBe(CHECK_VIOLATION);
      expect(sixthTopic.constraint).toBe("competition_category_topics_position_chk");
      expect(Number(fifthWave.position)).toBe(4);
      expect(sixthWave.code).toBe(CHECK_VIOLATION);
      expect(sixthWave.constraint).toBe("competition_category_fee_waves_position_chk");
      expect(secondOpenEndedWave.code).toBe(UNIQUE_VIOLATION);
      expect(secondOpenEndedWave.constraint).toBe(
        "competition_category_fee_waves_one_open_ended_idx",
      );
      expect(Number(tenthImage.position)).toBe(9);
      expect(eleventhImage.code).toBe(CHECK_VIOLATION);
      expect(eleventhImage.constraint).toBe("competition_images_position_chk");
      expect(repeatedTopicPosition.code).toBe(UNIQUE_VIOLATION);
      expect(repeatedTopicPosition.constraint).toBe(
        "competition_category_topics_category_id_position_idx",
      );
      expect(repeatedTopic.code).toBe(UNIQUE_VIOLATION);
      expect(repeatedTopic.constraint).toBe("competition_category_topics_category_id_topic_pk");
      expect(repeatedWavePosition.code).toBe(UNIQUE_VIOLATION);
      expect(repeatedWavePosition.constraint).toBe(
        "competition_category_fee_waves_category_id_position_pk",
      );
      expect(repeatedImagePosition.code).toBe(UNIQUE_VIOLATION);
      expect(repeatedImagePosition.constraint).toBe(
        "competition_images_competition_id_position_idx",
      );
    });
  });

  it("a cabang checks its own values", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const cabang = await insertRow(tx, "competition_categories", categoryRow(repost.id, 0));
      let nextPosition = 1;
      const refusedCases: { label: string; extra: Row; constraint: string }[] = [
        {
          label: "description of 501 characters",
          extra: { description: "x".repeat(501) },
          constraint: "competition_categories_description_length_chk",
        },
        {
          label: "min_team_size with mode individual",
          extra: { mode: "individual", min_team_size: 2 },
          constraint: "competition_categories_team_size_mode_chk",
        },
        {
          label: "min_team_size with no mode",
          extra: { min_team_size: 2 },
          constraint: "competition_categories_team_size_mode_chk",
        },
        {
          label: "min_team_size 0 with mode team",
          extra: { mode: "team", min_team_size: 0 },
          constraint: "competition_categories_min_team_size_chk",
        },
        {
          label: "max_team_size 2 with min_team_size 3",
          extra: { mode: "team", min_team_size: 3, max_team_size: 2 },
          constraint: "competition_categories_team_size_order_chk",
        },
        {
          label: "fee_basis per_team with fee_state free",
          extra: { fee_state: "free", fee_basis: "per_team" },
          constraint: "competition_categories_fee_basis_chk",
        },
        {
          label: "fee_basis per_team with fee_state NULL",
          extra: { fee_state: null, fee_basis: "per_team" },
          constraint: "competition_categories_fee_basis_chk",
        },
        {
          label: "prize_total_amount 0",
          extra: { prize_total_amount: 0 },
          constraint: "competition_categories_prize_total_amount_chk",
        },
        {
          label: "audience holding NULL",
          extra: { audience: sql`'{NULL}'::competition_audience[]` },
          constraint: "competition_categories_audience_chk",
        },
        {
          label: "prize_first_amount 0",
          extra: { prize_first_amount: 0 },
          constraint: "competition_categories_prize_first_amount_chk",
        },
        {
          label: "prize_first_amount above prize_total_amount",
          extra: { prize_first_amount: 2000000, prize_total_amount: 1000000 },
          constraint: "competition_categories_prize_first_within_total_chk",
        },
        {
          label: "empty audience",
          extra: { audience: sql`ARRAY[]::competition_audience[]` },
          constraint: "competition_categories_audience_chk",
        },
        {
          label: "registration_end_at without registration_end_has_time",
          extra: { registration_end_at: "2027-01-10T16:59:00.000Z" },
          constraint: "competition_categories_registration_end_pair_chk",
        },
        {
          label: "submission_deadline_at without submission_deadline_has_time",
          extra: { submission_deadline_at: "2027-01-20T16:59:00.000Z" },
          constraint: "competition_categories_submission_deadline_pair_chk",
        },
      ];

      for (const { label, extra, constraint } of refusedCases) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competition_categories", categoryRow(repost.id, nextPosition, extra)),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, label).toBe(constraint);
      }

      const atDescriptionLimit = await insertRow(
        tx,
        "competition_categories",
        categoryRow(repost.id, nextPosition++, { description: "x".repeat(500) }),
      );
      const statedWithoutBasis = await insertRow(
        tx,
        "competition_categories",
        categoryRow(repost.id, nextPosition++, { fee_state: "stated", fee_basis: null }),
      );
      const bothWithTeamSizes = await insertRow(
        tx,
        "competition_categories",
        categoryRow(repost.id, nextPosition++, {
          mode: "both",
          min_team_size: 2,
          max_team_size: 4,
        }),
      );
      const teamWithTeamSizes = await insertRow(
        tx,
        "competition_categories",
        categoryRow(repost.id, nextPosition++, {
          mode: "team",
          min_team_size: 3,
          max_team_size: 5,
        }),
      );
      const negativeWave = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_category_fee_waves", {
          category_id: cabang.id,
          position: 0,
          amount: -1,
          ends_on: null,
        }),
      );
      const freeWave = await insertRow(tx, "competition_category_fee_waves", {
        category_id: cabang.id,
        position: 0,
        amount: 0,
        ends_on: null,
      });

      expect(atDescriptionLimit.id).toBeDefined();
      expect(statedWithoutBasis.fee_state).toBe("stated");
      expect(statedWithoutBasis.fee_basis).toBeNull();
      expect(bothWithTeamSizes.mode).toBe("both");
      expect(Number(bothWithTeamSizes.min_team_size)).toBe(2);
      expect(Number(bothWithTeamSizes.max_team_size)).toBe(4);
      expect(teamWithTeamSizes.mode).toBe("team");
      expect(Number(teamWithTeamSizes.min_team_size)).toBe(3);
      expect(Number(teamWithTeamSizes.max_team_size)).toBe(5);
      expect(negativeWave.code).toBe(CHECK_VIOLATION);
      expect(negativeWave.constraint).toBe("competition_category_fee_waves_amount_chk");
      expect(Number(freeWave.amount)).toBe(0);
    });
  });

  it("an image key stays inside its own repost's poster folder", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const otherRepost = await insertRow(tx, "competitions", draftRepost(institutionId));

      const ownKey = await insertRow(
        tx,
        "competition_images",
        imageRow(repost.id, `repost-posters/${repost.id}/a.jpg`, 0),
      );
      const refusedKeys = [
        `repost-posters/${otherRepost.id}/a.jpg`,
        `cv/${repost.id}/a.pdf`,
        `repost-posters/${repost.id}`,
        `repost-posters/${repost.id}/../${otherRepost.id}/a.jpg`,
        `repost-posters/${repost.id}/../../resumes/u/cv.pdf`,
        `repost-posters/${repost.id}/`,
        `repost-posters/${repost.id}/.hidden`,
      ];
      for (const key of refusedKeys) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competition_images", imageRow(repost.id, key, 1)),
        );
        expect(refusal.code, key).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, key).toBe("competition_images_r2_key_prefix_chk");
      }
      const duplicateKey = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competition_images",
          imageRow(repost.id, `repost-posters/${repost.id}/a.jpg`, 1),
        ),
      );

      const keyWithNoFileEnding = `repost-posters/${repost.id}/${randomUUID()}`;
      const storedWithNoFileEnding = await insertRow(
        tx,
        "competition_images",
        imageRow(repost.id, keyWithNoFileEnding, 2),
      );

      expect(ownKey.r2_key).toBe(`repost-posters/${repost.id}/a.jpg`);
      expect(storedWithNoFileEnding.r2_key).toBe(keyWithNoFileEnding);
      expect(duplicateKey.code).toBe(UNIQUE_VIOLATION);
      expect(duplicateKey.constraint).toBe("competition_images_r2_key_unique_idx");
    });
  });

  it("a repost refuses Lomba-level topics and prizes", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const topicOn = (competitionId: unknown): Row => ({
        competition_id: competitionId,
        topic: "quiz",
        position: 0,
      });
      const prizeOn = (competitionId: unknown): Row => ({
        competition_id: competitionId,
        title: "Juara 1",
      });

      const topicOnRepost = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_topics", topicOn(repost.id)),
      );
      const prizeOnRepost = await refusalOf(tx, (nested) =>
        insertRow(nested, "competition_prizes", prizeOn(repost.id)),
      );
      const topicOnHosted = await insertRow(tx, "competition_topics", topicOn(hosted.id));
      const prizeOnHosted = await insertRow(tx, "competition_prizes", prizeOn(hosted.id));

      expect(topicOnRepost.code).toBe(CHECK_VIOLATION);
      expect(topicOnRepost.message).toBe("repost_not_hosted");
      expect(topicOnRepost.constraint).toBe("competition_topics_repost_not_hosted");
      expect(prizeOnRepost.code).toBe(CHECK_VIOLATION);
      expect(prizeOnRepost.message).toBe("repost_not_hosted");
      expect(prizeOnRepost.constraint).toBe("competition_prizes_repost_not_hosted");
      expect(topicOnHosted.competition_id).toBe(hosted.id);
      expect(prizeOnHosted.competition_id).toBe(hosted.id);
    });
  });

  it("a repost keeps the retired columns empty", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const retiredCases: { column: string; extra: Row }[] = [
        { column: "mode", extra: { mode: "individual" } },
        { column: "min_team_size", extra: { min_team_size: 2 } },
        { column: "max_team_size", extra: { max_team_size: 4 } },
        { column: "audience", extra: { audience: audienceOf("umum") } },
        { column: "poster_r2_key", extra: { poster_r2_key: "repost-posters/retired.jpg" } },
        { column: "repost_fee_state", extra: { repost_fee_state: "free" } },
        // The fee checks that predate the cabang model refuse these two columns alone as well, so
        // these two cases do not isolate the retired check.
        {
          column: "repost_fee_basis",
          extra: { repost_fee_state: "stated", repost_fee_basis: "per_person" },
        },
        {
          column: "repost_fee_amount",
          extra: { repost_fee_state: "stated", repost_fee_amount: 50000 },
        },
        { column: "prize_total_amount", extra: { prize_total_amount: 1000000 } },
      ];

      for (const { column, extra } of retiredCases) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competitions", draftRepost(institutionId, extra)),
        );
        expect(refusal.code, column).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, column).toBe("competitions_repost_cabang_columns_retired_chk");
      }

      const hostedWithTeamAndAudience = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, {
          mode: "team",
          min_team_size: 2,
          max_team_size: 4,
          audience: audienceOf("sd"),
        }),
      );
      const audienceRows = await rowsOf(
        tx,
        sql`select ${selectColumnAsText("audience")} from competitions where id = ${hostedWithTeamAndAudience.id}`,
      );

      expect(hostedWithTeamAndAudience.mode).toBe("team");
      expect(Number(hostedWithTeamAndAudience.min_team_size)).toBe(2);
      expect(Number(hostedWithTeamAndAudience.max_team_size)).toBe(4);
      expect(audienceRows[0]!.audience).toBe("{sd}");
    });
  });

  it("a published repost needs only the relaxed required list", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);

      const relaxed = await insertRow(
        tx,
        "competitions",
        publishedRepost(institutionId, { organizer_display_name: null, location: null }),
      );
      const requiredCases: { nulls: string[] }[] = [
        { nulls: ["source_platform"] },
        { nulls: ["source_account"] },
        { nulls: ["source_taken_on"] },
        { nulls: ["registration_url", "registration_url_key"] },
        { nulls: ["registration_end_at"] },
        { nulls: ["registration_end_has_time"] },
      ];
      for (const { nulls } of requiredCases) {
        const missing = Object.fromEntries(nulls.map((column) => [column, null]));
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competitions", publishedRepost(institutionId, missing)),
        );
        expect(refusal.code, nulls.join("+")).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, nulls.join("+")).toBe(
          "competitions_repost_published_required_chk",
        );
      }

      const blankOrganizer = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          publishedRepost(institutionId, { organizer_display_name: "  " }),
        ),
      );
      const onlineWithCity = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          publishedRepost(institutionId, { location: "online", location_city: "Semarang" }),
        ),
      );
      const draftWithCityAndNoLocation = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, { location: null, location_city: "Semarang" }),
      );
      const images = await rowsOf(
        tx,
        sql`select count(*)::int as count from competition_images where competition_id = ${relaxed.id}`,
      );

      expect(relaxed.status).toBe("published");
      expect(images[0]!.count).toBe(0);
      expect(blankOrganizer.code).toBe(CHECK_VIOLATION);
      expect(blankOrganizer.constraint).toBe("competitions_published_repost_not_blank_chk");
      expect(onlineWithCity.code).toBe(CHECK_VIOLATION);
      expect(onlineWithCity.constraint).toBe("competitions_repost_published_city_chk");
      expect(draftWithCityAndNoLocation.location_city).toBe("Semarang");
    });
  });

  it("the event-start check holds for hosted competitions only", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const closeAfterStart = {
        registration_end_at: "2027-02-01T16:59:00.000Z",
        event_start_at: "2027-01-15T00:00:00.000Z",
      };

      const repost = await insertRow(
        tx,
        "competitions",
        publishedRepost(institutionId, closeAfterStart),
      );
      const hosted = await refusalOf(tx, (nested) =>
        insertRow(nested, "competitions", hostedCompetition(institutionId, closeAfterStart)),
      );

      expect(repost.status).toBe("published");
      expect(hosted.code).toBe(CHECK_VIOLATION);
      expect(hosted.constraint).toBe("competitions_registration_end_before_event_start_chk");
    });
  });

  it("a reminder is sent once per listing, deadline kind, reminder kind and time", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const reminder = (extra: Row = {}): Row => ({
        competition_id: hosted.id,
        user_id: userId,
        reminder_kind: "three_days",
        close_at: "2027-01-31T16:59:00.000Z",
        sent_at: "2026-12-01T00:00:00.000Z",
        ...extra,
      });

      const withoutKind = await insertRow(tx, "saved_listing_reminders", reminder());
      const sameKeyAgain = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "saved_listing_reminders",
          reminder({ deadline_kind: "registration_close" }),
        ),
      );
      const otherDeadlineKind = await insertRow(
        tx,
        "saved_listing_reminders",
        reminder({ deadline_kind: "submission_deadline" }),
      );

      expect(withoutKind.deadline_kind).toBe("registration_close");
      expect(sameKeyAgain.code).toBe(UNIQUE_VIOLATION);
      expect(sameKeyAgain.constraint).toBe("saved_listing_reminders_pk");
      expect(otherDeadlineKind.deadline_kind).toBe("submission_deadline");
    });
  });

  it("TK and the new topics are stored on a hosted competition", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);

      const hosted = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, { audience: audienceOf("sd", "tk") }),
      );
      const audienceRows = await rowsOf(
        tx,
        sql`select ${selectColumnAsText("audience")} from competitions where id = ${hosted.id}`,
      );
      const topic = await insertRow(tx, "competition_topics", {
        competition_id: hosted.id,
        topic: "creative_writing",
        position: 0,
      });

      expect(audienceRows[0]!.audience).toBe("{sd,tk}");
      expect(topic.topic).toBe("creative_writing");
    });
  });

  it("a cabang marked audience-not-stated holds no audience, and both flags start false", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));

      const unmarked = await insertRow(tx, "competition_categories", categoryRow(repost.id, 0));
      const markedBesideAudience = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competition_categories",
          categoryRow(repost.id, 1, {
            audience_not_stated: true,
            audience: audienceOf("umum"),
          }),
        ),
      );
      const markedWithNoAudience = await insertRow(
        tx,
        "competition_categories",
        categoryRow(repost.id, 2, { audience_not_stated: true, topics_not_stated: true }),
      );

      expect(unmarked.audience_not_stated).toBe(false);
      expect(unmarked.topics_not_stated).toBe(false);
      expect(markedBesideAudience.code).toBe(CHECK_VIOLATION);
      expect(markedBesideAudience.constraint).toBe(
        "competition_categories_audience_not_stated_chk",
      );
      expect(markedWithNoAudience.audience).toBeNull();
      expect(markedWithNoAudience.audience_not_stated).toBe(true);
      expect(markedWithNoAudience.topics_not_stated).toBe(true);
    });
  });

  it("only a repost holds an awards date", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const awardingAt = "2027-02-01T17:00:00.000Z";

      const hosted = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          hostedCompetition(institutionId, { awarding_at: awardingAt }),
        ),
      );
      const repost = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, { awarding_at: awardingAt }),
      );

      expect(hosted.code).toBe(CHECK_VIOLATION);
      expect(hosted.constraint).toBe("competitions_awarding_repost_only_chk");
      expect(new Date(repost.awarding_at as string | Date).toISOString()).toBe(awardingAt);
    });
  });

  it("the topic enum of the database holds the 32 values in the order of COMPETITION_TOPIC_VALUES", async () => {
    await inRollback(async (tx) => {
      const rows = await rowsOf(
        tx,
        sql`select e.enumlabel as label
            from pg_enum e
            join pg_type t on t.oid = e.enumtypid
            where t.typname = 'competition_topic'
            order by e.enumsortorder`,
      );
      const labels = rows.map((row) => String(row.label));

      expect(labels).toEqual([...COMPETITION_TOPIC_VALUES]);
      expect(labels.indexOf("poster")).toBe(labels.indexOf("performing_arts") - 1);
      expect(labels.indexOf("health")).toBe(labels.indexOf("photography") - 1);
      expect(labels.indexOf("video")).toBe(labels.indexOf("presentation") - 1);
    });
  });
});
