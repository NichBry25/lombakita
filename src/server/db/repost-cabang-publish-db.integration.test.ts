// @vitest-environment node
//
// The deferred check "a published repost's cabang are complete", across a real commit. The rolled-back
// file repost-cabang-checks-db.integration.test.ts never reaches a deferred trigger, so every case
// here COMMITS through the real client. Each case plants its own institution, and a finally block
// removes everything the case created and asserts what survived. The sweep at beforeAll removes what
// a killed run left behind. Every row this file creates hangs under an institution whose slug starts
// with MARKER.
//
// A refused case builds a committed draft repost, then publishes it inside a transaction that carries
// the one change under test. COMMIT is where the database refuses, so the refusal is read from the
// commit and the repost is read again afterwards.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { SQL, sql } from "drizzle-orm";
import postgres from "postgres";
import {
  findPostgresDriverError,
  type PostgresDriverError,
} from "@/server/db/postgres-driver-error";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const MARKER = "cabangpublish";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client) : null;

type Database = ReturnType<typeof drizzle>;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Row = Record<string, unknown>;

const database = (): Database => {
  if (!db) throw new Error("no database");
  return db;
};

const CHECK_VIOLATION = "23514";

const rowsOf = async (tx: Tx | Database, query: SQL): Promise<Row[]> =>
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

const closeAt = (day: number): string => `2027-01-${String(day).padStart(2, "0")}T16:59:00.000Z`;

const idList = (ids: string[]): SQL =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );

type Survivors = {
  institutions: number;
  competitions: number;
  cabang: number;
  topics: number;
  feeWaves: number;
  images: number;
};

const NOTHING_SURVIVED: Survivors = {
  institutions: 0,
  competitions: 0,
  cabang: 0,
  topics: 0,
  feeWaves: 0,
  images: 0,
};

const countWhere = async (table: string, column: string, ids: string[]): Promise<number> => {
  if (ids.length === 0) return 0;
  const rows = await rowsOf(
    database(),
    sql`select count(*)::int as count from ${sql.identifier(table)} where ${sql.identifier(column)} in (${idList(ids)})`,
  );
  return rows[0]!.count as number;
};

const idsOf = async (query: SQL): Promise<string[]> => {
  const rows = await rowsOf(database(), query);
  return rows.map((row) => String(row.id));
};

const removeInstitutionTree = async (institutionId: string): Promise<Survivors> => {
  const competitionIds = await idsOf(
    sql`select id from competitions where institution_id = ${institutionId}`,
  );
  const cabangIds =
    competitionIds.length === 0
      ? []
      : await idsOf(
          sql`select id from competition_categories where competition_id in (${idList(competitionIds)})`,
        );

  await database().execute(sql`delete from competitions where institution_id = ${institutionId}`);
  await database().execute(sql`delete from institutions where id = ${institutionId}`);

  return {
    institutions: await countWhere("institutions", "id", [institutionId]),
    competitions: await countWhere("competitions", "id", competitionIds),
    cabang: await countWhere("competition_categories", "id", cabangIds),
    topics: await countWhere("competition_category_topics", "category_id", cabangIds),
    feeWaves: await countWhere("competition_category_fee_waves", "category_id", cabangIds),
    images: await countWhere("competition_images", "competition_id", competitionIds),
  };
};

const sweepLeftovers = async (): Promise<void> => {
  const leftovers = await idsOf(sql`select id from institutions where slug like ${`${MARKER}-%`}`);
  for (const institutionId of leftovers) {
    await removeInstitutionTree(institutionId);
  }
};

const purgeOnSignal = (): void => {
  void sweepLeftovers().catch(() => undefined);
};

beforeAll(async () => {
  if (!db) return;
  await sweepLeftovers();
  process.on("SIGINT", purgeOnSignal);
  process.on("SIGTERM", purgeOnSignal);
});

afterAll(async () => {
  process.off("SIGINT", purgeOnSignal);
  process.off("SIGTERM", purgeOnSignal);
  await client?.end();
});

const plantCommittedInstitution = async (): Promise<string> => {
  const suffix = uniqueSuffix();
  const row = await database().transaction((tx) =>
    insertRow(tx, "institutions", {
      slug: `${MARKER}-${suffix}`,
      institution_type: "company",
      display_name: `Cabang Publish ${suffix}`,
    }),
  );
  return String(row.id);
};

const withCommittedInstitution = async (body: (institutionId: string) => Promise<void>) => {
  const institutionId = await plantCommittedInstitution();
  try {
    await body(institutionId);
  } finally {
    const survivors = await removeInstitutionTree(institutionId);
    expect(survivors).toEqual(NOTHING_SURVIVED);
  }
};

const uniqueLink = (): { url: string; key: string } => {
  const suffix = uniqueSuffix();
  return { url: `https://example.test/${suffix}`, key: `example.test/${suffix}` };
};

const publishableDraftRepost = (institutionId: string, registrationEndDay: number): Row => {
  const post = uniqueLink();
  const registration = uniqueLink();
  return {
    institution_id: institutionId,
    slug: `repost-${uniqueSuffix()}`,
    title: "Lomba Repost",
    status: "draft",
    channel: "staff_repost",
    source_platform: "instagram",
    source_account: "@penyelenggara",
    source_taken_on: "2026-12-01",
    original_post_url: post.url,
    original_post_url_key: post.key,
    registration_url: registration.url,
    registration_url_key: registration.key,
    registration_end_at: closeAt(registrationEndDay),
    registration_end_has_time: false,
  };
};

const plantCompleteCabang = async (
  tx: Tx,
  competitionId: string,
  position: number,
  closeDay: number,
): Promise<string> => {
  const cabang = await insertRow(tx, "competition_categories", {
    competition_id: competitionId,
    position,
    title: `Cabang ${position}`,
    registration_end_at: closeAt(closeDay),
    registration_end_has_time: false,
    audience: sql`ARRAY['sma_smk']::competition_audience[]`,
    fee_state: "stated",
  });
  const cabangId = String(cabang.id);
  await insertRow(tx, "competition_category_topics", {
    category_id: cabangId,
    topic: "quiz",
    position: 0,
  });
  await insertRow(tx, "competition_category_fee_waves", {
    category_id: cabangId,
    position: 0,
    amount: 50000,
    ends_on: null,
  });
  return cabangId;
};

type PlantedRepost = { id: string; cabangIds: string[] };

/** A committed draft repost with one complete cabang per close day, the repost closing with the latest. */
const plantDraftRepostWithCabang = async (
  institutionId: string,
  closeDays: number[],
): Promise<PlantedRepost> => {
  const latestDay = Math.max(...closeDays);
  return database().transaction(async (tx) => {
    const repost = await insertRow(
      tx,
      "competitions",
      publishableDraftRepost(institutionId, latestDay),
    );
    const repostId = String(repost.id);
    const cabangIds: string[] = [];
    for (const [position, closeDay] of closeDays.entries()) {
      cabangIds.push(await plantCompleteCabang(tx, repostId, position, closeDay));
    }
    return { id: repostId, cabangIds };
  });
};

const publish = async (tx: Tx, repostId: string): Promise<void> => {
  await tx.execute(sql`update competitions set status = 'published' where id = ${repostId}`);
};

type CommitRefusal = { code: string; message: string };

type TransactionConfig = Parameters<Database["transaction"]>[1];

/** What the database refused the COMMIT with, or a throw when the transaction committed. */
const commitRefusal = async (
  body: (tx: Tx) => Promise<void>,
  config?: TransactionConfig,
): Promise<CommitRefusal> => {
  try {
    await database().transaction(async (tx) => {
      await body(tx);
    }, config);
  } catch (error) {
    const driverError = findPostgresDriverError(error);
    if (!driverError) throw error;
    const { message } = driverError as PostgresDriverError & { message?: string };
    return { code: driverError.code, message: message ?? "" };
  }
  throw new Error("expected the commit to be refused, but it went through");
};

const readRepost = async (repostId: string) => {
  const rows = await rowsOf(
    database(),
    sql`select status::text as status, registration_end_at, registration_end_has_time
        from competitions where id = ${repostId}`,
  );
  return rows[0]!;
};

const countCabang = async (repostId: string): Promise<number> =>
  countWhere("competition_categories", "competition_id", [repostId]);

describe.skipIf(skipWithoutDatabase)("repost cabang publish check across a commit", () => {
  it("a published repost commits with complete cabang", async () => {
    await withCommittedInstitution(async (institutionId) => {
      const planted = await plantDraftRepostWithCabang(institutionId, [10, 11]);

      await database().transaction((tx) => publish(tx, planted.id));

      const repost = await readRepost(planted.id);
      expect(repost.status).toBe("published");
      expect(new Date(repost.registration_end_at as Date).toISOString()).toBe(closeAt(11));
      expect(repost.registration_end_has_time).toBe(false);
    });
  });

  it("a published repost refuses incomplete cabang at commit", async () => {
    await withCommittedInstitution(async (institutionId) => {
      const planted = await plantDraftRepostWithCabang(institutionId, [10, 11]);
      const [firstCabangId] = planted.cabangIds;
      const refusedChanges: { label: string; change: (tx: Tx) => Promise<void> }[] = [
        {
          label: "no cabang",
          change: async (tx) => {
            await tx.execute(
              sql`delete from competition_categories where competition_id = ${planted.id}`,
            );
          },
        },
        {
          label: "a cabang title of blanks",
          change: async (tx) => {
            await tx.execute(
              sql`update competition_categories set title = '  ' where id = ${firstCabangId}`,
            );
          },
        },
        {
          label: "a cabang title of a tab and a newline",
          change: async (tx) => {
            await tx.execute(
              sql`update competition_categories set title = ${"\t\n"} where id = ${firstCabangId}`,
            );
          },
        },
        {
          label: "a cabang with no registration_end_at",
          change: async (tx) => {
            await tx.execute(
              sql`update competition_categories
                  set registration_end_at = null, registration_end_has_time = null
                  where id = ${firstCabangId}`,
            );
          },
        },
        {
          label: "a cabang with no audience",
          change: async (tx) => {
            await tx.execute(
              sql`update competition_categories set audience = null where id = ${firstCabangId}`,
            );
          },
        },
        {
          label: "a cabang with no fee_state",
          change: async (tx) => {
            await tx.execute(
              sql`delete from competition_category_fee_waves where category_id = ${firstCabangId}`,
            );
            await tx.execute(
              sql`update competition_categories set fee_state = null where id = ${firstCabangId}`,
            );
          },
        },
        {
          label: "a cabang with no topic",
          change: async (tx) => {
            await tx.execute(
              sql`delete from competition_category_topics where category_id = ${firstCabangId}`,
            );
          },
        },
        {
          label: "fee_state stated with no fee wave",
          change: async (tx) => {
            await tx.execute(
              sql`delete from competition_category_fee_waves where category_id = ${firstCabangId}`,
            );
          },
        },
        {
          label: "fee_state free with a fee wave",
          change: async (tx) => {
            await tx.execute(
              sql`update competition_categories set fee_state = 'free' where id = ${firstCabangId}`,
            );
          },
        },
        {
          label: "the repost close at the earlier cabang close",
          change: async (tx) => {
            await tx.execute(
              sql`update competitions set registration_end_at = ${closeAt(10)} where id = ${planted.id}`,
            );
          },
        },
        {
          label: "the repost has-time flag differs from the latest cabang",
          change: async (tx) => {
            await tx.execute(
              sql`update competitions set registration_end_has_time = true where id = ${planted.id}`,
            );
          },
        },
      ];

      for (const { label, change } of refusedChanges) {
        const refusal = await commitRefusal(async (tx) => {
          await change(tx);
          await publish(tx, planted.id);
        });

        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.message, label).toBe("repost_categories_invalid");
        expect((await readRepost(planted.id)).status, label).toBe("draft");
      }
    });
  });

  it("a published repost may correct its close later in the same transaction", async () => {
    await withCommittedInstitution(async (institutionId) => {
      const planted = await plantDraftRepostWithCabang(institutionId, [10, 11]);

      await database().transaction(async (tx) => {
        await tx.execute(
          sql`update competitions set status = 'published', registration_end_at = ${closeAt(10)}
              where id = ${planted.id}`,
        );
        await tx.execute(
          sql`update competitions set registration_end_at = ${closeAt(11)} where id = ${planted.id}`,
        );
      });

      const repost = await readRepost(planted.id);
      expect(repost.status).toBe("published");
      expect(new Date(repost.registration_end_at as Date).toISOString()).toBe(closeAt(11));
    });
  });

  it("deleting the last cabang of a published repost is refused", async () => {
    await withCommittedInstitution(async (institutionId) => {
      const planted = await plantDraftRepostWithCabang(institutionId, [11]);
      await database().transaction((tx) => publish(tx, planted.id));

      const refusal = await commitRefusal(async (tx) => {
        await tx.execute(
          sql`delete from competition_categories where competition_id = ${planted.id}`,
        );
      });

      expect(refusal.code).toBe(CHECK_VIOLATION);
      expect(refusal.message).toBe("repost_categories_invalid");
      expect(await countCabang(planted.id)).toBe(1);
    });
  });

  it("deleting a published repost passes the cabang check", async () => {
    await withCommittedInstitution(async (institutionId) => {
      const planted = await plantDraftRepostWithCabang(institutionId, [10, 11]);
      await database().transaction((tx) => publish(tx, planted.id));

      await database().transaction(async (tx) => {
        await tx.execute(sql`delete from competitions where id = ${planted.id}`);
      });

      expect(await countWhere("competitions", "id", [planted.id])).toBe(0);
      expect(await countWhere("competition_categories", "id", planted.cabangIds)).toBe(0);
      expect(
        await countWhere("competition_category_topics", "category_id", planted.cabangIds),
      ).toBe(0);
      expect(
        await countWhere("competition_category_fee_waves", "category_id", planted.cabangIds),
      ).toBe(0);
    });
  });

  it("a draft repost commits with an empty cabang", async () => {
    await withCommittedInstitution(async (institutionId) => {
      const repostId = await database().transaction(async (tx) => {
        const repost = await insertRow(
          tx,
          "competitions",
          publishableDraftRepost(institutionId, 11),
        );
        await insertRow(tx, "competition_categories", {
          competition_id: repost.id,
          position: 0,
          title: "Cabang tanpa isi",
        });
        return String(repost.id);
      });

      expect((await readRepost(repostId)).status).toBe("draft");
      expect(await countCabang(repostId)).toBe(1);
    });
  });

  it("a published repost refuses a change to one cabang row at commit", async () => {
    await withCommittedInstitution(async (institutionId) => {
      const planted = await plantDraftRepostWithCabang(institutionId, [10, 11]);
      const [statedCabangId, freeCabangId] = planted.cabangIds;
      await database().transaction(async (tx) => {
        await tx.execute(
          sql`delete from competition_category_fee_waves where category_id = ${freeCabangId}`,
        );
        await tx.execute(
          sql`update competition_categories set fee_state = 'free' where id = ${freeCabangId}`,
        );
        await publish(tx, planted.id);
      });

      const refusedAsInvalid = async (label: string, change: (tx: Tx) => Promise<void>) => {
        const refusal = await commitRefusal(change);
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.message, label).toBe("repost_categories_invalid");
      };

      await refusedAsInvalid("delete the only topic of a cabang", async (tx) => {
        await tx.execute(
          sql`delete from competition_category_topics where category_id = ${statedCabangId}`,
        );
      });
      expect(
        await countWhere("competition_category_topics", "category_id", [statedCabangId!]),
      ).toBe(1);

      await refusedAsInvalid("delete the only fee wave of a stated cabang", async (tx) => {
        await tx.execute(
          sql`delete from competition_category_fee_waves where category_id = ${statedCabangId}`,
        );
      });
      expect(
        await countWhere("competition_category_fee_waves", "category_id", [statedCabangId!]),
      ).toBe(1);

      await refusedAsInvalid("insert a fee wave on a free cabang", async (tx) => {
        await insertRow(tx, "competition_category_fee_waves", {
          category_id: freeCabangId,
          position: 0,
          amount: 25000,
          ends_on: null,
        });
      });
      expect(
        await countWhere("competition_category_fee_waves", "category_id", [freeCabangId!]),
      ).toBe(0);

      await refusedAsInvalid("insert a cabang with no topic", async (tx) => {
        await insertRow(tx, "competition_categories", {
          competition_id: planted.id,
          position: 2,
          title: "Cabang baru",
          registration_end_at: closeAt(9),
          registration_end_has_time: false,
          audience: sql`ARRAY['smp']::competition_audience[]`,
          fee_state: "free",
        });
      });
      expect(await countCabang(planted.id)).toBe(2);
      expect(await countWhere("competition_categories", "title", ["Cabang baru"])).toBe(0);

      await database().transaction(async (tx) => {
        await tx.execute(
          sql`delete from competition_category_topics where category_id = ${statedCabangId}`,
        );
        await insertRow(tx, "competition_category_topics", {
          category_id: statedCabangId,
          topic: "quiz",
          position: 0,
        });
      });
      expect(
        await countWhere("competition_category_topics", "category_id", [statedCabangId!]),
      ).toBe(1);
    });
  });

  it("a published repost with no cabang is refused when inserted already published", async () => {
    await withCommittedInstitution(async (institutionId) => {
      const refusal = await commitRefusal(async (tx) => {
        await insertRow(tx, "competitions", {
          ...publishableDraftRepost(institutionId, 11),
          status: "published",
        });
      });

      expect(refusal.code).toBe(CHECK_VIOLATION);
      expect(refusal.message).toBe("repost_categories_invalid");
      expect(await countWhere("competitions", "institution_id", [institutionId])).toBe(0);
    });
  });

  it("the cabang check passes an archived or soft-deleted repost", async () => {
    await withCommittedInstitution(async (institutionId) => {
      const archived = await plantDraftRepostWithCabang(institutionId, [11]);
      await database().transaction((tx) => publish(tx, archived.id));
      await database().execute(
        sql`update competitions set status = 'archived' where id = ${archived.id}`,
      );

      await database().execute(
        sql`delete from competition_categories where competition_id = ${archived.id}`,
      );
      expect(await countCabang(archived.id)).toBe(0);

      const softDeleted = await plantDraftRepostWithCabang(institutionId, [11]);
      await database().transaction((tx) => publish(tx, softDeleted.id));
      await database().execute(
        sql`update competitions set deleted_at = now() where id = ${softDeleted.id}`,
      );

      await database().execute(
        sql`delete from competition_categories where competition_id = ${softDeleted.id}`,
      );
      expect(await countCabang(softDeleted.id)).toBe(0);
    });
  });

  it("the cabang check refuses to run outside read committed", async () => {
    await withCommittedInstitution(async (institutionId) => {
      const planted = await plantDraftRepostWithCabang(institutionId, [10, 11]);

      const refusal = await commitRefusal((tx) => publish(tx, planted.id), {
        isolationLevel: "repeatable read",
      });

      expect(refusal.code).toBe(CHECK_VIOLATION);
      expect(refusal.message).toBe("repost_categories_check_needs_read_committed");
      expect((await readRepost(planted.id)).status).toBe("draft");

      await database().transaction((tx) => publish(tx, planted.id));
      expect((await readRepost(planted.id)).status).toBe("published");
    });
  });
});

const textBetweenFirstAndLast = (text: string, marker: string): string =>
  text.slice(text.indexOf(marker) + marker.length, text.lastIndexOf(marker));

const replaceOnce = (text: string, from: string, to: string): string => {
  const replaced = text.replace(from, to);
  expect(replaced, from).not.toBe(text);
  return replaced;
};

const OLD_TOPIC_COUNT_LINES = [
  "        OR (",
  '          SELECT count(*) FROM "competition_category_topics" t WHERE t."category_id" = c."id"',
  "        ) NOT BETWEEN 1 AND 5",
].join("\n");

const NEW_TOPIC_LINES = [
  "        OR (",
  '          NOT c."topics_not_stated"',
  "          AND (",
  '            SELECT count(*) FROM "competition_category_topics" t WHERE t."category_id" = c."id"',
  "          ) NOT BETWEEN 1 AND 5",
  "        )",
  "        OR (",
  '          c."topics_not_stated"',
  "          AND EXISTS (",
  '            SELECT 1 FROM "competition_category_topics" t WHERE t."category_id" = c."id"',
  "          )",
  "        )",
].join("\n");

const OLD_SELECT_LINE =
  '  SELECT "channel", "status", "deleted_at", "registration_end_at", "registration_end_has_time"';

const NEW_SELECT_LINES = [
  '  SELECT "channel", "status", "deleted_at", "registration_end_at", "registration_end_has_time",',
  '    "taken_down_at", "cabang_fields_moved_at", "registration_url"',
].join("\n");

const OLD_EARLY_RETURN_LINES = [
  `  IF repost."channel" = 'hosted' OR repost."status" <> 'published' OR repost."deleted_at" IS NOT NULL THEN`,
  "    RETURN;",
  "  END IF;",
].join("\n");

const NEW_EARLY_RETURN_LINES = [
  OLD_EARLY_RETURN_LINES,
  '  IF repost."taken_down_at" IS NOT NULL THEN',
  "    RETURN;",
  "  END IF;",
].join("\n");

const OLD_CLOSING_LINES = ["  END IF;", "END;"].join("\n");

const NEW_CLOSING_LINES = [
  "  END IF;",
  "  IF EXISTS (",
  '    SELECT 1 FROM "competition_categories" c',
  '    WHERE c."competition_id" = parent_id',
  `      AND coalesce(c."registration_url", '') !~ '[^[:space:]]'`,
  `      AND coalesce(c."guidebook_url", '') !~ '[^[:space:]]'`,
  '      AND c."guidebook_file_id" IS NULL',
  `      AND coalesce(c."registration_instructions", '') !~ '[^[:space:]]'`,
  "      AND NOT EXISTS (",
  '        SELECT 1 FROM "repost_guidebooks" g WHERE g."competition_id" = parent_id',
  "      )",
  "      AND (",
  '        repost."cabang_fields_moved_at" IS NOT NULL',
  `        OR coalesce(repost."registration_url", '') !~ '[^[:space:]]'`,
  "      )",
  "  ) THEN",
  "    RAISE EXCEPTION 'repost_categories_invalid'",
  "      USING ERRCODE = 'check_violation',",
  "            CONSTRAINT = 'repost_categories_require_complete';",
  "  END IF;",
  "END;",
].join("\n");

const publishCommits = async (
  planted: PlantedRepost,
  change: (tx: Tx, cabangId: string) => Promise<void>,
): Promise<void> => {
  await database().transaction(async (tx) => {
    await change(tx, planted.cabangIds[0]!);
    await publish(tx, planted.id);
  });
  expect((await readRepost(planted.id)).status).toBe("published");
};

const publishIsRefused = async (
  planted: PlantedRepost,
  change: (tx: Tx, cabangId: string) => Promise<void>,
): Promise<void> => {
  const refusal = await commitRefusal(async (tx) => {
    await change(tx, planted.cabangIds[0]!);
    await publish(tx, planted.id);
  });
  expect(refusal.code).toBe(CHECK_VIOLATION);
  expect(refusal.message).toBe("repost_categories_invalid");
  expect((await readRepost(planted.id)).status).toBe("draft");
};

const clearAudience = async (tx: Tx, cabangId: string): Promise<void> => {
  await tx.execute(sql`update competition_categories set audience = null where id = ${cabangId}`);
};

const markAudienceNotStated = async (tx: Tx, cabangId: string): Promise<void> => {
  await tx.execute(
    sql`update competition_categories set audience = null, audience_not_stated = true where id = ${cabangId}`,
  );
};

const deleteTopics = async (tx: Tx, cabangId: string): Promise<void> => {
  await tx.execute(sql`delete from competition_category_topics where category_id = ${cabangId}`);
};

const markTopicsNotStated = async (tx: Tx, cabangId: string): Promise<void> => {
  await tx.execute(
    sql`update competition_categories set topics_not_stated = true where id = ${cabangId}`,
  );
};

describe.skipIf(skipWithoutDatabase)("the not-stated flags at commit", () => {
  it("the function body is the 0098 body with the conditions of 0120, the cabang link rule and the how-to-register text and guidebook list", async () => {
    const stored = await rowsOf(
      database(),
      sql`select pg_get_functiondef('repost_categories_require_complete(text)'::regprocedure) as definition`,
    );
    const storedBody = textBetweenFirstAndLast(String(stored[0]!.definition), "$function$");
    const file = readFileSync(
      resolve(process.cwd(), "drizzle/0098_repost_cabang_check_function.sql"),
      "utf8",
    );
    const body0098 = textBetweenFirstAndLast(file, "$$");

    const withAudienceCondition = replaceOnce(
      body0098,
      'OR c."audience" IS NULL',
      'OR (c."audience" IS NULL AND NOT c."audience_not_stated")',
    );
    const withTopicCondition = replaceOnce(
      withAudienceCondition,
      OLD_TOPIC_COUNT_LINES,
      NEW_TOPIC_LINES,
    );
    const withReadColumns = replaceOnce(withTopicCondition, OLD_SELECT_LINE, NEW_SELECT_LINES);
    const withRemovedReturn = replaceOnce(
      withReadColumns,
      OLD_EARLY_RETURN_LINES,
      NEW_EARLY_RETURN_LINES,
    );
    const expectedBody = replaceOnce(withRemovedReturn, OLD_CLOSING_LINES, NEW_CLOSING_LINES);

    expect(storedBody).toBe(expectedBody);
  });

  it("a cabang marked audience-not-stated commits with no audience, and the same cabang unmarked is refused", async () => {
    await withCommittedInstitution(async (institutionId) => {
      const marked = await plantDraftRepostWithCabang(institutionId, [10]);
      const unmarked = await plantDraftRepostWithCabang(institutionId, [10]);

      await publishCommits(marked, markAudienceNotStated);
      await publishIsRefused(unmarked, clearAudience);
    });
  });

  it("a cabang marked topic-not-stated commits with no topic, and the same cabang unmarked is refused", async () => {
    await withCommittedInstitution(async (institutionId) => {
      const marked = await plantDraftRepostWithCabang(institutionId, [10]);
      const unmarked = await plantDraftRepostWithCabang(institutionId, [10]);

      await publishCommits(marked, async (tx, cabangId) => {
        await deleteTopics(tx, cabangId);
        await markTopicsNotStated(tx, cabangId);
      });
      await publishIsRefused(unmarked, deleteTopics);
    });
  });

  it("a cabang marked topic-not-stated that still holds a topic is refused, and its twin without the topic commits", async () => {
    await withCommittedInstitution(async (institutionId) => {
      const holdsTopic = await plantDraftRepostWithCabang(institutionId, [10]);
      const holdsNone = await plantDraftRepostWithCabang(institutionId, [10]);

      await publishIsRefused(holdsTopic, markTopicsNotStated);
      await publishCommits(holdsNone, async (tx, cabangId) => {
        await markTopicsNotStated(tx, cabangId);
        await deleteTopics(tx, cabangId);
      });
    });
  });
});
