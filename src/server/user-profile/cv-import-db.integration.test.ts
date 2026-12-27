// @vitest-environment node

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { eq, TransactionRollbackError } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const { isR2Available, readObjectHead, deleteObject } = vi.hoisted(() => ({
  isR2Available: vi.fn(),
  readObjectHead: vi.fn(),
  deleteObject: vi.fn(),
}));

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available,
  readObjectHead,
  deleteObject,
  generatePresignedGetUrl: vi.fn(),
  generatePresignedPutUrl: vi.fn(),
}));

// The real reader, watched so that a test can see which account asked for the read.
vi.mock("@/server/user-profile/pdf-text-reader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/user-profile/pdf-text-reader")>();
  return { ...actual, readPdfText: vi.fn(actual.readPdfText) };
});

import { importCvSections, readResumeProposal } from "@/server/user-profile/cv-import-service";
import { readPdfText } from "@/server/user-profile/pdf-text-reader";
import {
  ProfileCollectionError,
  type ExperienceInput,
} from "@/server/user-profile/profile-collections-core";
import {
  addCertification,
  addExperience,
  addSkill,
  getProfileCollections,
  linkSkillToItem,
} from "@/server/user-profile/profile-collections-service";
import { ProfileFileError } from "@/server/user-profile/profile-files-core";
import {
  deleteResume,
  recordResume,
  setResumeVisibility,
} from "@/server/user-profile/profile-files-service";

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

const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n");
const PLAIN_TEXT_BYTES = new TextEncoder().encode("just text, not a pdf");
const PDF_MIME_TYPE = "application/pdf";

beforeEach(() => {
  isR2Available.mockReturnValue(true);
  readObjectHead.mockResolvedValue(PDF_BYTES);
  deleteObject.mockResolvedValue(undefined);
});

const createAccount = async (tx: Database): Promise<string> => {
  const suffix = crypto.randomUUID();
  const [account] = await tx
    .insert(schema.users)
    .values({
      email: `${suffix}@example.test`,
      username: `cv-${suffix}`,
      name: "Siti Aminah",
      role: "candidate",
      candidateVerifiedAt: new Date(),
      emailVerified: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!account) throw new Error("Account fixture was not inserted");
  return account.id;
};

const experiencePayload = (overrides: Record<string, unknown> = {}) => ({
  title: "Backend Engineer",
  organizationName: "PT Maju Jaya",
  location: null,
  startDate: "2022-01-01",
  endDate: null,
  isCurrent: true,
  description: null,
  ...overrides,
});

const experiencePayloadInput = (): ExperienceInput => ({
  title: "Data Analyst",
  organizationName: "PT Data Sejahtera",
  location: null,
  startDate: null,
  endDate: null,
  isCurrent: false,
  description: null,
});

const seedProfile = async (tx: Database, userId: string): Promise<void> => {
  await tx.insert(schema.userProfiles).values({ userId, summary: "Bio lama" });
  await tx.insert(schema.profileExperiences).values([
    { userId, title: "Lama 1", organizationName: "Org 1" },
    { userId, title: "Lama 2", organizationName: "Org 2" },
  ]);
  await tx.insert(schema.profileEducations).values({ userId, school: "Sekolah Lama" });
  await tx.insert(schema.profileSkills).values([
    { userId, name: "Excel", position: 2 },
    { userId, name: "Word", position: 3 },
    { userId, name: "Access", position: 1 },
  ]);
};

const readCollections = async (tx: Database, userId: string) => {
  const experiences = await tx
    .select({ title: schema.profileExperiences.title })
    .from(schema.profileExperiences)
    .where(eq(schema.profileExperiences.userId, userId));
  const educations = await tx
    .select({ school: schema.profileEducations.school })
    .from(schema.profileEducations)
    .where(eq(schema.profileEducations.userId, userId));
  const skills = await tx
    .select({ name: schema.profileSkills.name })
    .from(schema.profileSkills)
    .where(eq(schema.profileSkills.userId, userId));
  const [profile] = await tx
    .select({ summary: schema.userProfiles.summary })
    .from(schema.userProfiles)
    .where(eq(schema.userProfiles.userId, userId));
  const byText = (a: string, b: string) => a.localeCompare(b);
  return {
    experiences: experiences.map((row) => row.title).sort(byText),
    educations: educations.map((row) => row.school),
    skills: skills.map((row) => row.name).sort(byText),
    bio: profile?.summary ?? null,
  };
};

describe.skipIf(skipWithoutDatabase)("readResumeProposal", () => {
  it("hands the PDF reader the account whose resume is read", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await tx.insert(schema.userProfiles).values({
        userId,
        resumeR2Key: `resumes/${userId}.pdf`,
        resumeMimeType: PDF_MIME_TYPE,
      });

      await readResumeProposal(userId, tx);

      expect(readPdfText).toHaveBeenCalledWith(expect.any(Uint8Array), userId);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("importCvSections", () => {
  it("replaces only the sections sent", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await seedProfile(tx, userId);

      await importCvSections(
        userId,
        {
          experiences: [experiencePayload()],
          skills: [{ name: "Python" }, { name: "Go" }],
        },
        tx,
      );

      expect(await readCollections(tx, userId)).toEqual({
        experiences: ["Backend Engineer"],
        educations: ["Sekolah Lama"],
        skills: ["Go", "Python"],
        bio: "Bio lama",
      });
    });
  });

  it("replaces the bio only when it is sent", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await seedProfile(tx, userId);

      await importCvSections(userId, { bio: "Bio dari CV" }, tx);

      const collections = await readCollections(tx, userId);
      expect(collections.bio).toBe("Bio dari CV");
      expect(collections.experiences).toHaveLength(2);
    });
  });

  it("rolls back on a refused item", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await seedProfile(tx, userId);
      const before = await readCollections(tx, userId);

      const refusal = await importCvSections(
        userId,
        {
          skills: [{ name: "Python" }],
          experiences: [
            experiencePayload(),
            experiencePayload({ startDate: "2022-01-01", endDate: "2021-01-01", isCurrent: false }),
          ],
        },
        tx,
      ).catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(ProfileCollectionError);
      expect((refusal as ProfileCollectionError).code).toBe("profile_collection_invalid_value");
      expect(await readCollections(tx, userId)).toEqual(before);
    });
  });

  it("an import keeps matching skills with their position, links and casing", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      const excel = await addSkill(userId, { name: "Excel" }, tx);
      const word = await addSkill(userId, { name: "Word" }, tx);
      await addSkill(userId, { name: "Access" }, tx);
      const certification = await addCertification(
        userId,
        {
          name: "Sertifikat Office",
          issuer: null,
          issueDate: null,
          expiryDate: null,
          credentialId: null,
          credentialUrl: null,
        },
        tx,
      );
      await linkSkillToItem(
        userId,
        { skillId: word.id, kind: "certification", itemId: certification.id },
        tx,
      );

      await importCvSections(
        userId,
        { skills: [{ name: "Python" }, { name: "word" }, { name: "Go" }, { name: "EXCEL" }] },
        tx,
      );

      const { skills } = await getProfileCollections(userId, tx);
      expect(
        skills.map((skill) => ({
          id: skill.id,
          name: skill.name,
          position: skill.position,
          links: skill.links,
        })),
      ).toEqual([
        { id: excel.id, name: "Excel", position: 1, links: [] },
        {
          id: word.id,
          name: "Word",
          position: 2,
          links: [{ id: certification.id, kind: "certification", title: "Sertifikat Office" }],
        },
        { id: expect.any(String), name: "Python", position: 3, links: [] },
        { id: expect.any(String), name: "Go", position: 4, links: [] },
      ]);
    });
  });

  it("an import that replaces experiences removes their links and keeps the skill", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      const skill = await addSkill(userId, { name: "SQL" }, tx);
      const experience = await addExperience(userId, experiencePayloadInput(), tx);
      await linkSkillToItem(
        userId,
        { skillId: skill.id, kind: "experience", itemId: experience.id },
        tx,
      );

      await importCvSections(userId, { experiences: [experiencePayload()] }, tx);

      const links = await tx
        .select({ id: schema.profileSkillLinks.id })
        .from(schema.profileSkillLinks)
        .where(eq(schema.profileSkillLinks.userId, userId));
      const { skills } = await getProfileCollections(userId, tx);
      expect(links).toEqual([]);
      expect(skills).toEqual([{ id: skill.id, name: "SQL", position: 1, links: [] }]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("importCvSections and stored certifications", () => {
  type StoredCertification = typeof schema.profileCertifications.$inferInsert;

  const certificationWithFile = (
    userId: string,
    name: string,
    overrides: Partial<StoredCertification> = {},
  ): StoredCertification => ({
    userId,
    name,
    fileR2Key: `profile-certifications/${userId}/${name}/file`,
    fileName: `${name}.pdf`,
    fileSizeBytes: 2048,
    fileMimeType: PDF_MIME_TYPE,
    ...overrides,
  });

  const numberedCertificationsWithFile = (userId: string, count: number) =>
    Array.from({ length: count }, (_, index) =>
      certificationWithFile(userId, `Sertifikat ${index + 1}`),
    );

  const storedCertificationsOf = async (tx: Database, userId: string) => {
    const rows = await tx
      .select()
      .from(schema.profileCertifications)
      .where(eq(schema.profileCertifications.userId, userId));
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  };

  const storedNamesOf = async (tx: Database, userId: string) => {
    const rows = await storedCertificationsOf(tx, userId);
    return rows.map((row) => row.name);
  };

  it("keeps a certification with a file, its file and its skill links", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      const skill = await addSkill(userId, { name: "SQL" }, tx);
      await tx.insert(schema.profileCertifications).values(certificationWithFile(userId, "Lama"));
      const [before] = await storedCertificationsOf(tx, userId);
      await linkSkillToItem(
        userId,
        { skillId: skill.id, kind: "certification", itemId: before!.id },
        tx,
      );

      await importCvSections(userId, { certifications: [{ name: "AWS" }] }, tx);

      const stored = await storedCertificationsOf(tx, userId);
      expect(stored.map((row) => row.name)).toEqual(["AWS", "Lama"]);
      expect(stored[1]).toEqual(before);
      const { skills } = await getProfileCollections(userId, tx);
      expect(skills[0]?.links).toEqual([{ id: before!.id, kind: "certification", title: "Lama" }]);
    });
  });

  it("replaces a certification without a file", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await tx.insert(schema.profileCertifications).values({ userId, name: "Tanpa Berkas" });

      await importCvSections(userId, { certifications: [{ name: "AWS" }] }, tx);

      expect(await storedNamesOf(tx, userId)).toEqual(["AWS"]);
    });
  });

  it("does not add a certification that matches a kept one", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await tx.insert(schema.profileCertifications).values([
        certificationWithFile(userId, "TOEFL", {
          issuer: "ETS",
          issueDate: new Date("2023-03-01T00:00:00.000Z"),
        }),
        certificationWithFile(userId, "Ijazah Kursus"),
      ]);

      await importCvSections(
        userId,
        {
          certifications: [
            { name: "  toefl ", issuer: "ETS", issueDate: "2023-03-01" },
            { name: "ijazah kursus", issuer: "Lembaga Bahasa", issueDate: "2020-01-01" },
            { name: "AWS" },
          ],
        },
        tx,
      );

      expect(await storedNamesOf(tx, userId)).toEqual(["AWS", "Ijazah Kursus", "TOEFL"]);
    });
  });

  it("adds a certification of the same name from another issuer", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await tx
        .insert(schema.profileCertifications)
        .values(certificationWithFile(userId, "TOEFL", { issuer: "ETS" }));

      await importCvSections(
        userId,
        { certifications: [{ name: "TOEFL", issuer: "Lembaga Lain" }] },
        tx,
      );

      expect(await storedNamesOf(tx, userId)).toEqual(["TOEFL", "TOEFL"]);
    });
  });

  it("adds a certification of the same name with another issue date", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await tx.insert(schema.profileCertifications).values(
        certificationWithFile(userId, "TOEFL", {
          issueDate: new Date("2021-05-01T00:00:00.000Z"),
        }),
      );

      await importCvSections(
        userId,
        { certifications: [{ name: "TOEFL", issueDate: "2024-05-01" }] },
        tx,
      );

      const stored = await storedCertificationsOf(tx, userId);
      expect(stored.map((row) => row.issueDate?.toISOString().slice(0, 10)).sort()).toEqual([
        "2021-05-01",
        "2024-05-01",
      ]);
    });
  });

  it("lets one kept certification match only one of the CV", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await tx.insert(schema.profileCertifications).values(certificationWithFile(userId, "TOEFL"));

      await importCvSections(
        userId,
        { certifications: [{ name: "TOEFL" }, { name: "TOEFL" }] },
        tx,
      );

      expect(await storedNamesOf(tx, userId)).toEqual(["TOEFL", "TOEFL"]);
    });
  });

  const storedDatesAndIssuersOf = async (tx: Database, userId: string) => {
    const rows = await storedCertificationsOf(tx, userId);
    return rows
      .map((row) => `${row.issueDate?.toISOString().slice(0, 10) ?? "-"} ${row.issuer ?? "-"}`)
      .sort();
  };

  // Stores one kept certification at a time, so the database returns them in the given order.
  const storeKeptInOrder = async (
    tx: Database,
    userId: string,
    overridesInOrder: Partial<StoredCertification>[],
  ) => {
    for (const overrides of overridesInOrder) {
      const row = certificationWithFile(userId, "TOEFL", overrides);
      await tx.insert(schema.profileCertifications).values(row);
    }
  };

  const UNDATED = {};
  const OF_2021 = { issueDate: new Date("2021-05-01T00:00:00.000Z") };

  it.each([
    ["the undated one first", [UNDATED, OF_2021]],
    ["the dated one first", [OF_2021, UNDATED]],
  ])("matches the kept one of the same date before an undated one, %s", async (_order, kept) => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await storeKeptInOrder(tx, userId, kept);

      await importCvSections(
        userId,
        {
          certifications: [
            { name: "TOEFL", issueDate: "2021-05-01" },
            { name: "TOEFL", issueDate: "2024-05-01" },
          ],
        },
        tx,
      );

      expect(await storedDatesAndIssuersOf(tx, userId)).toEqual(["- -", "2021-05-01 -"]);
    });
  });

  const WITHOUT_ISSUER = {};
  const FROM_ETS = { issuer: "ETS" };

  it.each([
    ["the one without an issuer first", [WITHOUT_ISSUER, FROM_ETS]],
    ["the one with an issuer first", [FROM_ETS, WITHOUT_ISSUER]],
  ])("matches the same way in any stored order of issuers, %s", async (_order, kept) => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await storeKeptInOrder(tx, userId, kept);

      await importCvSections(
        userId,
        {
          certifications: [
            { name: "TOEFL", issuer: "ETS" },
            { name: "TOEFL", issuer: "Lembaga Lain" },
          ],
        },
        tx,
      );

      expect(await storedDatesAndIssuersOf(tx, userId)).toEqual(["- -", "- ETS"]);
    });
  });

  it("saves the bio and the experiences when the only certification matches a kept one", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await seedProfile(tx, userId);
      await tx.insert(schema.profileCertifications).values(certificationWithFile(userId, "TOEFL"));

      await importCvSections(
        userId,
        {
          bio: "Bio dari CV",
          experiences: [experiencePayload()],
          certifications: [{ name: "TOEFL" }],
        },
        tx,
      );

      const collections = await readCollections(tx, userId);
      expect(collections.bio).toBe("Bio dari CV");
      expect(collections.experiences).toEqual(["Backend Engineer"]);
      expect(await storedNamesOf(tx, userId)).toEqual(["TOEFL"]);
    });
  });

  it("saves the rest of an import that adds nothing to a full list", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await tx
        .insert(schema.profileCertifications)
        .values(numberedCertificationsWithFile(userId, 50));

      await importCvSections(
        userId,
        { bio: "Bio dari CV", certifications: [{ name: "Sertifikat 1" }] },
        tx,
      );

      expect((await readCollections(tx, userId)).bio).toBe("Bio dari CV");
      expect(await storedCertificationsOf(tx, userId)).toHaveLength(50);
    });
  });

  it("refuses the whole import past 50 and saves nothing", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await seedProfile(tx, userId);
      await tx
        .insert(schema.profileCertifications)
        .values([...numberedCertificationsWithFile(userId, 49), { userId, name: "Tanpa Berkas" }]);
      const collectionsBefore = await readCollections(tx, userId);
      const certificationsBefore = await storedCertificationsOf(tx, userId);

      const refusal = await importCvSections(
        userId,
        {
          bio: "Bio dari CV",
          experiences: [experiencePayload()],
          certifications: [{ name: "AWS" }, { name: "Azure" }],
        },
        tx,
      ).catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(ProfileCollectionError);
      expect((refusal as ProfileCollectionError).code).toBe("profile_collection_limit_reached");
      expect(await readCollections(tx, userId)).toEqual(collectionsBefore);
      expect(await storedCertificationsOf(tx, userId)).toEqual(certificationsBefore);
    });
  });

  it("neither touches nor counts a second account's same-named certificate", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      const otherUserId = await createAccount(tx);
      await tx
        .insert(schema.profileCertifications)
        .values(numberedCertificationsWithFile(userId, 49));
      await tx
        .insert(schema.profileCertifications)
        .values([certificationWithFile(otherUserId, "AWS"), { userId: otherUserId, name: "AWS" }]);
      const otherBefore = await storedCertificationsOf(tx, otherUserId);

      await importCvSections(userId, { certifications: [{ name: "AWS" }] }, tx);

      expect(await storedNamesOf(tx, userId)).toContain("AWS");
      expect(await storedCertificationsOf(tx, userId)).toHaveLength(50);
      expect(await storedCertificationsOf(tx, otherUserId)).toEqual(otherBefore);
    });
  });

  const DATE_2023 = "2023-03-01";
  const OF_2023 = { issueDate: new Date(`${DATE_2023}T00:00:00.000Z`) };
  const DATED_ENTRY = { name: "TOEFL", issueDate: DATE_2023 };

  const storeDeletable = (tx: Database, userId: string, overrides: Partial<StoredCertification>) =>
    tx.insert(schema.profileCertifications).values({ userId, name: "TOEFL", ...overrides });

  it("writes again a deleted one that a kept one without a date stands for", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await storeKeptInOrder(tx, userId, [UNDATED]);
      await storeDeletable(tx, userId, OF_2023);

      await importCvSections(userId, { certifications: [DATED_ENTRY] }, tx);

      expect(await storedDatesAndIssuersOf(tx, userId)).toEqual(["- -", "2023-03-01 -"]);
    });
  });

  it("does not write it again when a kept one has the same name, issuer and date", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await storeKeptInOrder(tx, userId, [OF_2023]);
      await storeDeletable(tx, userId, OF_2023);

      await importCvSections(userId, { certifications: [DATED_ENTRY] }, tx);

      expect(await storedDatesAndIssuersOf(tx, userId)).toEqual(["2023-03-01 -"]);
    });
  });

  it("does not write one again for a deleted one of another date", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await storeKeptInOrder(tx, userId, [UNDATED]);
      await storeDeletable(tx, userId, OF_2021);

      await importCvSections(userId, { certifications: [DATED_ENTRY] }, tx);

      expect(await storedDatesAndIssuersOf(tx, userId)).toEqual(["- -"]);
    });
  });

  it.each([
    ["two kept ones stand for both", [UNDATED, UNDATED], ["- -", "- -", "2023-03-01 -"]],
    ["one kept one stands for one of them", [UNDATED], ["- -", "2023-03-01 -"]],
  ])(
    "lets one deleted one stand for only one of two equal CV entries, when %s",
    async (_label, kept, expected) => {
      await inRollback(async (tx) => {
        const userId = await createAccount(tx);
        await storeKeptInOrder(tx, userId, kept);
        await storeDeletable(tx, userId, OF_2023);

        await importCvSections(userId, { certifications: [DATED_ENTRY, DATED_ENTRY] }, tx);

        expect(await storedDatesAndIssuersOf(tx, userId)).toEqual(expected);
      });
    },
  );

  it("refuses the import of a deactivated account and writes nothing", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await seedProfile(tx, userId);
      const before = await readCollections(tx, userId);
      // Planted directly: only the status is read, and a de-identification would remove the profile.
      await tx
        .update(schema.users)
        .set({ status: "deactivated" })
        .where(eq(schema.users.id, userId));

      const refusal = await importCvSections(userId, { bio: "Bio dari CV" }, tx).catch(
        (error: unknown) => error,
      );

      expect(await readCollections(tx, userId)).toEqual(before);
      expect(refusal).toMatchObject({
        code: "account_deactivated",
        message: "Data akun ini sudah dihapus. Tindakan ini tidak tersedia.",
      });
    });
  });

  it("deletes no stored file", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await tx
        .insert(schema.profileCertifications)
        .values([certificationWithFile(userId, "Lama"), { userId, name: "Tanpa Berkas" }]);
      deleteObject.mockClear();

      await importCvSections(userId, { certifications: [{ name: "AWS" }] }, tx);

      expect(deleteObject).not.toHaveBeenCalled();
    });
  });
});

describe.skipIf(skipWithoutDatabase)("recordResume", () => {
  const metadataFor = (userId: string) => ({
    fileKey: `resumes/${userId}/new-file`,
    fileName: "cv.pdf",
    sizeBytes: 1024,
    mimeType: PDF_MIME_TYPE,
  });

  it("makes a new resume public", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);

      await recordResume(userId, metadataFor(userId), tx);

      const [profile] = await tx
        .select({ resumePublic: schema.userProfiles.resumePublic })
        .from(schema.userProfiles)
        .where(eq(schema.userProfiles.userId, userId));
      expect(profile?.resumePublic).toBe(true);
    });
  });

  const readResumeRow = async (tx: Database, userId: string) => {
    const [profile] = await tx
      .select({
        resumePublic: schema.userProfiles.resumePublic,
        resumeR2Key: schema.userProfiles.resumeR2Key,
      })
      .from(schema.userProfiles)
      .where(eq(schema.userProfiles.userId, userId));
    return profile;
  };

  const replacementMetadataFor = (userId: string) => ({
    ...metadataFor(userId),
    fileKey: `resumes/${userId}/replacement-file`,
  });

  it("keeps a replacement resume hidden when the owner hid the first", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await recordResume(userId, metadataFor(userId), tx);
      await tx
        .update(schema.userProfiles)
        .set({ resumePublic: false })
        .where(eq(schema.userProfiles.userId, userId));

      await recordResume(userId, replacementMetadataFor(userId), tx);

      const profile = await readResumeRow(tx, userId);
      expect(profile?.resumePublic).toBe(false);
      expect(profile?.resumeR2Key).toBe(replacementMetadataFor(userId).fileKey);
    });
  });

  it("keeps a replacement of a public resume public", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await recordResume(userId, metadataFor(userId), tx);

      await recordResume(userId, replacementMetadataFor(userId), tx);

      const profile = await readResumeRow(tx, userId);
      expect(profile?.resumePublic).toBe(true);
    });
  });

  it("makes an upload public after the resume was deleted, even when the deleted one was hidden", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await recordResume(userId, metadataFor(userId), tx);
      await setResumeVisibility(userId, false, tx);
      await deleteResume(userId, tx);

      await recordResume(userId, replacementMetadataFor(userId), tx);

      const profile = await readResumeRow(tx, userId);
      expect(profile?.resumePublic).toBe(true);
    });
  });

  it("deletes the replaced object once, and never on a first upload or a same-key upload", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      deleteObject.mockClear();

      await recordResume(userId, metadataFor(userId), tx);
      await recordResume(userId, metadataFor(userId), tx);
      expect(deleteObject).not.toHaveBeenCalled();

      await recordResume(userId, replacementMetadataFor(userId), tx);

      expect(deleteObject).toHaveBeenCalledTimes(1);
      expect(deleteObject).toHaveBeenCalledWith(metadataFor(userId).fileKey);
    });
  });

  it("records the new file when deleting the replaced object fails", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      await recordResume(userId, metadataFor(userId), tx);
      deleteObject.mockClear();
      deleteObject.mockRejectedValue(new Error("R2 is down"));

      await recordResume(userId, replacementMetadataFor(userId), tx);

      expect(deleteObject).toHaveBeenCalledWith(metadataFor(userId).fileKey);
      const profile = await readResumeRow(tx, userId);
      expect(profile?.resumeR2Key).toBe(replacementMetadataFor(userId).fileKey);
    });
  });

  it("is public by default on a profile row that has no resume", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);

      await tx.insert(schema.userProfiles).values({ userId });

      const [profile] = await tx
        .select({ resumePublic: schema.userProfiles.resumePublic })
        .from(schema.userProfiles)
        .where(eq(schema.userProfiles.userId, userId));
      expect(profile?.resumePublic).toBe(true);
    });
  });

  it("does not record a file whose stored bytes are not the declared type", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      readObjectHead.mockResolvedValue(PLAIN_TEXT_BYTES);

      const refusal = await recordResume(userId, metadataFor(userId), tx).catch(
        (error: unknown) => error,
      );

      expect(refusal).toBeInstanceOf(ProfileFileError);
      expect((refusal as ProfileFileError).code).toBe("profile_resume_signature_mismatch");
      const rows = await tx
        .select({ key: schema.userProfiles.resumeR2Key })
        .from(schema.userProfiles)
        .where(eq(schema.userProfiles.userId, userId));
      expect(rows).toEqual([]);
    });
  });

  it("an imported skill of 121 characters is refused and nothing is saved", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);
      const skillRows = () =>
        tx.select().from(schema.profileSkills).where(eq(schema.profileSkills.userId, userId));

      const refusal = await importCvSections(userId, { skills: [{ name: "x".repeat(121) }] }, tx)
        .then(() => null)
        .catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(ProfileCollectionError);
      expect((refusal as ProfileCollectionError).code).toBe("profile_collection_invalid_value");
      expect(await skillRows()).toHaveLength(0);

      await importCvSections(userId, { skills: [{ name: "x".repeat(120) }] }, tx);

      const saved = await skillRows();
      expect(saved).toHaveLength(1);
      expect(saved[0]?.name).toBe("x".repeat(120));
    });
  });

  it("an experience with no organisation and a certification with no issuer are saved", async () => {
    await inRollback(async (tx) => {
      const userId = await createAccount(tx);

      await importCvSections(
        userId,
        { experiences: [{ title: "Barista" }], certifications: [{ name: "Kursus Dasar" }] },
        tx,
      );

      const experiences = await tx
        .select()
        .from(schema.profileExperiences)
        .where(eq(schema.profileExperiences.userId, userId));
      const certifications = await tx
        .select()
        .from(schema.profileCertifications)
        .where(eq(schema.profileCertifications.userId, userId));
      expect(experiences).toHaveLength(1);
      expect(experiences[0]?.organizationName).toBeNull();
      expect(certifications).toHaveLength(1);
      expect(certifications[0]?.issuer).toBeNull();
    });
  });
});
