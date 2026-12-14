import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/user-profile/cv-import-service");

import { and, eq, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  profileCertifications,
  profileEducations,
  profileExperiences,
  profileSkills,
  profileSocialLinks,
  userProfiles,
} from "@/server/db/schema";
import { deleteObject, isR2Available, readObjectHead } from "@/server/storage/r2.client";
import { logger } from "@/lib/logger";
import { extractDocumentText } from "@/server/user-profile/document-text-extraction";
import { readCvSections, type CvProposal } from "@/server/user-profile/cv-reader-core";
import {
  MAX_ENTRIES_PER_COLLECTION,
  ProfileCollectionError,
  parseCertificationInput,
  parseEducationInput,
  parseExperienceInput,
  parseSkillInput,
  parseSocialLinkInput,
  type CertificationInput,
  type EducationInput,
  type ExperienceInput,
  type SkillInput,
  type SocialLinkInput,
} from "@/server/user-profile/profile-collections-core";
import { MAX_BIO_LENGTH } from "@/server/user-profile/profile-core";
import {
  assertR2Available,
  assertResumeBytesMatchMime,
} from "@/server/user-profile/profile-files-service";
import { PROFILE_FILE_RULES, ProfileFileError } from "@/server/user-profile/profile-files-core";
import { nextSkillPositionSql } from "@/server/user-profile/profile-collections-service";

// ---------------------------------------------------------------------------
// Reading the stored resume
// ---------------------------------------------------------------------------

// Reads the resume stored for `userId`. The key comes from the user's own profile row and never from
// a caller. Writes nothing.
export const readResumeProposal = async (
  userId: string,
  db: Database = getDb(),
): Promise<CvProposal> => {
  const [row] = await db
    .select({ fileKey: userProfiles.resumeR2Key, mimeType: userProfiles.resumeMimeType })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  if (!row?.fileKey) {
    throw new ProfileFileError("profile_resume_not_found", "No resume has been uploaded");
  }

  assertR2Available();
  const bytes = await readObjectHead(row.fileKey, PROFILE_FILE_RULES.resume.maxBytes);
  assertResumeBytesMatchMime(bytes, row.mimeType);

  const text = await extractDocumentText(bytes);
  if (text === "") return {};
  return readCvSections(text);
};

// ---------------------------------------------------------------------------
// Importing the sections the candidate kept
// ---------------------------------------------------------------------------

export class CvImportError extends Error {
  public readonly code = "profile_import_invalid_payload";
}

const invalidImport = (message: string): never => {
  throw new CvImportError(message);
};

type ParsedImport = {
  bio?: string;
  experiences?: ExperienceInput[];
  educations?: EducationInput[];
  skills?: SkillInput[];
  certifications?: CertificationInput[];
  socialLinks?: SocialLinkInput[];
};

const IMPORT_KEYS: readonly string[] = [
  "bio",
  "experiences",
  "educations",
  "skills",
  "certifications",
  "socialLinks",
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseImportBio = (value: unknown): string => {
  if (typeof value !== "string") return invalidImport("bio must be a string");
  const bio = value.trim();
  if (bio === "" || bio.length > MAX_BIO_LENGTH) {
    return invalidImport(`bio must be 1 to ${MAX_BIO_LENGTH} characters`);
  }
  return bio;
};

const parseImportItems = <Input>(
  key: string,
  value: unknown,
  parseItem: (payload: unknown) => Input,
): Input[] => {
  if (!Array.isArray(value)) return invalidImport(`${key} must be an array`);
  if (value.length === 0 || value.length > MAX_ENTRIES_PER_COLLECTION) {
    return invalidImport(`${key} must hold 1 to ${MAX_ENTRIES_PER_COLLECTION} items`);
  }
  return value.map(parseItem);
};

const assertNoDuplicates = (keys: string[], message: string): void => {
  if (new Set(keys).size !== keys.length) {
    throw new ProfileCollectionError("profile_collection_duplicate", message);
  }
};

const parseImportPayload = (payload: unknown): ParsedImport => {
  if (!isRecord(payload)) return invalidImport("Body must be a JSON object");
  const keys = Object.keys(payload);
  if (keys.length === 0) return invalidImport("Body holds no section");
  if (keys.some((key) => !IMPORT_KEYS.includes(key))) return invalidImport("Unknown section");

  const parsed: ParsedImport = {};
  if (payload.bio !== undefined) parsed.bio = parseImportBio(payload.bio);
  if (payload.experiences !== undefined) {
    parsed.experiences = parseImportItems("experiences", payload.experiences, parseExperienceInput);
  }
  if (payload.educations !== undefined) {
    parsed.educations = parseImportItems("educations", payload.educations, parseEducationInput);
  }
  if (payload.skills !== undefined) {
    parsed.skills = parseImportItems("skills", payload.skills, parseSkillInput);
    assertNoDuplicates(
      parsed.skills.map((skill) => skill.name.toLowerCase()),
      "A skill appears twice",
    );
  }
  if (payload.certifications !== undefined) {
    parsed.certifications = parseImportItems(
      "certifications",
      payload.certifications,
      parseCertificationInput,
    );
  }
  if (payload.socialLinks !== undefined) {
    parsed.socialLinks = parseImportItems("socialLinks", payload.socialLinks, parseSocialLinkInput);
    assertNoDuplicates(
      parsed.socialLinks.map((link) => link.platform),
      "A platform appears twice",
    );
  }
  return parsed;
};

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

// Deletes the skills whose names are not in the CV before inserting, so the unique index on
// lower(name) never fires mid-import. A name that matches a kept skill inserts nothing, and the kept
// row keeps its id, position, links and casing. Each new name takes the position after the last one.
const keepMatchingSkillsAndAddTheRest = async (
  tx: Transaction,
  userId: string,
  skills: SkillInput[],
): Promise<void> => {
  const lowercasedCvNames = skills.map((skill) => sql`lower(${skill.name})`);
  const nameIsNotInCv =
    lowercasedCvNames.length === 0
      ? sql`true`
      : sql`lower(${profileSkills.name}) NOT IN (${sql.join(lowercasedCvNames, sql`, `)})`;
  await tx.delete(profileSkills).where(and(eq(profileSkills.userId, userId), nameIsNotInCv));

  for (const skill of skills) {
    await tx
      .insert(profileSkills)
      .values({ userId, name: skill.name, position: nextSkillPositionSql(userId) })
      .onConflictDoNothing();
  }
};

// Replaces each present section inside the caller's transaction. Returns the keys of the stored
// files that the replaced certifications held, to be deleted after the commit.
const replaceSections = async (
  tx: Transaction,
  userId: string,
  sections: ParsedImport,
): Promise<string[]> => {
  let removedCertificationFileKeys: string[] = [];

  if (sections.experiences) {
    await tx.delete(profileExperiences).where(eq(profileExperiences.userId, userId));
    await tx
      .insert(profileExperiences)
      .values(sections.experiences.map((input) => ({ userId, ...input })));
  }
  if (sections.educations) {
    await tx.delete(profileEducations).where(eq(profileEducations.userId, userId));
    await tx
      .insert(profileEducations)
      .values(sections.educations.map((input) => ({ userId, ...input })));
  }
  if (sections.skills) {
    await keepMatchingSkillsAndAddTheRest(tx, userId, sections.skills);
  }
  if (sections.certifications) {
    const held = await tx
      .select({ fileKey: profileCertifications.fileR2Key })
      .from(profileCertifications)
      .where(eq(profileCertifications.userId, userId));
    removedCertificationFileKeys = held.flatMap((row) => (row.fileKey ? [row.fileKey] : []));
    await tx.delete(profileCertifications).where(eq(profileCertifications.userId, userId));
    await tx
      .insert(profileCertifications)
      .values(sections.certifications.map((input) => ({ userId, ...input })));
  }
  if (sections.socialLinks) {
    await tx.delete(profileSocialLinks).where(eq(profileSocialLinks.userId, userId));
    await tx
      .insert(profileSocialLinks)
      .values(sections.socialLinks.map((input) => ({ userId, ...input })));
  }
  if (sections.bio !== undefined) {
    await tx
      .insert(userProfiles)
      .values({ userId, summary: sections.bio })
      .onConflictDoUpdate({
        target: userProfiles.userId,
        set: { summary: sections.bio, updatedAt: new Date() },
      });
  }
  return removedCertificationFileKeys;
};

const deleteStoredFilesAfterCommit = async (fileKeys: string[]): Promise<void> => {
  if (fileKeys.length === 0 || !isR2Available()) return;
  for (const fileKey of fileKeys) {
    try {
      await deleteObject(fileKey);
    } catch (error) {
      logger.warn("profile.cv-import.certification-file-delete.failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
};

// Imports, in one transaction, every section present in `payload`. Skills keep the ones whose names match,
// with their order and links, and add the rest at the end; every other section is replaced. Any item an
// input parser refuses rolls the whole import back. Sections absent from the payload are untouched.
export const importCvSections = async (
  userId: string,
  payload: unknown,
  db: Database = getDb(),
): Promise<void> => {
  const sections = parseImportPayload(payload);
  const removedFileKeys = await db.transaction((tx) => replaceSections(tx, userId, sections));
  await deleteStoredFilesAfterCommit(removedFileKeys);
};
