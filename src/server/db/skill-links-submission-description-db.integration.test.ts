// @vitest-environment node
//
// What the skill links and submission description migration adds, against a real Postgres: the
// numbering of existing skills, the trigger that gives a skill written without a position its place
// at the end, the description and its length check, and profile_skill_links with its keys, checks
// and indexes. Each case runs inside a transaction that is always rolled back, and a refusal runs in
// a nested transaction so the outer one stays usable for the next statement. The database is the
// guard here, so the writes are direct and no service builds them.
//
// The trigger case and the cross-account case run on the DDL connection, so a reading can drop the
// trigger or a key there: dropping either needs the table owner and the app role cannot.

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

const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";

const MIGRATION_FILE = resolve(
  process.cwd(),
  "drizzle/0113_skill_links_submission_description.sql",
);

const migrationStatements = (): string[] =>
  readFileSync(MIGRATION_FILE, "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim());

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

const plantUser = async (tx: Tx): Promise<string> => {
  const id = randomUUID();
  await insertRow(tx, "users", {
    id,
    email: `skill-links-${id}@example.test`,
    username: `skill_links_${id.slice(0, 8)}`,
    candidate_verified_at: new Date().toISOString(),
  });
  return id;
};

const plantCompetitionWithCabang = async (
  tx: Tx,
): Promise<{ competitionId: string; categoryId: string }> => {
  const institution = await insertRow(tx, "institutions", {
    slug: `skill-links-${uniqueSuffix()}`,
    institution_type: "company",
    display_name: `Skill Links ${uniqueSuffix()}`,
  });
  const competition = await insertRow(tx, "competitions", {
    institution_id: institution.id,
    slug: `skill-links-${uniqueSuffix()}`,
    title: "Lomba Skill Links",
    status: "draft",
  });
  const cabang = await insertRow(tx, "competition_categories", {
    competition_id: competition.id,
    position: 0,
    title: "Cabang Skill Links",
  });
  return { competitionId: String(competition.id), categoryId: String(cabang.id) };
};

const plantSkill = (tx: Tx, userId: string, name: string, position = 1): Promise<Row> =>
  insertRow(tx, "profile_skills", { user_id: userId, name, position });

const plantExperience = (tx: Tx, userId: string, title: string): Promise<Row> =>
  insertRow(tx, "profile_experiences", { user_id: userId, title });

const plantCertification = (tx: Tx, userId: string, name: string): Promise<Row> =>
  insertRow(tx, "profile_certifications", { user_id: userId, name });

const plantLink = (tx: Tx, row: Row): Promise<Row> => insertRow(tx, "profile_skill_links", row);

type OwnedItems = {
  userId: string;
  skillId: string;
  experienceId: string;
  certificationId: string;
};

const plantOwnedItems = async (tx: Tx, label: string): Promise<OwnedItems> => {
  const userId = await plantUser(tx);
  const skill = await plantSkill(tx, userId, `Keahlian ${label}`);
  const experience = await plantExperience(tx, userId, `Pengalaman ${label}`);
  const certification = await plantCertification(tx, userId, `Sertifikat ${label}`);
  return {
    userId,
    skillId: String(skill.id),
    experienceId: String(experience.id),
    certificationId: String(certification.id),
  };
};

const linkCountOf = async (tx: Tx, userId: string): Promise<number> => {
  const rows = await rowsOf(
    tx,
    sql`select count(*)::int as total from profile_skill_links where user_id = ${userId}`,
  );
  return Number(rows[0]!.total);
};

describe.skipIf(skipWithoutDatabase)("skill links and submission description", () => {
  it("the migration numbers each account's skills by name, case-insensitive", async () => {
    await inRollback(async (tx) => {
      const firstUser = await plantUser(tx);
      const secondUser = await plantUser(tx);
      for (const name of ["excel", "Bahasa", "canva"]) await plantSkill(tx, firstUser, name, 9);
      for (const name of ["Zoom", "audit"]) await plantSkill(tx, secondUser, name, 9);
      const numbering = migrationStatements().filter((statement) =>
        statement.includes('UPDATE "profile_skills"'),
      );

      expect(numbering).toHaveLength(1);
      await tx.execute(sql.raw(numbering[0]!));
      const readOrder = async (userId: string) =>
        (
          await rowsOf(
            tx,
            sql`select name, position from profile_skills where user_id = ${userId} order by position`,
          )
        ).map((row) => [row.name, row.position]);

      expect({ first: await readOrder(firstUser), second: await readOrder(secondUser) }).toEqual({
        first: [
          ["Bahasa", 1],
          ["canva", 2],
          ["excel", 3],
        ],
        second: [
          ["audit", 1],
          ["Zoom", 2],
        ],
      });
    });
  });

  it("a skill written without a position goes after the account's last skill", async () => {
    await inDdlRollback(async (tx) => {
      const firstUser = await plantUser(tx);
      const secondUser = await plantUser(tx);
      await plantSkill(tx, firstUser, "Satu", 1);
      await plantSkill(tx, firstUser, "Dua", 2);

      const afterLast = await insertRow(tx, "profile_skills", {
        user_id: firstUser,
        name: "Tiga",
      });
      const firstOfSecondUser = await insertRow(tx, "profile_skills", {
        user_id: secondUser,
        name: "Pertama",
      });
      const named = await insertRow(tx, "profile_skills", {
        user_id: firstUser,
        name: "Tujuh",
        position: 7,
      });

      expect({
        afterLast: afterLast.position,
        firstOfSecondUser: firstOfSecondUser.position,
        named: named.position,
      }).toEqual({ afterLast: 3, firstOfSecondUser: 1, named: 7 });
    });
  });

  it("the columns, checks and indexes after the migration", async () => {
    await inRollback(async (tx) => {
      const columns = await rowsOf(
        tx,
        sql`select table_name, column_name, data_type, is_nullable from information_schema.columns
          where (table_name = 'profile_skills' and column_name = 'position')
             or (table_name = 'competition_submissions' and column_name = 'description')
          order by table_name`,
      );
      const indexes = await rowsOf(
        tx,
        sql`select indexname, indexdef from pg_indexes
          where indexname in (
            'profile_skills_id_user_id_unique_idx',
            'profile_experiences_id_user_id_unique_idx',
            'profile_certifications_id_user_id_unique_idx',
            'profile_skill_links_user_id_idx',
            'profile_skill_links_experience_id_idx',
            'profile_skill_links_certification_id_idx',
            'profile_skill_links_skill_experience_unique_idx',
            'profile_skill_links_skill_certification_unique_idx'
          )
          order by indexname`,
      );
      const definitionOf = (name: string): string =>
        String(indexes.find((index) => index.indexname === name)?.indexdef ?? "");

      expect(columns).toEqual([
        {
          table_name: "competition_submissions",
          column_name: "description",
          data_type: "text",
          is_nullable: "YES",
        },
        {
          table_name: "profile_skills",
          column_name: "position",
          data_type: "integer",
          is_nullable: "NO",
        },
      ]);
      for (const [name, table] of [
        ["profile_skills_id_user_id_unique_idx", "profile_skills"],
        ["profile_experiences_id_user_id_unique_idx", "profile_experiences"],
        ["profile_certifications_id_user_id_unique_idx", "profile_certifications"],
      ]) {
        expect(definitionOf(name!)).toContain(`CREATE UNIQUE INDEX ${name} ON public.${table}`);
        expect(definitionOf(name!)).toContain("(id, user_id)");
      }
      expect(definitionOf("profile_skill_links_user_id_idx")).toContain("(user_id)");
      expect(definitionOf("profile_skill_links_experience_id_idx")).toContain("(experience_id)");
      expect(definitionOf("profile_skill_links_certification_id_idx")).toContain(
        "(certification_id)",
      );
      expect(definitionOf("profile_skill_links_skill_experience_unique_idx")).toContain(
        "UNIQUE INDEX",
      );
      expect(definitionOf("profile_skill_links_skill_experience_unique_idx")).toContain(
        "(skill_id, experience_id)",
      );
      expect(definitionOf("profile_skill_links_skill_certification_unique_idx")).toContain(
        "UNIQUE INDEX",
      );
      expect(definitionOf("profile_skill_links_skill_certification_unique_idx")).toContain(
        "(skill_id, certification_id)",
      );
    });
  });

  it("a description is at most 2,000 characters", async () => {
    await inRollback(async (tx) => {
      const cabang = await plantCompetitionWithCabang(tx);
      const plantSubmission = async (description: string | null): Promise<Row> => {
        const userId = await plantUser(tx);
        const registration = await insertRow(tx, "competition_registrations", {
          competition_id: cabang.competitionId,
          category_id: cabang.categoryId,
          student_id: userId,
        });
        return insertRow(tx, "competition_submissions", {
          registration_id: registration.id,
          submitted_by_id: userId,
          file_key: "submissions/skill-links.pdf",
          file_name: "skill-links.pdf",
          description,
        });
      };

      const atLimit = await plantSubmission("x".repeat(2000));
      const cleared = await plantSubmission(null);
      const overLimit = await refusalOf(tx, () => plantSubmission("x".repeat(2001)));

      expect({
        atLimit: String(atLimit.description).length,
        cleared: cleared.description,
        overLimit,
      }).toEqual({
        atLimit: 2000,
        cleared: null,
        overLimit: {
          code: CHECK_VIOLATION,
          constraint: "competition_submissions_description_length_chk",
        },
      });
    });
  });

  it("a link names exactly one item", async () => {
    await inRollback(async (tx) => {
      const owned = await plantOwnedItems(tx, "satu");
      const base = { user_id: owned.userId, skill_id: owned.skillId };

      const neither = await refusalOf(tx, (nested) => plantLink(nested, base));
      const both = await refusalOf(tx, (nested) =>
        plantLink(nested, {
          ...base,
          experience_id: owned.experienceId,
          certification_id: owned.certificationId,
        }),
      );
      const experienceOnly = await plantLink(tx, { ...base, experience_id: owned.experienceId });
      const certificationOnly = await plantLink(tx, {
        ...base,
        certification_id: owned.certificationId,
      });

      const oneItemRefusal = {
        code: CHECK_VIOLATION,
        constraint: "profile_skill_links_one_item_chk",
      };
      expect({ neither, both }).toEqual({ neither: oneItemRefusal, both: oneItemRefusal });
      expect(experienceOnly.certification_id).toBeNull();
      expect(certificationOnly.experience_id).toBeNull();
    });
  });

  it("a link is one per skill and item", async () => {
    await inRollback(async (tx) => {
      const owned = await plantOwnedItems(tx, "dua");
      const base = { user_id: owned.userId, skill_id: owned.skillId };
      await plantLink(tx, { ...base, experience_id: owned.experienceId });
      await plantLink(tx, { ...base, certification_id: owned.certificationId });

      const experienceTwice = await refusalOf(tx, (nested) =>
        plantLink(nested, { ...base, experience_id: owned.experienceId }),
      );
      const certificationTwice = await refusalOf(tx, (nested) =>
        plantLink(nested, { ...base, certification_id: owned.certificationId }),
      );

      expect({ experienceTwice, certificationTwice }).toEqual({
        experienceTwice: {
          code: UNIQUE_VIOLATION,
          constraint: "profile_skill_links_skill_experience_unique_idx",
        },
        certificationTwice: {
          code: UNIQUE_VIOLATION,
          constraint: "profile_skill_links_skill_certification_unique_idx",
        },
      });
    });
  });

  it("the database refuses a link across accounts", async () => {
    await inDdlRollback(async (tx) => {
      const accountA = await plantOwnedItems(tx, "A");
      const accountB = await plantOwnedItems(tx, "B");

      const skillAWithExperienceB = await refusalOf(tx, (nested) =>
        plantLink(nested, {
          user_id: accountA.userId,
          skill_id: accountA.skillId,
          experience_id: accountB.experienceId,
        }),
      );
      const experienceBWithSkillA = await refusalOf(tx, (nested) =>
        plantLink(nested, {
          user_id: accountB.userId,
          skill_id: accountA.skillId,
          experience_id: accountB.experienceId,
        }),
      );
      const skillAWithCertificationB = await refusalOf(tx, (nested) =>
        plantLink(nested, {
          user_id: accountA.userId,
          skill_id: accountA.skillId,
          certification_id: accountB.certificationId,
        }),
      );

      expect({ skillAWithExperienceB, experienceBWithSkillA, skillAWithCertificationB }).toEqual({
        skillAWithExperienceB: {
          code: FOREIGN_KEY_VIOLATION,
          constraint: "profile_skill_links_experience_fk",
        },
        experienceBWithSkillA: {
          code: FOREIGN_KEY_VIOLATION,
          constraint: "profile_skill_links_skill_fk",
        },
        skillAWithCertificationB: {
          code: FOREIGN_KEY_VIOLATION,
          constraint: "profile_skill_links_certification_fk",
        },
      });
    });
  });

  it("a link goes with its skill, its item or its account", async () => {
    await inRollback(async (tx) => {
      const owned = await plantOwnedItems(tx, "tiga");
      const secondSkill = await plantSkill(tx, owned.userId, "Keahlian kedua", 2);
      const thirdSkill = await plantSkill(tx, owned.userId, "Keahlian ketiga", 3);
      const secondSkillId = String(secondSkill.id);
      const thirdSkillId = String(thirdSkill.id);
      const base = { user_id: owned.userId };
      await plantLink(tx, { ...base, skill_id: owned.skillId, experience_id: owned.experienceId });
      await plantLink(tx, {
        ...base,
        skill_id: secondSkillId,
        certification_id: owned.certificationId,
      });
      await plantLink(tx, { ...base, skill_id: thirdSkillId, experience_id: owned.experienceId });

      await tx.execute(sql`delete from profile_skills where id = ${owned.skillId}`);
      const afterSkillDeleted = await linkCountOf(tx, owned.userId);

      await tx.execute(sql`delete from profile_experiences where id = ${owned.experienceId}`);
      const afterExperienceDeleted = {
        links: await linkCountOf(tx, owned.userId),
        skills: await rowsOf(tx, sql`select 1 from profile_skills where id = ${thirdSkillId}`),
      };

      await tx.execute(sql`delete from profile_certifications where id = ${owned.certificationId}`);
      const afterCertificationDeleted = await linkCountOf(tx, owned.userId);

      const accountOwned = await plantOwnedItems(tx, "empat");
      await plantLink(tx, {
        user_id: accountOwned.userId,
        skill_id: accountOwned.skillId,
        experience_id: accountOwned.experienceId,
      });
      await tx.execute(sql`delete from users where id = ${accountOwned.userId}`);
      const afterAccountDeleted = await linkCountOf(tx, accountOwned.userId);

      expect({
        afterSkillDeleted,
        afterExperienceDeletedLinks: afterExperienceDeleted.links,
        skillKept: afterExperienceDeleted.skills.length,
        afterCertificationDeleted,
        afterAccountDeleted,
      }).toEqual({
        afterSkillDeleted: 2,
        afterExperienceDeletedLinks: 1,
        skillKept: 1,
        afterCertificationDeleted: 0,
        afterAccountDeleted: 0,
      });
    });
  });
});
