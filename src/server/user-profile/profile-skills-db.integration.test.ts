// @vitest-environment node
//
// THE ORDER OF A PROFILE'S SKILLS AND THEIR LINKS TO EXPERIENCES AND CERTIFICATIONS, AGAINST A REAL
// POSTGRES.
//
// Every skill, experience and certification is written through addSkill, addExperience and
// addCertification, and every link through linkSkillToItem, unless a test says otherwise. Every
// test runs in a transaction that is always rolled back.

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { and, eq, inArray, TransactionRollbackError } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  ProfileCollectionError,
  type ExperienceInput,
} from "@/server/user-profile/profile-collections-core";
import {
  addCertification,
  addExperience,
  addSkill,
  deleteExperience,
  deleteSkill,
  getProfileCollections,
  linkSkillToItem,
  reorderSkills,
  unlinkSkillFromItem,
} from "@/server/user-profile/profile-collections-service";
import { getOwnerProfile, getPublicProfile } from "@/server/user-profile/profile-service";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const createAccount = async (tx: Database) => {
  const suffix = crypto.randomUUID();
  const [account] = await tx
    .insert(schema.users)
    .values({
      email: `${suffix}@example.test`,
      username: `sk-${suffix}`,
      name: "Siti Aminah",
      role: "candidate",
      candidateVerifiedAt: new Date(),
      emailVerified: new Date(),
    })
    .returning({ id: schema.users.id, username: schema.users.username });
  if (!account) throw new Error("Account fixture was not inserted");
  return account;
};

const experienceInput = (title: string): ExperienceInput => ({
  title,
  organizationName: null,
  location: null,
  startDate: null,
  endDate: null,
  isCurrent: false,
  description: null,
});

const certificationInput = (name: string) => ({
  name,
  issuer: null,
  issueDate: null,
  expiryDate: null,
  credentialId: null,
  credentialUrl: null,
});

const skillNamesOf = async (tx: Database, userId: string): Promise<string[]> => {
  const { skills } = await getProfileCollections(userId, tx);
  return skills.map((skill) => skill.name);
};

const positionsOf = async (tx: Database, skillIds: string[]): Promise<Record<string, number>> => {
  const rows = await tx
    .select({ id: schema.profileSkills.id, position: schema.profileSkills.position })
    .from(schema.profileSkills)
    .where(inArray(schema.profileSkills.id, skillIds));
  return Object.fromEntries(rows.map((row) => [row.id, row.position]));
};

const linkRowsOf = (tx: Database, userId: string) =>
  tx
    .select({ id: schema.profileSkillLinks.id })
    .from(schema.profileSkillLinks)
    .where(eq(schema.profileSkillLinks.userId, userId));

const refusalOf = async (run: () => Promise<unknown>): Promise<ProfileCollectionError> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof ProfileCollectionError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
};

describe.skipIf(skipWithoutDatabase)("the order of skills", () => {
  it("a new skill goes to the end", async () => {
    await inRollback(async (tx) => {
      const { id: userId } = await createAccount(tx);

      const excel = await addSkill(userId, { name: "Excel" }, tx);
      const access = await addSkill(userId, { name: "access" }, tx);
      const canva = await addSkill(userId, { name: "Canva" }, tx);

      expect([excel.position, access.position, canva.position]).toEqual([1, 2, 3]);
      expect(await skillNamesOf(tx, userId)).toEqual(["Excel", "access", "Canva"]);

      await deleteSkill(userId, access.id, tx);
      const desain = await addSkill(userId, { name: "Desain" }, tx);

      expect(desain.position).toBe(4);
      expect(await skillNamesOf(tx, userId)).toEqual(["Excel", "Canva", "Desain"]);
    });
  });

  it("equal positions read by name", async () => {
    await inRollback(async (tx) => {
      const { id: userId } = await createAccount(tx);
      await tx.insert(schema.profileSkills).values([
        { userId, name: "beta", position: 1 },
        { userId, name: "Alpha", position: 1 },
      ]);

      expect(await skillNamesOf(tx, userId)).toEqual(["Alpha", "beta"]);
    });
  });

  it("saving the order rewrites every position", async () => {
    await inRollback(async (tx) => {
      const { id: userId } = await createAccount(tx);
      const a = await addSkill(userId, { name: "A" }, tx);
      const b = await addSkill(userId, { name: "B" }, tx);
      const c = await addSkill(userId, { name: "C" }, tx);

      await reorderSkills(userId, { skillIds: [c.id, a.id, b.id] }, tx);

      expect(await positionsOf(tx, [a.id, b.id, c.id])).toEqual({
        [c.id]: 1,
        [a.id]: 2,
        [b.id]: 3,
      });
      expect(await skillNamesOf(tx, userId)).toEqual(["C", "A", "B"]);
    });
  });

  it("an order that is not exactly the caller's skills is refused and changes nothing", async () => {
    await inRollback(async (tx) => {
      const { id: userId } = await createAccount(tx);
      const { id: otherUserId } = await createAccount(tx);
      const a = await addSkill(userId, { name: "A" }, tx);
      const b = await addSkill(userId, { name: "B" }, tx);
      const c = await addSkill(userId, { name: "C" }, tx);
      const x = await addSkill(otherUserId, { name: "X" }, tx);
      const allIds = [a.id, b.id, c.id, x.id];
      const before = await positionsOf(tx, allIds);

      const refusedLists = [
        [a.id, b.id],
        [a.id, b.id, c.id, x.id],
        [a.id, a.id, b.id, c.id],
        [a.id, b.id, "missing-id"],
      ];
      for (const skillIds of refusedLists) {
        const refusal = await refusalOf(() => reorderSkills(userId, { skillIds }, tx));
        expect({ code: refusal.code, details: refusal.details }).toEqual({
          code: "profile_collection_invalid_value",
          details: { fields: ["skillIds"] },
        });
        expect(await positionsOf(tx, allIds)).toEqual(before);
      }
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the links of a skill", () => {
  it("a skill links to experiences and a certification with no limit", async () => {
    await inRollback(async (tx) => {
      const { id: userId } = await createAccount(tx);
      const skill = await addSkill(userId, { name: "Python" }, tx);
      const backend = await addExperience(userId, experienceInput("Backend Engineer"), tx);
      const analyst = await addExperience(userId, experienceInput("Data Analyst"), tx);
      const aws = await addCertification(userId, certificationInput("Sertifikat AWS"), tx);

      await linkSkillToItem(
        userId,
        { skillId: skill.id, kind: "experience", itemId: backend.id },
        tx,
      );
      await linkSkillToItem(
        userId,
        { skillId: skill.id, kind: "experience", itemId: analyst.id },
        tx,
      );
      await linkSkillToItem(
        userId,
        { skillId: skill.id, kind: "certification", itemId: aws.id },
        tx,
      );
      await linkSkillToItem(
        userId,
        { skillId: skill.id, kind: "experience", itemId: backend.id },
        tx,
      );

      // A transaction's now() is fixed, so the three links tie on created_at. Distinct stamps give
      // the order a person would have seen when each link was its own request.
      const stampedAt = (seconds: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, seconds));
      const stamp = async (
        column: "experienceId" | "certificationId",
        itemId: string,
        seconds: number,
      ) => {
        await tx
          .update(schema.profileSkillLinks)
          .set({ createdAt: stampedAt(seconds) })
          .where(eq(schema.profileSkillLinks[column], itemId));
      };
      await stamp("experienceId", backend.id, 1);
      await stamp("experienceId", analyst.id, 2);
      await stamp("certificationId", aws.id, 3);

      const { skills } = await getProfileCollections(userId, tx);
      expect(skills[0]?.links).toEqual([
        { id: backend.id, kind: "experience", title: "Backend Engineer" },
        { id: analyst.id, kind: "experience", title: "Data Analyst" },
        { id: aws.id, kind: "certification", title: "Sertifikat AWS" },
      ]);
      expect(await linkRowsOf(tx, userId)).toHaveLength(3);
    });
  });

  it("a link with another account's skill or item is refused and writes nothing", async () => {
    await inRollback(async (tx) => {
      const { id: userA } = await createAccount(tx);
      const { id: userB } = await createAccount(tx);
      const skillA = await addSkill(userA, { name: "Desain" }, tx);
      await addExperience(userA, experienceInput("Pengalaman A"), tx);
      const skillB = await addSkill(userB, { name: "Riset" }, tx);
      const experienceB = await addExperience(userB, experienceInput("Pengalaman B"), tx);
      const certificationB = await addCertification(userB, certificationInput("Sertifikat B"), tx);
      const experienceA = (await getProfileCollections(userA, tx)).experiences[0]!;

      const refusals = [
        await refusalOf(() =>
          linkSkillToItem(
            userA,
            { skillId: skillA.id, kind: "experience", itemId: experienceB.id },
            tx,
          ),
        ),
        await refusalOf(() =>
          linkSkillToItem(
            userA,
            { skillId: skillA.id, kind: "certification", itemId: certificationB.id },
            tx,
          ),
        ),
        await refusalOf(() =>
          linkSkillToItem(
            userA,
            { skillId: skillB.id, kind: "experience", itemId: experienceA.id },
            tx,
          ),
        ),
      ];

      expect(refusals.map((refusal) => refusal.code)).toEqual([
        "profile_collection_not_found",
        "profile_collection_not_found",
        "profile_collection_not_found",
      ]);
      expect(await linkRowsOf(tx, userA)).toEqual([]);
      expect(await linkRowsOf(tx, userB)).toEqual([]);
    });
  });

  it("removing a link", async () => {
    await inRollback(async (tx) => {
      const { id: userA } = await createAccount(tx);
      const { id: userB } = await createAccount(tx);
      const skillA = await addSkill(userA, { name: "Desain" }, tx);
      const experienceA = await addExperience(userA, experienceInput("Pengalaman A"), tx);
      const skillB = await addSkill(userB, { name: "Riset" }, tx);
      const experienceB = await addExperience(userB, experienceInput("Pengalaman B"), tx);
      const inputA = { skillId: skillA.id, kind: "experience" as const, itemId: experienceA.id };
      const inputB = { skillId: skillB.id, kind: "experience" as const, itemId: experienceB.id };
      await linkSkillToItem(userA, inputA, tx);
      await linkSkillToItem(userB, inputB, tx);

      await unlinkSkillFromItem(userA, inputA, tx);
      expect(await linkRowsOf(tx, userA)).toEqual([]);

      await unlinkSkillFromItem(userA, inputA, tx);
      expect(await linkRowsOf(tx, userA)).toEqual([]);

      const refusal = await refusalOf(() =>
        unlinkSkillFromItem(
          userA,
          { skillId: skillA.id, kind: "experience", itemId: experienceB.id },
          tx,
        ),
      );
      expect(refusal.code).toBe("profile_collection_not_found");
      expect(await linkRowsOf(tx, userB)).toHaveLength(1);
    });
  });

  it("deleting an item or a skill removes its links and keeps the rest", async () => {
    await inRollback(async (tx) => {
      const { id: userId } = await createAccount(tx);
      const skill = await addSkill(userId, { name: "Excel" }, tx);
      const experience = await addExperience(userId, experienceInput("Admin"), tx);
      const certification = await addCertification(
        userId,
        certificationInput("Sertifikat MOS"),
        tx,
      );
      await linkSkillToItem(
        userId,
        { skillId: skill.id, kind: "experience", itemId: experience.id },
        tx,
      );
      await linkSkillToItem(
        userId,
        { skillId: skill.id, kind: "certification", itemId: certification.id },
        tx,
      );

      await deleteExperience(userId, experience.id, tx);
      const afterExperienceDelete = await getProfileCollections(userId, tx);
      expect(afterExperienceDelete.skills).toEqual([
        {
          id: skill.id,
          name: "Excel",
          position: 1,
          links: [{ id: certification.id, kind: "certification", title: "Sertifikat MOS" }],
        },
      ]);

      await deleteSkill(userId, skill.id, tx);
      const certifications = await tx
        .select({ id: schema.profileCertifications.id })
        .from(schema.profileCertifications)
        .where(
          and(
            eq(schema.profileCertifications.userId, userId),
            eq(schema.profileCertifications.id, certification.id),
          ),
        );
      expect(await linkRowsOf(tx, userId)).toEqual([]);
      expect(certifications).toHaveLength(1);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the profile reads", () => {
  it("the owner and public reads return position and links", async () => {
    await inRollback(async (tx) => {
      const { id: userId, username } = await createAccount(tx);
      const skill = await addSkill(userId, { name: "SQL" }, tx);
      const experience = await addExperience(userId, experienceInput("Analis Data"), tx);
      await linkSkillToItem(
        userId,
        { skillId: skill.id, kind: "experience", itemId: experience.id },
        tx,
      );

      const owner = await getOwnerProfile(userId, tx);
      const publicProfile = await getPublicProfile(username, tx);

      const expectedSkills = [
        {
          id: skill.id,
          name: "SQL",
          position: 1,
          links: [{ id: experience.id, kind: "experience", title: "Analis Data" }],
        },
      ];
      expect(owner.collections.skills).toEqual(expectedSkills);
      expect(publicProfile?.collections.skills).toEqual(expectedSkills);
    });
  });
});
