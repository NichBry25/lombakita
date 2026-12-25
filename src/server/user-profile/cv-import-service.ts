import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/user-profile/cv-import-service");

import { and, asc, eq, isNull, sql } from "drizzle-orm";
import {
  ACCOUNT_DEACTIVATED_CODE,
  ACCOUNT_DEACTIVATED_MESSAGE,
} from "@/server/accounts/deactivated-account";
import { getDb, type Database } from "@/server/db/client";
import {
  profileCertifications,
  profileEducations,
  profileExperiences,
  profileSkills,
  profileSocialLinks,
  userProfiles,
  users,
} from "@/server/db/schema";
import { readObjectHead } from "@/server/storage/r2.client";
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

  const text = await extractDocumentText(bytes, userId);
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

type CertificationIdentity = Pick<CertificationInput, "name" | "issuer" | "issueDate">;

const comparableText = (text: string | null): string => text?.trim().toLowerCase() ?? "";

// The same name, and no issuer or issue date that tells the two apart. An empty one tells nothing.
const isSameCertification = (
  kept: CertificationIdentity,
  fromCv: CertificationIdentity,
): boolean => {
  if (comparableText(kept.name) !== comparableText(fromCv.name)) return false;
  const keptIssuer = comparableText(kept.issuer);
  const cvIssuer = comparableText(fromCv.issuer);
  if (keptIssuer !== "" && cvIssuer !== "" && keptIssuer !== cvIssuer) return false;
  if (kept.issueDate === null || fromCv.issueDate === null) return true;
  return kept.issueDate.getTime() === fromCv.issueDate.getTime();
};

const hasSameIssueDate = (kept: CertificationIdentity, fromCv: CertificationIdentity): boolean =>
  kept.issueDate?.getTime() === fromCv.issueDate?.getTime();

// Removes the first kept certification that matches from the list, and says whether there was one.
const takeFirstMatch = (
  kept: CertificationIdentity[],
  isMatch: (held: CertificationIdentity) => boolean,
): boolean => {
  const match = kept.findIndex(isMatch);
  if (match === -1) return false;
  kept.splice(match, 1);
  return true;
};

// Each kept certification stands for at most one of the CV. All matches of the same issue date are
// taken first, so an empty date never takes the place of an equal one.
const certificationsNotAlreadyKept = (
  kept: CertificationIdentity[],
  fromCv: CertificationInput[],
): CertificationInput[] => {
  const unmatched = [...kept];
  const withoutSameDate = fromCv.filter(
    (certification) =>
      !takeFirstMatch(
        unmatched,
        (held) => hasSameIssueDate(held, certification) && isSameCertification(held, certification),
      ),
  );
  return withoutSameDate.filter(
    (certification) =>
      !takeFirstMatch(unmatched, (held) => isSameCertification(held, certification)),
  );
};

const hasSameNameIssuerAndDate = (
  held: CertificationIdentity,
  fromCv: CertificationIdentity,
): boolean =>
  comparableText(held.name) === comparableText(fromCv.name) &&
  comparableText(held.issuer) === comparableText(fromCv.issuer) &&
  hasSameIssueDate(held, fromCv);

// The CV entries to write: those no kept one stands for, and those a kept one stands for only
// loosely that were just deleted under the same name, issuer and date. Each deleted one stands for at
// most one entry of the CV.
const certificationsToWrite = (
  kept: CertificationIdentity[],
  deleted: CertificationIdentity[],
  fromCv: CertificationInput[],
): CertificationInput[] => {
  const added = certificationsNotAlreadyKept(kept, fromCv);
  const notYetWrittenAgain = [...deleted];
  const takeDeleted = (certification: CertificationInput): boolean =>
    takeFirstMatch(notYetWrittenAgain, (gone) => hasSameNameIssuerAndDate(gone, certification));
  // An added entry uses up its deleted one, so that no second entry is written for it.
  added.forEach(takeDeleted);

  return fromCv.filter((certification) => {
    if (added.includes(certification)) return true;
    if (kept.some((held) => hasSameNameIssuerAndDate(held, certification))) return false;
    return takeDeleted(certification);
  });
};

const CERTIFICATION_IDENTITY_COLUMNS = {
  name: profileCertifications.name,
  issuer: profileCertifications.issuer,
  issueDate: profileCertifications.issueDate,
};

// A certification that holds an uploaded file is never changed or deleted. The others are deleted,
// then the CV entries to write are added. The delete comes first, so the read after it is the list
// that stays.
const replaceCertificationsWithoutFile = async (
  tx: Transaction,
  userId: string,
  certifications: CertificationInput[],
): Promise<void> => {
  const deleted = await tx
    .delete(profileCertifications)
    .where(and(eq(profileCertifications.userId, userId), isNull(profileCertifications.fileR2Key)))
    .returning(CERTIFICATION_IDENTITY_COLUMNS);
  // Ordered so that the same stored list always matches the same way. An empty issuer or date comes
  // last, so a CV entry that fits several takes one that says more.
  const kept = await tx
    .select(CERTIFICATION_IDENTITY_COLUMNS)
    .from(profileCertifications)
    .where(eq(profileCertifications.userId, userId))
    .orderBy(asc(profileCertifications.issuer), asc(profileCertifications.issueDate));
  const added = certificationsToWrite(kept, deleted, certifications);
  if (added.length === 0) return;
  if (kept.length + added.length > MAX_ENTRIES_PER_COLLECTION) {
    throw new ProfileCollectionError(
      "profile_collection_limit_reached",
      `You can add at most ${MAX_ENTRIES_PER_COLLECTION} entries to this section`,
    );
  }
  await tx.insert(profileCertifications).values(added.map((input) => ({ userId, ...input })));
};

// Replaces each present section inside the caller's transaction.
const replaceSections = async (
  tx: Transaction,
  userId: string,
  sections: ParsedImport,
): Promise<void> => {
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
    await replaceCertificationsWithoutFile(tx, userId, sections.certifications);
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
};

// The lock is held to the end of the transaction, so a second import of the same account waits and
// then replaces what the first wrote. "no key update" lets other rows of the account still be added.
const lockActiveAccount = async (tx: Transaction, userId: string): Promise<void> => {
  const [account] = await tx
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .for("no key update");
  if (account?.status === "deactivated") {
    throw new ProfileFileError(ACCOUNT_DEACTIVATED_CODE, ACCOUNT_DEACTIVATED_MESSAGE);
  }
};

// Imports, in one transaction, every section present in `payload`. Skills keep the ones whose names match,
// with their order and links, and add the rest at the end. Certifications that hold a file are kept and
// the others are replaced. Every other section is replaced. Any item an input parser refuses, or a
// certification list past the limit, rolls the whole import back. Sections absent from the payload are
// untouched.
export const importCvSections = async (
  userId: string,
  payload: unknown,
  db: Database = getDb(),
): Promise<void> => {
  const sections = parseImportPayload(payload);
  await db.transaction(async (tx) => {
    await lockActiveAccount(tx, userId);
    await replaceSections(tx, userId, sections);
  });
};
