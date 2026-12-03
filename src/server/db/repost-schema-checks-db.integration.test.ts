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
    location: "online",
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

const REPOST_ONLY_CHILD_TABLES = [
  "repost_claims",
  "repost_contacts",
  "repost_takedown_requests",
  "competition_address_redirects",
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

  it("a hosted competition refuses every repost column", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const validValues: Record<string, unknown> = {
        organizer_display_name: "Penyelenggara",
        organizer_website_url: "https://example.test",
        source_platform: "instagram",
        source_platform_other: "Forum Kampus",
        source_account: "@penyelenggara",
        source_taken_on: "2026-12-01",
        original_post_url: "https://example.test/post",
        original_post_url_key: "example.test/post",
        registration_url: "https://example.test/daftar",
        registration_url_key: "example.test/daftar",
        guidebook_url: "https://example.test/panduan",
        poster_r2_key: "repost-posters/hosted.jpg",
        location_city: "Bandung",
        registration_end_has_time: true,
        repost_fee_state: "free",
        repost_fee_basis: "per_person",
        repost_fee_amount: 50000,
        prize_total_amount: 1000000,
        claimed_at: "2026-12-01T00:00:00.000Z",
        claimed_by_user_id: userId,
        taken_down_at: "2026-12-01T00:00:00.000Z",
        taken_down_kind: "staff",
        taken_down_reason: "Permintaan penyelenggara",
        taken_down_by_user_id: userId,
        links_released_at: "2026-12-01T00:00:00.000Z",
        links_released_by_user_id: userId,
      };
      // claimed_by_user_id without claimed_at fails competitions_claimed_by_claimed_at_chk, which
      // Postgres evaluates before the check under test.
      const companions: Record<string, Row> = {
        claimed_by_user_id: { claimed_at: validValues.claimed_at },
      };

      for (const column of REPOST_COLUMNS) {
        expect(validValues[column], column).toBeDefined();
        const extra: Row = { [column]: validValues[column], ...companions[column] };

        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competitions", hostedCompetition(institutionId, extra)),
        );

        expect(refusal.code, column).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, column).toBe("competitions_hosted_no_repost_columns_chk");
      }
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

      const withoutOrganizerOrLocation = await insertRow(
        tx,
        "competitions",
        completePublishedRepost(institutionId, { organizer_display_name: null, location: null }),
      );
      expect(withoutOrganizerOrLocation.status).toBe("published");

      const offlineWithoutCity = await insertRow(
        tx,
        "competitions",
        completePublishedRepost(institutionId, { location: "offline" }),
      );
      expect(offlineWithoutCity.status).toBe("published");

      const onlineWithCity = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          completePublishedRepost(institutionId, { location: "online", location_city: "Semarang" }),
        ),
      );
      expect(onlineWithCity.code).toBe(CHECK_VIOLATION);
      expect(onlineWithCity.constraint).toBe("competitions_repost_published_city_chk");

      const draftWithCityAndNoLocation = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, { location: null, location_city: "Semarang" }),
      );
      expect(draftWithCityAndNoLocation.status).toBe("draft");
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
        {
          label: "date_check_required_at",
          extra: { date_check_required_at: "2026-12-01T00:00:00.000Z" },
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

      // A confirmed participation needs minimum_participant_entries of 1 or more to satisfy
      // competitions_participation_confirmation_state_chk, so the two are refused together.
      const confirmedParticipation = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          completePublishedRepost(institutionId, {
            minimum_participant_entries: 1,
            event_start_at: "2027-03-01T00:00:00.000Z",
            participation_confirmed_at: "2027-02-01T00:00:00.000Z",
          }),
        ),
      );
      expect(confirmedParticipation.code).toBe(CHECK_VIOLATION);
      expect(confirmedParticipation.constraint).toBe("competitions_repost_no_hosted_states_chk");
    });
  });

  it("a repost refuses every fee column, which lives on the cabang", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const feeCases: { label: string; extra: Row }[] = [
        {
          label: "stated with a basis and no amount",
          extra: { repost_fee_state: "stated", repost_fee_basis: "per_person" },
        },
        {
          label: "stated with a zero amount",
          extra: {
            repost_fee_state: "stated",
            repost_fee_basis: "per_person",
            repost_fee_amount: 0,
          },
        },
        {
          label: "free with a basis",
          extra: { repost_fee_state: "free", repost_fee_basis: "per_person" },
        },
        {
          label: "stated with a basis and an amount",
          extra: {
            repost_fee_state: "stated",
            repost_fee_basis: "per_team",
            repost_fee_amount: 50000,
          },
        },
        { label: "not stated", extra: { repost_fee_state: "not_stated" } },
      ];

      for (const { label, extra } of feeCases) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competitions", draftRepost(institutionId, extra)),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, label).toBe("competitions_repost_cabang_columns_retired_chk");
      }

      const withoutFee = await insertRow(tx, "competitions", draftRepost(institutionId));
      expect(withoutFee.repost_fee_state).toBeNull();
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
            channel: "manual_repost",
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

  it("a repost refuses each inconsistent description, source, link, takedown and claim column", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const now = "2026-12-01T00:00:00.000Z";
      const refusedCases: { label: string; extra: Row; constraint: string }[] = [
        {
          label: "description of 501 characters",
          extra: { description: "x".repeat(501) },
          constraint: "competitions_repost_description_length_chk",
        },
        {
          label: "source platform other without text",
          extra: { source_platform: "other" },
          constraint: "competitions_source_platform_other_chk",
        },
        {
          label: "source platform text without other",
          extra: { source_platform: "instagram", source_platform_other: "Forum Kampus" },
          constraint: "competitions_source_platform_other_chk",
        },
        {
          label: "source platform text with no platform",
          extra: { source_platform_other: "Forum Kampus" },
          constraint: "competitions_source_platform_other_chk",
        },
        {
          label: "original post url without key",
          extra: { original_post_url: "https://example.test/post" },
          constraint: "competitions_original_post_url_pair_chk",
        },
        {
          label: "original post url key without url",
          extra: { original_post_url_key: "example.test/post" },
          constraint: "competitions_original_post_url_pair_chk",
        },
        {
          label: "takedown time without kind",
          extra: { taken_down_at: now },
          constraint: "competitions_taken_down_pair_chk",
        },
        {
          label: "takedown kind without time",
          extra: { taken_down_kind: "staff" },
          constraint: "competitions_taken_down_pair_chk",
        },
        {
          label: "takedown reason without a takedown",
          extra: { taken_down_reason: "Permintaan penyelenggara" },
          constraint: "competitions_taken_down_detail_chk",
        },
        {
          label: "takedown by-user without a takedown",
          extra: { taken_down_by_user_id: userId },
          constraint: "competitions_taken_down_detail_chk",
        },
        {
          label: "links released by-user without a release",
          extra: { links_released_by_user_id: userId },
          constraint: "competitions_links_released_by_chk",
        },
        {
          label: "claimed by-user without a claim time",
          extra: { claimed_by_user_id: userId },
          constraint: "competitions_claimed_by_claimed_at_chk",
        },
      ];

      for (const { label, extra, constraint } of refusedCases) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competitions", draftRepost(institutionId, extra)),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, label).toBe(constraint);
      }

      const exactlyAtLimit = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, { description: "x".repeat(500) }),
      );
      const hostedLongDescription = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, { description: "x".repeat(501) }),
      );
      const otherWithText = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, {
          source_platform: "other",
          source_platform_other: "Forum Kampus",
        }),
      );
      const claimed = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, { claimed_at: now, claimed_by_user_id: userId }),
      );

      expect(exactlyAtLimit.id).toBeDefined();
      expect(hostedLongDescription.channel).toBe("hosted");
      expect(otherWithText.source_platform).toBe("other");
      expect(claimed.claimed_by_user_id).toBe(userId);
    });
  });

  it("a published repost refuses a blank required text", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const blankCases: { label: string; extra: Row }[] = [
        { label: "organizer_display_name", extra: { organizer_display_name: "   " } },
        { label: "source_account", extra: { source_account: "" } },
        { label: "registration_url", extra: { registration_url: " " } },
        { label: "registration_url_key", extra: { registration_url_key: "" } },
      ];

      for (const { label, extra } of blankCases) {
        const refusal = await refusalOf(tx, (nested) =>
          insertRow(nested, "competitions", completePublishedRepost(institutionId, extra)),
        );
        expect(refusal.code, label).toBe(CHECK_VIOLATION);
        expect(refusal.constraint, label).toBe("competitions_published_repost_not_blank_chk");
      }

      const blankDraft = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, { organizer_display_name: "   ", source_account: "" }),
      );
      expect(blankDraft.status).toBe("draft");
    });
  });

  it("a poster takedown belongs to a manual repost only", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const now = "2026-12-01T00:00:00.000Z";
      const posterTakedown = { taken_down_at: now, taken_down_kind: "poster" };

      const onStaffRepost = await refusalOf(tx, (nested) =>
        insertRow(nested, "competitions", draftRepost(institutionId, posterTakedown)),
      );
      const onManualRepost = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, { channel: "manual_repost", ...posterTakedown }),
      );
      const staffTakedownOnStaffRepost = await insertRow(
        tx,
        "competitions",
        draftRepost(institutionId, { taken_down_at: now, taken_down_kind: "staff" }),
      );

      expect(onStaffRepost.code).toBe(CHECK_VIOLATION);
      expect(onStaffRepost.constraint).toBe("competitions_poster_takedown_manual_chk");
      expect(onManualRepost.taken_down_kind).toBe("poster");
      expect(staffTakedownOnStaffRepost.taken_down_kind).toBe("staff");
    });
  });

  it("a link is held by one live repost at a time", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const now = "2026-12-01T00:00:00.000Z";
      const firstLinks = completePublishedRepost(institutionId);
      await insertRow(tx, "competitions", firstLinks);

      const sameOriginalPost = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          completePublishedRepost(institutionId, {
            original_post_url_key: firstLinks.original_post_url_key,
          }),
        ),
      );
      const sameRegistration = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          completePublishedRepost(institutionId, {
            registration_url_key: firstLinks.registration_url_key,
          }),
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
          extra: { channel: "manual_repost", taken_down_at: now, taken_down_kind: "poster" },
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
          completePublishedRepost(institutionId, {
            original_post_url_key: first.original_post_url_key,
            registration_url_key: first.registration_url_key,
          }),
        );
        expect(second.id, label).toBeDefined();
      }

      const blockedByOrganizer = completePublishedRepost(institutionId, {
        taken_down_at: now,
        taken_down_kind: "organizer_request",
      });
      await insertRow(tx, "competitions", blockedByOrganizer);
      const afterOrganizerRequest = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competitions",
          completePublishedRepost(institutionId, {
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

  it("lets two drafts hold the same link key", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const link = uniqueLink();
      const sameLink = { registration_url: link.url, registration_url_key: link.key };
      const first = await insertRow(tx, "competitions", draftRepost(institutionId, sameLink));

      const second = await insertRow(tx, "competitions", draftRepost(institutionId, sameLink));

      expect(first.id).toBeDefined();
      expect(second.id).toBeDefined();
      expect(second.id).not.toBe(first.id);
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

      for (const table of HOSTED_ONLY_CHILD_TABLES) {
        const hostedRefusal = await refusalOf(tx, (nested) =>
          insertRow(nested, table, { competition_id: hosted.id }),
        );
        expect(hostedRefusal.code, table).toBe(NOT_NULL_VIOLATION);
        expect(hostedRefusal.message, table).not.toContain("repost_not_hosted");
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
      const decidedClaim = {
        decided_at: "2026-12-01T00:00:00.000Z",
        target_institution_id: institutionId,
      };
      const claim = (claimantId: string, extra: Row = {}): Row => ({
        competition_id: competition.id,
        claimant_user_id: claimantId,
        method: "staff_check",
        claim_action: "move",
        ...(extra.status === "pending" || extra.status === "disputed" ? {} : decidedClaim),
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

  it("a claim holds no email as proof", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const competition = await insertRow(tx, "competitions", draftRepost(institutionId));
      const claimOf = async (proofValue: string, method: string): Promise<Row> => ({
        competition_id: competition.id,
        claimant_user_id: await plantUser(tx),
        method,
        claim_action: "move",
        proof_value: proofValue,
      });

      const wholeEmail = await refusalOf(tx, async (nested) =>
        insertRow(
          nested,
          "repost_claims",
          await claimOf("a@seed.lombakita.local", "organization_email"),
        ),
      );
      const handle = await insertRow(
        tx,
        "repost_claims",
        await claimOf("@handle", "instagram_bio"),
      );
      const domain = await insertRow(
        tx,
        "repost_claims",
        await claimOf("kampus.ac.id", "organization_email"),
      );

      expect(wholeEmail.code).toBe(CHECK_VIOLATION);
      expect(wholeEmail.constraint).toBe("repost_claims_proof_value_not_email_chk");
      expect(handle.proof_value).toBe("@handle");
      expect(domain.proof_value).toBe("kampus.ac.id");
    });
  });

  it("a decided claim carries its decision time and an approved move its target", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const decidedAt = "2026-12-01T00:00:00.000Z";
      const claimOn = async (competitionId: unknown, extra: Row): Promise<Row> => ({
        competition_id: competitionId,
        claimant_user_id: await plantUser(tx),
        method: "staff_check",
        claim_action: "move",
        ...extra,
      });
      const firstRepost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const secondRepost = await insertRow(tx, "competitions", draftRepost(institutionId));

      const refusedWithoutDecidedAt = await refusalOf(tx, async (nested) =>
        insertRow(nested, "repost_claims", await claimOn(firstRepost.id, { status: "refused" })),
      );
      const approvedWithoutDecidedAt = await refusalOf(tx, async (nested) =>
        insertRow(
          nested,
          "repost_claims",
          await claimOn(firstRepost.id, {
            status: "approved",
            claim_action: "take_down",
          }),
        ),
      );
      const approvedMoveWithoutTarget = await refusalOf(tx, async (nested) =>
        insertRow(
          nested,
          "repost_claims",
          await claimOn(firstRepost.id, { status: "approved", decided_at: decidedAt }),
        ),
      );

      const pending = await insertRow(tx, "repost_claims", await claimOn(firstRepost.id, {}));
      const disputed = await insertRow(
        tx,
        "repost_claims",
        await claimOn(firstRepost.id, { status: "disputed" }),
      );
      const refused = await insertRow(
        tx,
        "repost_claims",
        await claimOn(firstRepost.id, { status: "refused", decided_at: decidedAt }),
      );
      const approvedMove = await insertRow(
        tx,
        "repost_claims",
        await claimOn(firstRepost.id, {
          status: "approved",
          decided_at: decidedAt,
          target_institution_id: institutionId,
        }),
      );
      const approvedTakeDown = await insertRow(
        tx,
        "repost_claims",
        await claimOn(secondRepost.id, {
          status: "approved",
          claim_action: "take_down",
          decided_at: decidedAt,
        }),
      );

      expect(refusedWithoutDecidedAt.code).toBe(CHECK_VIOLATION);
      expect(refusedWithoutDecidedAt.constraint).toBe("repost_claims_decided_at_chk");
      expect(approvedWithoutDecidedAt.constraint).toBe("repost_claims_decided_at_chk");
      expect(approvedMoveWithoutTarget.code).toBe(CHECK_VIOLATION);
      expect(approvedMoveWithoutTarget.constraint).toBe("repost_claims_move_target_chk");
      expect(pending.status).toBe("pending");
      expect(disputed.status).toBe("disputed");
      expect(refused.status).toBe("refused");
      expect(approvedMove.target_institution_id).toBe(institutionId);
      expect(approvedTakeDown.target_institution_id).toBeNull();
    });
  });

  describe("hosted-only trigger wiring", () => {
    type TriggerRow = { table_name: string; trigger_type: number; columns: string[] };

    const readTriggersOf = async (tx: Tx, functionName: string): Promise<TriggerRow[]> => {
      const rows = await rowsOf(
        tx,
        sql`select c.relname::text as table_name, t.tgtype::int as trigger_type,
              array_agg(a.attname::text order by a.attname) as columns
            from pg_trigger t
            join pg_proc p on p.oid = t.tgfoid
            join pg_class c on c.oid = t.tgrelid
            join pg_attribute a on a.attrelid = t.tgrelid and a.attnum = any(t.tgattr::int2[])
            where p.proname = ${functionName} and not t.tgisinternal
            group by c.relname, t.oid, t.tgtype
            order by c.relname`,
      );
      return rows as unknown as TriggerRow[];
    };

    const ROW_LEVEL = 1;
    const BEFORE = 2;
    const ON_INSERT = 4;
    const ON_UPDATE = 16;

    const expectInsertAndMoveTriggers = async (
      tx: Tx,
      functionName: string,
      tables: string[],
      column: string,
    ): Promise<void> => {
      const triggers = await readTriggersOf(tx, functionName);

      expect(triggers.map((trigger) => trigger.table_name).sort()).toEqual([...tables].sort());
      for (const trigger of triggers) {
        const label = `${functionName} on ${trigger.table_name}`;
        const expectedBits = ROW_LEVEL | BEFORE | ON_INSERT | ON_UPDATE;
        expect(trigger.trigger_type & expectedBits, label).toBe(expectedBits);
        expect(trigger.columns, label).toEqual([column]);
      }
    };

    it("each hosted-only trigger fires on insert and on a move", async () => {
      await inRollback(async (tx) => {
        await expectInsertAndMoveTriggers(
          tx,
          "competition_child_rejects_repost",
          [...HOSTED_ONLY_CHILD_TABLES, "competition_topics", "competition_prizes"],
          "competition_id",
        );
      });
    });

    it("each repost-only trigger fires on insert and on a move", async () => {
      await inRollback(async (tx) => {
        await expectInsertAndMoveTriggers(
          tx,
          "competition_child_requires_repost",
          [...REPOST_ONLY_CHILD_TABLES, "competition_categories", "competition_repost_images"],
          "competition_id",
        );
      });
    });

    it("each house workspace trigger fires on insert and on a move", async () => {
      await inRollback(async (tx) => {
        await expectInsertAndMoveTriggers(
          tx,
          "institution_child_rejects_house_workspace",
          ["institution_memberships", "institution_invitations"],
          "institution_id",
        );
      });
    });
  });

  it("a repost-only child row refuses a hosted competition", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const rowOn = (table: string, competitionId: unknown): Row => {
        const suffix = uniqueSuffix();
        const rows: Record<string, Row> = {
          repost_claims: {
            competition_id: competitionId,
            claimant_user_id: userId,
            method: "staff_check",
            claim_action: "move",
          },
          repost_contacts: { competition_id: competitionId, name: "Budi" },
          repost_takedown_requests: {
            competition_id: competitionId,
            requester_email: "requester@example.test",
            reason: "Alasan",
            scope: "whole_listing",
          },
          competition_address_redirects: {
            old_institution_slug: `old-${suffix}`,
            old_competition_slug: `old-${suffix}`,
            competition_id: competitionId,
          },
        };
        return rows[table]!;
      };

      for (const table of REPOST_ONLY_CHILD_TABLES) {
        const onHosted = await refusalOf(tx, (nested) =>
          insertRow(nested, table, rowOn(table, hosted.id)),
        );
        expect(onHosted.code, table).toBe(CHECK_VIOLATION);
        expect(onHosted.message, table).toBe("hosted_not_repost");
        expect(onHosted.constraint, table).toBe(`${table}_requires_repost`);

        const onRepost = await insertRow(tx, table, rowOn(table, repost.id));
        expect(onRepost.competition_id, table).toBe(repost.id);

        const moved = await refusalOf(tx, (nested) =>
          nested.execute(
            sql`update ${sql.identifier(table)} set competition_id = ${hosted.id} where competition_id = ${repost.id}`,
          ),
        );
        expect(moved.message, table).toBe("hosted_not_repost");
      }

      const hostedSave = await insertRow(tx, "saved_listing_reminders", {
        competition_id: hosted.id,
        user_id: userId,
        reminder_kind: "three_days",
        close_at: "2027-01-31T16:59:00.000Z",
        sent_at: "2026-12-01T00:00:00.000Z",
      });
      expect(hostedSave.competition_id).toBe(hosted.id);
    });

    // The control: the owner connection drops the contacts trigger, so the insert that was refused
    // with hosted_not_repost now goes through.
    await inDdlRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const insertContact = (db: Tx) =>
        insertRow(db, "repost_contacts", { competition_id: hosted.id, name: "Budi" });

      const withTrigger = await refusalOf(tx, insertContact);
      expect(withTrigger.message).toBe("hosted_not_repost");

      await tx.execute(sql`drop trigger repost_contacts_requires_repost on repost_contacts`);
      const withoutTrigger = await insertContact(tx);

      expect(withoutTrigger.competition_id).toBe(hosted.id);
    });
  });

  it("the house workspace takes no member or invitation and keeps its flag", async () => {
    await inRollback(async (tx) => {
      const houseId = await readHouseWorkspaceId(tx);
      const ordinaryId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const membershipOn = (institutionId: string): Row => ({
        institution_id: institutionId,
        user_id: userId,
        membership_role: "institution_staff",
        status: "active",
      });
      const invitationOn = (institutionId: string): Row => ({
        institution_id: institutionId,
        invited_email: `invitee-${uniqueSuffix()}@example.test`,
        invited_role: "institution_staff",
        token_hash: `token-${uniqueSuffix()}`,
        expires_at: "2027-01-31T16:59:00.000Z",
        invited_by_user_id: userId,
      });

      const membershipOnHouse = await refusalOf(tx, (nested) =>
        insertRow(nested, "institution_memberships", membershipOn(houseId)),
      );
      const invitationOnHouse = await refusalOf(tx, (nested) =>
        insertRow(nested, "institution_invitations", invitationOn(houseId)),
      );
      const membership = await insertRow(tx, "institution_memberships", membershipOn(ordinaryId));
      const invitation = await insertRow(tx, "institution_invitations", invitationOn(ordinaryId));
      const membershipMoved = await refusalOf(tx, (nested) =>
        nested.execute(
          sql`update institution_memberships set institution_id = ${houseId} where id = ${membership.id}`,
        ),
      );
      const invitationMoved = await refusalOf(tx, (nested) =>
        nested.execute(
          sql`update institution_invitations set institution_id = ${houseId} where id = ${invitation.id}`,
        ),
      );
      const flagCleared = await refusalOf(tx, (nested) =>
        nested.execute(
          sql`update institutions set is_house_workspace = false where id = ${houseId}`,
        ),
      );
      const flagSet = await refusalOf(tx, (nested) =>
        nested.execute(
          sql`update institutions set is_house_workspace = true where id = ${ordinaryId}`,
        ),
      );
      await tx.execute(
        sql`update institutions set is_house_workspace = false, display_name = 'Renamed' where id = ${ordinaryId}`,
      );
      await tx.execute(
        sql`update institutions set is_house_workspace = true, display_name = 'Info Lomba' where id = ${houseId}`,
      );

      expect(membershipOnHouse.code).toBe(CHECK_VIOLATION);
      expect(membershipOnHouse.message).toBe("house_workspace_locked");
      expect(membershipOnHouse.constraint).toBe("institution_memberships_house_workspace_locked");
      expect(invitationOnHouse.message).toBe("house_workspace_locked");
      expect(invitationOnHouse.constraint).toBe("institution_invitations_house_workspace_locked");
      expect(membership.institution_id).toBe(ordinaryId);
      expect(invitation.institution_id).toBe(ordinaryId);
      expect(membershipMoved.message).toBe("house_workspace_locked");
      expect(invitationMoved.message).toBe("house_workspace_locked");
      expect(flagCleared.code).toBe(CHECK_VIOLATION);
      expect(flagCleared.message).toBe("house_workspace_locked");
      expect(flagCleared.constraint).toBe("institutions_house_workspace_flag_locked");
      expect(flagSet.message).toBe("house_workspace_locked");
    });

    // The control: the owner connection drops the memberships trigger, so the insert that was
    // refused with house_workspace_locked now goes through.
    await inDdlRollback(async (tx) => {
      const houseId = await readHouseWorkspaceId(tx);
      const userId = await plantUser(tx);
      const insertHouseMembership = (db: Tx) =>
        insertRow(db, "institution_memberships", {
          institution_id: houseId,
          user_id: userId,
          membership_role: "institution_staff",
          status: "active",
        });

      const withTrigger = await refusalOf(tx, insertHouseMembership);
      expect(withTrigger.message).toBe("house_workspace_locked");

      await tx.execute(
        sql`drop trigger institution_memberships_house_workspace_locked on institution_memberships`,
      );
      const withoutTrigger = await insertHouseMembership(tx);

      expect(withoutTrigger.institution_id).toBe(houseId);
    });
  });
});
