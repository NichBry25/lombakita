// @vitest-environment node
//
// The repost columns, check constraints, partial unique indexes, house workspace row and triggers,
// against a real Postgres. Each case runs inside a transaction that is always rolled back, and a
// refusal runs in a nested transaction so the outer one stays usable for the next statement. The
// database is the guard here, so the writes are direct and no service builds them.
//
// A control that drops a trigger needs the table owner, so it runs on the DDL connection in its own
// rolled-back transaction, with its own fixtures.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { SQL, TransactionRollbackError, sql } from "drizzle-orm";
import postgres from "postgres";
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
    let current: unknown = error;
    for (let depth = 0; current && depth < 5; depth += 1) {
      const e = current as {
        code?: string;
        constraint_name?: string;
        message?: string;
        cause?: unknown;
      };
      if (typeof e.code === "string") {
        return { code: e.code, constraint: e.constraint_name ?? "", message: e.message ?? "" };
      }
      current = e.cause;
    }
    throw error;
  }
  throw new Error("expected the database to refuse this write, but it was accepted");
};

const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const NOT_NULL_VIOLATION = "23502";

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
    slug: `repost-schema-${suffix}`,
    institution_type: "company",
    display_name: `Repost Schema ${suffix}`,
  });
  return String(row.id);
};

const plantUser = async (tx: Tx): Promise<string> => {
  const id = randomUUID();
  await insertRow(tx, "users", {
    id,
    email: `repost-schema-${id}@example.test`,
    username: `repost_schema_${id.slice(0, 8)}`,
    candidate_verified_at: new Date().toISOString(),
  });
  return id;
};

const readHouseWorkspaceId = async (tx: Tx): Promise<string> => {
  const rows = await rowsOf(tx, sql`select id from institutions where is_house_workspace`);
  return String(rows[0]!.id);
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

const completePublishedRepost = (institutionId: string, extra: Row = {}): Row => {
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
    registration_end_at: "2027-01-31T16:59:00.000Z",
    registration_end_has_time: true,
    poster_r2_key: `repost-posters/${uniqueSuffix()}.jpg`,
    repost_fee_state: "free",
    mode: "individual",
    location: "online",
    audience: sql`ARRAY['umum']::competition_audience[]`,
    ...extra,
  });
};

const withLinks = (institutionId: string, extra: Row = {}): Row => {
  const post = uniqueLink();
  const registration = uniqueLink();
  return draftRepost(institutionId, {
    original_post_url: post.url,
    original_post_url_key: post.key,
    registration_url: registration.url,
    registration_url_key: registration.key,
    ...extra,
  });
};

const REPOST_COLUMNS = [
  "organizer_display_name",
  "organizer_website_url",
  "source_platform",
  "source_platform_other",
  "source_account",
  "source_taken_on",
  "original_post_url",
  "original_post_url_key",
  "registration_url",
  "registration_url_key",
  "guidebook_url",
  "poster_r2_key",
  "location_city",
  "registration_end_has_time",
  "repost_fee_state",
  "repost_fee_basis",
  "repost_fee_amount",
  "prize_total_amount",
  "claimed_at",
  "claimed_by_user_id",
  "taken_down_at",
  "taken_down_kind",
  "taken_down_reason",
  "taken_down_by_user_id",
  "links_released_at",
  "links_released_by_user_id",
];

const HOSTED_ONLY_CHILD_TABLES = [
  "competition_reviews",
  "competition_registrations",
  "competition_required_documents",
  "teams",
  "competition_participant_removals",
  "competition_results",
  "recruiter_verification_submissions",
  "finance_manual_payment_proofs",
  "finance_manual_payment_proof_attempts",
  "finance_fee_disclosure_acknowledgements",
];

const readHouseWorkspaceMigration = (): string =>
  readFileSync(resolve(process.cwd(), "drizzle/0090_repost_house_workspace.sql"), "utf8");

describe.skipIf(skipWithoutDatabase)("repost schema checks", () => {
  it("an existing hosted competition keeps channel hosted and every repost column empty", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);

      const row = await insertRow(tx, "competitions", hostedCompetition(institutionId));

      expect(row.channel).toBe("hosted");
      for (const column of REPOST_COLUMNS) {
        expect(row[column], column).toBeNull();
      }
    });
  });

  it("a hosted competition refuses a repost column", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);

      const refusal = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          hostedCompetition(institutionId, { organizer_display_name: "Penyelenggara" }),
        ),
      );

      expect(refusal.code).toBe(CHECK_VIOLATION);
      expect(refusal.constraint).toBe("competitions_hosted_no_repost_columns_chk");
    });
  });

  it("a draft repost saves with its fields empty", async () => {
    await inRollback(async (tx) => {
      const houseId = await readHouseWorkspaceId(tx);

      const row = await insertRow(tx, "competitions", {
        institution_id: houseId,
        slug: `draft-repost-${uniqueSuffix()}`,
        title: "Draf Repost",
        channel: "staff_repost",
        status: "draft",
      });

      expect(row.channel).toBe("staff_repost");
      expect(row.status).toBe("draft");
      expect(row.institution_id).toBe(houseId);
    });
  });

  it("a published repost refuses each missing required field", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const requiredCases: { nulls: string[]; constraint: string }[] = [
        {
          nulls: ["organizer_display_name"],
          constraint: "competitions_repost_published_required_chk",
        },
        { nulls: ["source_platform"], constraint: "competitions_repost_published_required_chk" },
        { nulls: ["source_account"], constraint: "competitions_repost_published_required_chk" },
        { nulls: ["source_taken_on"], constraint: "competitions_repost_published_required_chk" },
        {
          nulls: ["registration_url", "registration_url_key"],
          constraint: "competitions_repost_published_required_chk",
        },
        { nulls: ["registration_url"], constraint: "competitions_registration_url_pair_chk" },
        { nulls: ["registration_url_key"], constraint: "competitions_registration_url_pair_chk" },
        {
          nulls: ["registration_end_at"],
          constraint: "competitions_repost_published_required_chk",
        },
        {
          nulls: ["registration_end_has_time"],
          constraint: "competitions_repost_published_required_chk",
        },
        { nulls: ["poster_r2_key"], constraint: "competitions_repost_published_required_chk" },
        { nulls: ["repost_fee_state"], constraint: "competitions_repost_published_required_chk" },
        { nulls: ["mode"], constraint: "competitions_repost_published_required_chk" },
        { nulls: ["location"], constraint: "competitions_repost_published_required_chk" },
        { nulls: ["audience"], constraint: "competitions_repost_published_required_chk" },
      ];

      for (const { nulls, constraint } of requiredCases) {
        const missing = Object.fromEntries(nulls.map((column) => [column, null]));
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competitions", completePublishedRepost(institutionId, missing)),
        );
        expect(refusal.code, nulls.join("+")).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, nulls.join("+")).toBe(constraint);
      }

      const complete = await insertRow(tx, "competitions", completePublishedRepost(institutionId));
      expect(complete.status).toBe("published");

      const whatsapp = await insertRow(
        tx,
        "competitions",
        completePublishedRepost(institutionId, {
          source_platform: "whatsapp",
          original_post_url: null,
          original_post_url_key: null,
        }),
      );
      expect(whatsapp.status).toBe("published");

      const instagramWithoutPost = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          completePublishedRepost(institutionId, {
            original_post_url: null,
            original_post_url_key: null,
          }),
        ),
      );
      expect(instagramWithoutPost.constraint).toBe(
        "competitions_repost_published_original_post_chk",
      );

      const offlineWithoutCity = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          completePublishedRepost(institutionId, { location: "offline" }),
        ),
      );
      expect(offlineWithoutCity.constraint).toBe("competitions_repost_published_city_chk");
    });
  });

  it("a repost refuses hosted-only states", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const hostedOnlyStates: { label: string; extra: Row; constraint: string }[] = [
        {
          label: "is_featured",
          extra: { is_featured: true },
          constraint: "competitions_repost_not_featured_chk",
        },
        {
          label: "featured_order",
          extra: { featured_order: 1 },
          constraint: "competitions_repost_not_featured_chk",
        },
        {
          label: "fee_amount",
          extra: { fee_amount: 50000, fee_currency: "IDR" },
          constraint: "competitions_repost_no_hosted_fee_chk",
        },
        {
          label: "organizer_contact_value",
          extra: { organizer_contact_kind: "email", organizer_contact_value: "a@example.test" },
          constraint: "competitions_repost_no_hosted_contact_chk",
        },
        {
          label: "minimum_participant_entries",
          extra: { minimum_participant_entries: 5 },
          constraint: "competitions_repost_no_hosted_states_chk",
        },
        {
          label: "allow_cancellation",
          extra: { allow_cancellation: true, cancellation_cutoff_days: 1 },
          constraint: "competitions_repost_no_hosted_states_chk",
        },
        {
          label: "frozen_at",
          extra: { frozen_at: "2026-12-01T00:00:00.000Z", frozen_reason: "Dibekukan" },
          constraint: "competitions_repost_no_hosted_states_chk",
        },
        {
          label: "cancelled_at",
          extra: { cancelled_at: "2026-12-01T00:00:00.000Z", cancellation_reason: "fraud" },
          constraint: "competitions_repost_no_hosted_states_chk",
        },
      ];

      for (const { label, extra, constraint } of hostedOnlyStates) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competitions", draftRepost(institutionId, extra)),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, label).toBe(constraint);
      }
    });
  });

  it("a repost fee is stated with a positive amount and a basis", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);

      const withoutAmount = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          draftRepost(institutionId, {
            repost_fee_state: "stated",
            repost_fee_basis: "per_person",
          }),
        ),
      );
      const withZero = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          draftRepost(institutionId, {
            repost_fee_state: "stated",
            repost_fee_basis: "per_person",
            repost_fee_amount: 0,
          }),
        ),
      );
      const freeWithBasis = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          draftRepost(institutionId, { repost_fee_state: "free", repost_fee_basis: "per_person" }),
        ),
      );
      const stated = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, {
          repost_fee_state: "stated",
          repost_fee_basis: "per_team",
          repost_fee_amount: 50000,
        }),
      );
      const notStated = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, { repost_fee_state: "not_stated" }),
      );

      expect(withoutAmount.constraint).toBe("competitions_repost_fee_stated_amount_chk");
      expect(withZero.constraint).toBe("competitions_repost_fee_amount_positive_chk");
      expect(freeWithBasis.constraint).toBe("competitions_repost_fee_basis_chk");
      expect(stated.repost_fee_basis).toBe("per_team");
      expect(Number(stated.repost_fee_amount)).toBe(50000);
      expect(notStated.repost_fee_amount).toBeNull();
    });
  });

  it("a takedown of a claimed repost is never the poster's", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const now = "2026-12-01T00:00:00.000Z";

      const posterTakedownOfClaimed = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          draftRepost(institutionId, {
            claimed_at: now,
            taken_down_at: now,
            taken_down_kind: "poster",
          }),
        ),
      );
      const releasedWithoutTakedown = await refusalOf(tx, (nested) =>
        insertRow(nested, "competitions", draftRepost(institutionId, { links_released_at: now })),
      );

      expect(posterTakedownOfClaimed.code).toBe(CHECK_VIOLATION);
      expect(posterTakedownOfClaimed.constraint).toBe(
        "competitions_taken_down_claimed_not_poster_chk",
      );
      expect(releasedWithoutTakedown.code).toBe(CHECK_VIOLATION);
      expect(releasedWithoutTakedown.constraint).toBe(
        "competitions_links_released_after_takedown_chk",
      );
    });
  });

  it("a link is held by one live repost at a time", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const now = "2026-12-01T00:00:00.000Z";
      const firstLinks = withLinks(institutionId);
      await insertRow(tx, "competitions", firstLinks);

      const sameOriginalPost = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          withLinks(institutionId, { original_post_url_key: firstLinks.original_post_url_key }),
        ),
      );
      const sameRegistration = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          withLinks(institutionId, { registration_url_key: firstLinks.registration_url_key }),
        ),
      );

      expect(sameOriginalPost.code).toBe(UNIQUE_VIOLATION);
      expect(sameOriginalPost.constraint).toBe(
        "competitions_repost_original_post_url_key_unique_idx",
      );
      expect(sameRegistration.code).toBe(UNIQUE_VIOLATION);
      expect(sameRegistration.constraint).toBe(
        "competitions_repost_registration_url_key_unique_idx",
      );

      const freeingStates: { label: string; extra: Row }[] = [
        {
          label: "taken down by the poster",
          extra: { taken_down_at: now, taken_down_kind: "poster" },
        },
        { label: "deleted", extra: { deleted_at: now } },
        {
          label: "links released",
          extra: { taken_down_at: now, taken_down_kind: "staff", links_released_at: now },
        },
      ];
      for (const { label, extra } of freeingStates) {
        const first = withLinks(institutionId, extra);
        await insertRow(tx, "competitions", first);
        const second = await insertRow(
          tx,
          "competitions",
          withLinks(institutionId, {
            original_post_url_key: first.original_post_url_key,
            registration_url_key: first.registration_url_key,
          }),
        );
        expect(second.id, label).toBeDefined();
      }

      const blockedByOrganizer = withLinks(institutionId, {
        taken_down_at: now,
        taken_down_kind: "organizer_request",
      });
      await insertRow(tx, "competitions", blockedByOrganizer);
      const afterOrganizerRequest = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          withLinks(institutionId, {
            original_post_url_key: blockedByOrganizer.original_post_url_key,
          }),
        ),
      );
      expect(afterOrganizerRequest.code).toBe(UNIQUE_VIOLATION);
      expect(afterOrganizerRequest.constraint).toBe(
        "competitions_repost_original_post_url_key_unique_idx",
      );

      const firstHosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const secondHosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      expect(firstHosted.id).not.toBe(secondHosted.id);
    });
  });

  it("the house workspace is one inactive unverified row", async () => {
    await inRollback(async (tx) => {
      const houses = await rowsOf(
        tx,
        sql`select slug, status, verification_status, institution_type from institutions where is_house_workspace`,
      );

      expect(houses).toHaveLength(1);
      expect(houses[0]).toMatchObject({
        slug: "info-lomba",
        status: "inactive",
        verification_status: "pending_verification",
      });

      const secondHouse = await refusalOf(tx, (nested) =>
        insertRow(nested, "institutions", {
          slug: `second-house-${uniqueSuffix()}`,
          institution_type: "company",
          display_name: "Second House",
          is_house_workspace: true,
        }),
      );
      expect(secondHouse.code).toBe(UNIQUE_VIOLATION);
      expect(secondHouse.constraint).toBe("institutions_house_workspace_unique_idx");
    });
  });

  it("the house workspace migration writes nothing on a rerun and refuses a clash", async () => {
    await inRollback(async (tx) => {
      const migration = readHouseWorkspaceMigration();

      await tx.execute(sql.raw(migration));
      const afterRerun = await rowsOf(
        tx,
        sql`select id from institutions where is_house_workspace`,
      );
      expect(afterRerun).toHaveLength(1);

      await tx.execute(sql`delete from institutions where is_house_workspace`);
      await insertRow(tx, "institutions", {
        slug: "info-lomba",
        institution_type: "company",
        display_name: "Held Elsewhere",
      });
      const slugClash = await refusalOf(tx, (nested) => nested.execute(sql.raw(migration)));
      expect(slugClash.message).toContain("institution slug info-lomba is already held");

      await tx.execute(sql`delete from institutions where slug = 'info-lomba'`);
      await insertRow(tx, "users", {
        id: randomUUID(),
        email: `info-lomba-${uniqueSuffix()}@example.test`,
        username: "info_lomba",
        candidate_verified_at: new Date().toISOString(),
      });
      const usernameClash = await refusalOf(tx, (nested) => nested.execute(sql.raw(migration)));
      expect(usernameClash.message).toContain("username info_lomba is already held");

      const writtenOnClash = await rowsOf(
        tx,
        sql`select id from institutions where slug = 'info-lomba'`,
      );
      expect(writtenOnClash).toHaveLength(0);
    });
  });

  it("a competition never changes channel", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));

      const hostedToRepost = await refusalOf(tx, (nested) =>
        nested.execute(
          sql`update competitions set channel = 'staff_repost' where id = ${hosted.id}`,
        ),
      );
      const repostToHosted = await refusalOf(tx, (nested) =>
        nested.execute(sql`update competitions set channel = 'hosted' where id = ${repost.id}`),
      );
      await tx.execute(sql`update competitions set channel = 'hosted' where id = ${hosted.id}`);
      await tx.execute(
        sql`update competitions set channel = 'staff_repost' where id = ${repost.id}`,
      );

      expect(hostedToRepost.code).toBe(CHECK_VIOLATION);
      expect(hostedToRepost.constraint).toBe("competitions_channel_no_change");
      expect(hostedToRepost.message).toBe(
        "competitions.channel cannot change: hosted -> staff_repost",
      );
      expect(repostToHosted.constraint).toBe("competitions_channel_no_change");
    });

    // The control: the owner connection drops the trigger, so the refusal above comes from the
    // trigger and from nothing else.
    await inDdlRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const update = sql`update competitions set channel = 'staff_repost' where id = ${hosted.id}`;

      const withTrigger = await refusalOf(tx, (nested) => nested.execute(update));
      expect(withTrigger.constraint).toBe("competitions_channel_no_change");

      await tx.execute(sql`drop trigger competitions_channel_no_change on competitions`);
      await tx.execute(update);

      const rows = await rowsOf(tx, sql`select channel from competitions where id = ${hosted.id}`);
      expect(rows[0]!.channel).toBe("staff_repost");
    });
  });

  it("a repost refuses every hosted-only child row", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));

      for (const table of HOSTED_ONLY_CHILD_TABLES) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, table, { competition_id: repost.id }),
        );
        expect(refusal.code, table).toBe(CHECK_VIOLATION);
        expect(refusal.message, table).toBe("repost_not_hosted");
        expect(refusal.constraint, table).toBe(`${table}_repost_not_hosted`);
      }

      const userId = await plantUser(tx);
      const registration = await insertRow(tx, "competition_registrations", {
        competition_id: hosted.id,
        student_id: userId,
        registration_type: "individual",
        status: "confirmed",
      });
      const team = await insertRow(tx, "teams", {
        competition_id: hosted.id,
        name: "Tim Hosted",
        captain_id: userId,
        status: "forming",
      });
      expect(registration.competition_id).toBe(hosted.id);
      expect(team.competition_id).toBe(hosted.id);

      const moved = await refusalOf(tx, (nested) =>
        nested.execute(
          sql`update competition_registrations set competition_id = ${repost.id} where id = ${registration.id}`,
        ),
      );
      expect(moved.message).toBe("repost_not_hosted");
      expect(moved.constraint).toBe("competition_registrations_repost_not_hosted");
    });

    // The control: the owner connection drops the registrations trigger, so the insert that was
    // refused with repost_not_hosted now fails for another reason.
    await inDdlRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const insertRegistration = (db: Tx) =>
        insertRow(db, "competition_registrations", { competition_id: repost.id });

      const withTrigger = await refusalOf(tx, insertRegistration);
      expect(withTrigger.message).toBe("repost_not_hosted");

      await tx.execute(
        sql`drop trigger competition_registrations_repost_not_hosted on competition_registrations`,
      );
      const withoutTrigger = await refusalOf(tx, insertRegistration);

      expect(withoutTrigger.code).toBe(NOT_NULL_VIOLATION);
      expect(withoutTrigger.message).not.toContain("repost_not_hosted");
    });
  });

  it("a saved listing reminder is sent once per close", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const competition = await insertRow(tx, "competitions", draftRepost(institutionId));
      const reminder = (closeAt: string): Row => ({
        competition_id: competition.id,
        user_id: userId,
        reminder_kind: "three_days",
        close_at: closeAt,
        sent_at: "2026-12-01T00:00:00.000Z",
      });
      await insertRow(tx, "saved_listing_reminders", reminder("2027-01-31T16:59:00.000Z"));

      const sameClose = await refusalOf(tx, (nested) =>
        insertRow(nested, "saved_listing_reminders", reminder("2027-01-31T16:59:00.000Z")),
      );
      const laterClose = await insertRow(
        tx,
        "saved_listing_reminders",
        reminder("2027-02-14T16:59:00.000Z"),
      );

      expect(sameClose.code).toBe(UNIQUE_VIOLATION);
      expect(sameClose.constraint).toBe("saved_listing_reminders_pk");
      expect(laterClose.reminder_kind).toBe("three_days");
    });
  });

  it("a repost has at most one approved claim and one open claim per claimant", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const firstClaimant = await plantUser(tx);
      const secondClaimant = await plantUser(tx);
      const thirdClaimant = await plantUser(tx);
      const competition = await insertRow(tx, "competitions", draftRepost(institutionId));
      const claim = (claimantId: string, extra: Row = {}): Row => ({
        competition_id: competition.id,
        claimant_user_id: claimantId,
        method: "staff_check",
        claim_action: "move",
        ...extra,
      });
      const claimWithoutAction: Row = {
        competition_id: competition.id,
        claimant_user_id: thirdClaimant,
        method: "staff_check",
      };
      await insertRow(tx, "repost_claims", claim(firstClaimant, { status: "approved" }));
      await insertRow(tx, "repost_claims", claim(secondClaimant, { status: "pending" }));
      await insertRow(tx, "repost_claims", claim(thirdClaimant, { status: "refused" }));

      const withoutAction = await refusalOf(tx, (nested) =>
        insertRow(nested, "repost_claims", claimWithoutAction),
      );
      const secondApproved = await refusalOf(tx, (nested) =>
        insertRow(nested, "repost_claims", claim(secondClaimant, { status: "approved" })),
      );
      const secondPending = await refusalOf(tx, (nested) =>
        insertRow(nested, "repost_claims", claim(secondClaimant, { status: "pending" })),
      );
      const disputedBesidePending = await refusalOf(tx, (nested) =>
        insertRow(nested, "repost_claims", claim(secondClaimant, { status: "disputed" })),
      );
      const pendingAfterRefused = await insertRow(
        tx,
        "repost_claims",
        claim(thirdClaimant, { status: "pending" }),
      );
      const withoutProof = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "repost_claims",
          claim(firstClaimant, { method: "instagram_bio", status: "refused" }),
        ),
      );

      expect(withoutAction.code).toBe(NOT_NULL_VIOLATION);
      expect(withoutAction.message).toContain("claim_action");
      expect(secondApproved.code).toBe(UNIQUE_VIOLATION);
      expect(secondApproved.constraint).toBe("repost_claims_competition_approved_unique_idx");
      expect(secondPending.code).toBe(UNIQUE_VIOLATION);
      expect(secondPending.constraint).toBe("repost_claims_competition_claimant_open_unique_idx");
      expect(disputedBesidePending.code).toBe(UNIQUE_VIOLATION);
      expect(disputedBesidePending.constraint).toBe(
        "repost_claims_competition_claimant_open_unique_idx",
      );
      expect(pendingAfterRefused.status).toBe("pending");
      expect(withoutProof.code).toBe(CHECK_VIOLATION);
      expect(withoutProof.constraint).toBe("repost_claims_proof_value_chk");
    });
  });
});
