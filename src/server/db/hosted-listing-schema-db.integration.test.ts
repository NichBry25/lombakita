// @vitest-environment node
//
// What a hosted competition may now hold in the shared image and contact tables, its guidebook
// link and city, the per-wave fee acknowledgement and consent tables, the two cabang cancel checks
// that no longer pass an empty minimum, and the contact backfill and mirror trigger, against a real
// Postgres. Each case runs inside a transaction that is always rolled back, and a refusal runs in a
// nested transaction so the outer one stays usable for the next statement. The database is the
// guard here, so the writes are direct and no service builds them.
//
// The backfill runs on the DDL connection in its own rolled-back transaction, because the migration
// file drops and recreates triggers.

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
const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const INVALID_TEXT_REPRESENTATION = "22P02";

const CONTACT_BACKFILL_MIGRATION = resolve(
  process.cwd(),
  "drizzle/0108_hosted_contact_backfill.sql",
);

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

const plantInstitutionNamed = async (tx: Tx, displayName: string): Promise<string> => {
  const row = await insertRow(tx, "institutions", {
    slug: `hosted-listing-${uniqueSuffix()}`,
    institution_type: "company",
    display_name: displayName,
  });
  return String(row.id);
};

const plantInstitution = (tx: Tx): Promise<string> =>
  plantInstitutionNamed(tx, `Hosted Listing ${uniqueSuffix()}`);

const plantUser = async (tx: Tx): Promise<string> => {
  const id = randomUUID();
  await insertRow(tx, "users", {
    id,
    email: `hosted-listing-${id}@example.test`,
    username: `hosted_listing_${id.slice(0, 8)}`,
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
    asks_consent: false,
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

const hostCheckRow = (userId: string, competitionId: unknown): Row => ({
  user_id: userId,
  full_name: "Budi Host",
  mobile_number: "6281234567890",
  status: "pending_review",
  competition_id: competitionId,
});

type ConsentParties = {
  checkId: unknown;
  competitionId: unknown;
  categoryId: unknown;
  userId: string;
  feeRuleId: string;
};

const consentRow = (parties: ConsentParties, extra: Row = {}): Row => ({
  check_id: parties.checkId,
  competition_id: parties.competitionId,
  category_id: parties.categoryId,
  wave_position: 0,
  fee_rule_id: parties.feeRuleId,
  fee_basis_points: 250,
  fee_flat_amount: 0,
  fee_amount: 50000,
  consented_by_user_id: parties.userId,
  ...extra,
});

const acknowledgementRow = (
  competitionId: unknown,
  parties: { institutionId: string; userId: string; feeRuleId: string },
  categoryId: unknown,
  extra: Row = {},
): Row => ({
  competition_id: competitionId,
  category_id: categoryId,
  institution_id: parties.institutionId,
  acknowledged_by_user_id: parties.userId,
  fee_rule_id: parties.feeRuleId,
  fee_basis_points: 250,
  fee_flat_amount: 0,
  fee_amount: 50000,
  fee_currency: "IDR",
  ...extra,
});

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

const mirroredContactsOf = (tx: Tx, competitionId: unknown): Promise<Row[]> =>
  rowsOf(
    tx,
    sql`select * from competition_contacts where id = ${`organizer-contact-${competitionId}`}`,
  );

const setOrganizerContact = (
  tx: Tx,
  competitionId: unknown,
  kind: string | null,
  value: string | null,
) =>
  tx.execute(
    sql`update competitions
      set organizer_contact_kind = ${kind}::organizer_contact_kind, organizer_contact_value = ${value}
      where id = ${competitionId}`,
  );

const contactBackfillStatements = (): string[] =>
  readFileSync(CONTACT_BACKFILL_MIGRATION, "utf8")
    .split(/^--> statement-breakpoint$/m)
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");

const runContactBackfill = async (tx: Tx): Promise<void> => {
  for (const statement of contactBackfillStatements()) {
    await tx.execute(sql.raw(statement));
  }
};

describe.skipIf(skipWithoutDatabase)("hosted listing schema", () => {
  it("a hosted competition holds an image and a contact", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));

      await insertRow(tx, "competition_images", {
        competition_id: hosted.id,
        r2_key: `repost-posters/${hosted.id}/a.jpg`,
        position: 0,
      });
      await insertRow(tx, "competition_contacts", { competition_id: hosted.id, name: "Budi" });

      expect(await countRowsWhere(tx, "competition_images", "competition_id", hosted.id)).toBe(1);
      expect(await countRowsWhere(tx, "competition_contacts", "competition_id", hosted.id)).toBe(1);
    });
  });

  it("a hosted competition keeps a guidebook link and a city", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);

      const hosted = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, {
          guidebook_url: "https://example.com/panduan.pdf",
          location_city: "Bandung",
        }),
      );

      expect(hosted.guidebook_url).toBe("https://example.com/panduan.pdf");
      expect(hosted.location_city).toBe("Bandung");
    });
  });

  it("a cabang cancel needs a minimum even when the minimum is empty", async () => {
    const R = new Date("2027-02-12T03:00:00.000Z");
    const closeSettings: Row = {
      registration_end_at: R.toISOString(),
      registration_end_has_time: true,
      minimum_participant_entries: null,
    };

    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));

      const cancelWithNoMinimum = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competition_categories",
          categoryRow(hosted.id, 0, {
            ...closeSettings,
            cancellation_reason: "insufficient_participants",
            cancelled_at: isoAfter(R, DAY_MS),
          }),
        ),
      );
      const confirmationWithNoMinimum = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "competition_categories",
          categoryRow(hosted.id, 0, {
            ...closeSettings,
            participation_confirmed_at: isoAfter(R, DAY_MS),
          }),
        ),
      );

      expect(cancelWithNoMinimum.code).toBe(CHECK_VIOLATION);
      expect(cancelWithNoMinimum.constraint).toBe("competition_categories_cancellation_window_chk");
      expect(confirmationWithNoMinimum.code).toBe(CHECK_VIOLATION);
      expect(confirmationWithNoMinimum.constraint).toBe(
        "competition_categories_participation_confirmation_chk",
      );
    });
  });

  it("a fee consent row names a cabang of its own competition", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const feeRuleId = await plantFeeRule(tx);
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
      const check = await insertRow(
        tx,
        "recruiter_verification_submissions",
        hostCheckRow(userId, competitionA.id),
      );
      const parties = { checkId: check.id, competitionId: competitionA.id, userId, feeRuleId };

      const consentOnOtherCabang = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "host_check_fee_consents",
          consentRow({ ...parties, categoryId: cabangB.id }),
        ),
      );
      const ownConsent = await insertRow(
        tx,
        "host_check_fee_consents",
        consentRow({ ...parties, categoryId: cabangA.id }),
      );

      expect(consentOnOtherCabang.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(consentOnOtherCabang.constraint).toBe("host_check_fee_consents_category_fk");
      expect(ownConsent.category_id).toBe(cabangA.id);
    });
  });

  it("a fee consent row holds a positive amount and a wave position from 0 to 4", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const feeRuleId = await plantFeeRule(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const cabang = await insertRow(tx, "competition_categories", categoryRow(hosted.id, 0));
      const check = await insertRow(
        tx,
        "recruiter_verification_submissions",
        hostCheckRow(userId, hosted.id),
      );
      const parties = {
        checkId: check.id,
        competitionId: hosted.id,
        categoryId: cabang.id,
        userId,
        feeRuleId,
      };

      const zeroAmount = await refusalOf(tx, (nested) =>
        insertRow(nested, "host_check_fee_consents", consentRow(parties, { fee_amount: 0 })),
      );
      const waveFive = await refusalOf(tx, (nested) =>
        insertRow(nested, "host_check_fee_consents", consentRow(parties, { wave_position: 5 })),
      );
      await insertRow(tx, "host_check_fee_consents", consentRow(parties));
      const sameWaveAgain = await refusalOf(tx, (nested) =>
        insertRow(nested, "host_check_fee_consents", consentRow(parties)),
      );

      expect(zeroAmount.code).toBe(CHECK_VIOLATION);
      expect(zeroAmount.constraint).toBe("host_check_fee_consents_fee_amount_chk");
      expect(waveFive.code).toBe(CHECK_VIOLATION);
      expect(waveFive.constraint).toBe("host_check_fee_consents_wave_position_chk");
      expect(sameWaveAgain.code).toBe(UNIQUE_VIOLATION);
      expect(sameWaveAgain.constraint).toBe(
        "host_check_fee_consents_check_category_wave_unique_idx",
      );
    });
  });

  it("a fee acknowledgement may carry a wave position from 0 to 4", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const feeRuleId = await plantFeeRule(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const cabang = await insertRow(tx, "competition_categories", categoryRow(hosted.id, 0));
      const parties = { institutionId, userId, feeRuleId };

      const waveFour = await insertRow(
        tx,
        "finance_fee_disclosure_acknowledgements",
        acknowledgementRow(hosted.id, parties, cabang.id, { wave_position: 4 }),
      );
      const waveFive = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "finance_fee_disclosure_acknowledgements",
          acknowledgementRow(hosted.id, parties, cabang.id, { wave_position: 5 }),
        ),
      );
      const noWave = await insertRow(
        tx,
        "finance_fee_disclosure_acknowledgements",
        acknowledgementRow(hosted.id, parties, cabang.id, { wave_position: null }),
      );

      expect(waveFour.wave_position).toBe(4);
      expect(waveFive.code).toBe(CHECK_VIOLATION);
      expect(waveFive.constraint).toBe("finance_fee_disclosure_acknowledgements_wave_position_chk");
      expect(noWave.wave_position).toBeNull();
    });
  });

  it("the consent role columns refuse an institution member", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const feeRuleId = await plantFeeRule(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const cabang = await insertRow(tx, "competition_categories", categoryRow(hosted.id, 0));
      const check = await insertRow(
        tx,
        "recruiter_verification_submissions",
        hostCheckRow(userId, hosted.id),
      );
      const consentParties = {
        checkId: check.id,
        competitionId: hosted.id,
        categoryId: cabang.id,
        userId,
        feeRuleId,
      };
      const acknowledgementParties = { institutionId, userId, feeRuleId };

      const memberConsent = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "host_check_fee_consents",
          consentRow(consentParties, { consented_by_role: "institution_member" }),
        ),
      );
      const memberAcknowledgement = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "finance_fee_disclosure_acknowledgements",
          acknowledgementRow(hosted.id, acknowledgementParties, cabang.id, {
            acknowledged_by_role: "institution_member",
          }),
        ),
      );
      const consentWithoutRole = await insertRow(
        tx,
        "host_check_fee_consents",
        consentRow(consentParties),
      );
      const acknowledgementWithoutRole = await insertRow(
        tx,
        "finance_fee_disclosure_acknowledgements",
        acknowledgementRow(hosted.id, acknowledgementParties, cabang.id),
      );

      expect(memberConsent.code).toBe(CHECK_VIOLATION);
      expect(memberConsent.constraint).toBe("host_check_fee_consents_consented_by_role_chk");
      expect(memberAcknowledgement.code).toBe(CHECK_VIOLATION);
      expect(memberAcknowledgement.constraint).toBe(
        "finance_fee_disclosure_acknowledgements_role_chk",
      );
      expect(consentWithoutRole.consented_by_role).toBe("institution_owner");
      expect(acknowledgementWithoutRole.acknowledged_by_role).toBe("institution_owner");
    });
  });

  it("a value outside the two is refused by Postgres on each of the three columns", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const feeRuleId = await plantFeeRule(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const cabang = await insertRow(tx, "competition_categories", categoryRow(hosted.id, 0));
      const check = await insertRow(
        tx,
        "recruiter_verification_submissions",
        hostCheckRow(userId, hosted.id),
      );
      const checkConsent = consentRow(
        {
          checkId: check.id,
          competitionId: hosted.id,
          categoryId: cabang.id,
          userId,
          feeRuleId,
        },
        { consented_language: "fr" },
      );
      const ruleConsent = {
        institution_id: institutionId,
        fee_rule_id: feeRuleId,
        consented_by_user_id: userId,
        consented_by_role: "institution_owner",
        consented_language: "fr",
        fee_basis_points: 250,
        fee_flat_amount: 0,
        currency: "IDR",
      };
      const acknowledgement = acknowledgementRow(
        hosted.id,
        { institutionId, userId, feeRuleId },
        cabang.id,
        { acknowledged_language: "fr" },
      );

      const refusals = [
        await refusalOf(tx, (nested) => insertRow(nested, "host_check_fee_consents", checkConsent)),
        await refusalOf(tx, (nested) =>
          insertRow(nested, "finance_fee_rule_consents", ruleConsent),
        ),
        await refusalOf(tx, (nested) =>
          insertRow(nested, "finance_fee_disclosure_acknowledgements", acknowledgement),
        ),
      ];

      for (const refusal of refusals) {
        expect(refusal.code).toBe(INVALID_TEXT_REPRESENTATION);
        expect(refusal.message).toBe('invalid input value for enum app_language: "fr"');
      }
    });
  });

  it("a user named by a fee consent cannot be deleted while the row stays", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const checkOwnerId = await plantUser(tx);
      const consentingUserId = await plantUser(tx);
      const feeRuleId = await plantFeeRule(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));
      const cabang = await insertRow(tx, "competition_categories", categoryRow(hosted.id, 0));
      const check = await insertRow(
        tx,
        "recruiter_verification_submissions",
        hostCheckRow(checkOwnerId, hosted.id),
      );
      await insertRow(
        tx,
        "host_check_fee_consents",
        consentRow({
          checkId: check.id,
          competitionId: hosted.id,
          categoryId: cabang.id,
          userId: consentingUserId,
          feeRuleId,
        }),
      );

      const deletion = await refusalOf(tx, (nested) =>
        nested.execute(sql`delete from users where id = ${consentingUserId}`),
      );

      expect(deletion.code).toBe(FOREIGN_KEY_VIOLATION);
      expect(deletion.message).toContain("host_check_fee_consents");
      expect(await countRowsWhere(tx, "host_check_fee_consents", "check_id", check.id)).toBe(1);
    });
  });

  it("the contact backfill copies a phone or WhatsApp organizer contact", async () => {
    await inDdlRollback(async (tx) => {
      const displayName = `Institusi Panjang ${"x".repeat(120)}`.slice(0, 120);
      const institutionId = await plantInstitutionNamed(tx, displayName);
      const whatsapp = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, {
          organizer_contact_kind: "whatsapp",
          organizer_contact_value: "6281234567890",
        }),
      );
      const email = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, {
          organizer_contact_kind: "email",
          organizer_contact_value: "a@seed.lombakita.local",
        }),
      );
      const deleted = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, {
          organizer_contact_kind: "phone",
          organizer_contact_value: "6280000000000",
          deleted_at: new Date().toISOString(),
        }),
      );
      const repost = await insertRow(tx, "competitions", draftRepost(institutionId));

      await runContactBackfill(tx);

      const copied = await mirroredContactsOf(tx, whatsapp.id);
      expect(copied).toHaveLength(1);
      expect(copied[0]!.id).toBe(`organizer-contact-${whatsapp.id}`);
      expect(copied[0]!.competition_id).toBe(whatsapp.id);
      expect(copied[0]!.name).toBe(displayName.slice(0, 100));
      expect(copied[0]!.phone).toBe("6281234567890");
      expect(copied[0]!.role_label).toBe("Panitia");
      expect(copied[0]!.sort_order).toBe(0);
      expect(await countRowsWhere(tx, "competition_contacts", "competition_id", email.id)).toBe(0);
      expect(await countRowsWhere(tx, "competition_contacts", "competition_id", deleted.id)).toBe(
        0,
      );
      expect(await countRowsWhere(tx, "competition_contacts", "competition_id", repost.id)).toBe(0);
    });
  });

  it("the mirror trigger follows a contact the previous deployment writes", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const hosted = await insertRow(tx, "competitions", hostedCompetition(institutionId));

      await setOrganizerContact(tx, hosted.id, "phone", "6281111111111");
      const created = await mirroredContactsOf(tx, hosted.id);
      await setOrganizerContact(tx, hosted.id, "phone", "6282222222222");
      const updated = await mirroredContactsOf(tx, hosted.id);
      await setOrganizerContact(tx, hosted.id, "email", "a@seed.lombakita.local");
      const afterEmail = await mirroredContactsOf(tx, hosted.id);
      await setOrganizerContact(tx, hosted.id, "phone", "6281111111111");
      const recreated = await mirroredContactsOf(tx, hosted.id);
      await setOrganizerContact(tx, hosted.id, null, null);
      const afterNull = await mirroredContactsOf(tx, hosted.id);

      expect(created).toHaveLength(1);
      expect(created[0]!.id).toBe(`organizer-contact-${hosted.id}`);
      expect(created[0]!.phone).toBe("6281111111111");
      expect(updated).toHaveLength(1);
      expect(updated[0]!.phone).toBe("6282222222222");
      expect(afterEmail).toHaveLength(0);
      expect(recreated).toHaveLength(1);
      expect(afterNull).toHaveLength(0);
    });

    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const insertedWithContact = await insertRow(
        tx,
        "competitions",
        hostedCompetition(institutionId, {
          organizer_contact_kind: "phone",
          organizer_contact_value: "6283333333333",
        }),
      );
      const afterInsert = await mirroredContactsOf(tx, insertedWithContact.id);

      await tx.execute(
        sql`update competitions set title = 'Judul Baru' where id = ${insertedWithContact.id}`,
      );
      const afterTitleChange = await mirroredContactsOf(tx, insertedWithContact.id);

      expect(afterInsert).toHaveLength(0);
      expect(afterTitleChange).toHaveLength(0);
    });
  });
});
