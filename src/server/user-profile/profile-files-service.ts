import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/user-profile/profile-files-service");

import { randomUUID } from "node:crypto";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import { profileCertifications, userProfiles } from "@/server/db/schema";
import {
  deleteObject,
  generatePresignedGetUrl,
  generatePresignedPutUrl,
  isR2Available,
  readObjectHead,
} from "@/server/storage/r2.client";
import { detectFileFamily, type DetectedFileFamily } from "@/server/storage/file-signature";
import {
  PROFILE_FILE_READ_EXPIRY_SECONDS,
  PROFILE_FILE_RULES,
  PROFILE_FILE_UPLOAD_EXPIRY_SECONDS,
  ProfileFileError,
  RESUME_DOCX_MIME_TYPE,
  RESUME_PDF_MIME_TYPE,
  RESUME_SIGNATURE_MISMATCH_MESSAGE,
  type ProfileFileMetadata,
  type ProfileFileUploadRequest,
} from "@/server/user-profile/profile-files-core";
import { logger } from "@/lib/logger";

export type UploadUrlGrant = { uploadUrl: string; fileKey: string; expiresAt: Date };

// Presign a read URL for a stored key. Returns null when there is no key or R2 is unavailable, so
// callers degrade gracefully (a missing avatar/resume/cert-file link, never a 500).
export const resolveProfileFileUrl = async (key: string | null): Promise<string | null> => {
  if (!key || !isR2Available()) {
    return null;
  }
  try {
    return await generatePresignedGetUrl(key, PROFILE_FILE_READ_EXPIRY_SECONDS);
  } catch (error) {
    logger.warn("profile.file.read-url.failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
};

export const assertR2Available = (): void => {
  if (!isR2Available()) {
    throw new ProfileFileError(
      "profile_file_unavailable",
      "File storage is not configured — uploads are temporarily unavailable",
    );
  }
};

const mintUploadUrl = async (
  fileKey: string,
  request: ProfileFileUploadRequest,
  now: Date,
): Promise<UploadUrlGrant> => {
  const uploadUrl = await generatePresignedPutUrl(
    fileKey,
    request.mimeType,
    PROFILE_FILE_UPLOAD_EXPIRY_SECONDS,
    request.sizeBytes,
  );
  const expiresAt = new Date(now.getTime() + PROFILE_FILE_UPLOAD_EXPIRY_SECONDS * 1000);
  return { uploadUrl, fileKey, expiresAt };
};

const assertKeyPrefix = (key: string, prefix: string): void => {
  if (!key.startsWith(prefix)) {
    throw new ProfileFileError(
      "profile_file_invalid_key",
      "fileKey is not scoped to this upload target",
    );
  }
};

// Ensures a user_profiles row exists before setting a file column (a fresh account may not have
// one yet), then applies the column updates. `updateOverrides` replace a column's value only when
// the row already exists, and may read the stored row.
const upsertProfileColumns = async (
  userId: string,
  columns: Partial<typeof userProfiles.$inferInsert>,
  db: Database,
  updateOverrides: Partial<Record<keyof typeof userProfiles.$inferInsert, SQL>> = {},
): Promise<void> => {
  await db
    .insert(userProfiles)
    .values({ userId, ...columns })
    .onConflictDoUpdate({
      target: userProfiles.userId,
      set: { ...columns, ...updateOverrides, updatedAt: new Date() },
    });
};

// ── Avatar ────────────────────────────────────────────────────────────────

export const generateAvatarUploadUrl = async (
  userId: string,
  request: ProfileFileUploadRequest,
  now: Date = new Date(),
): Promise<UploadUrlGrant> => {
  assertR2Available();
  const fileKey = `${PROFILE_FILE_RULES.avatar.prefix}/${userId}/${randomUUID()}`;
  return mintUploadUrl(fileKey, request, now);
};

export const recordAvatar = async (
  userId: string,
  metadata: ProfileFileMetadata,
  db: Database = getDb(),
): Promise<void> => {
  assertKeyPrefix(metadata.fileKey, `${PROFILE_FILE_RULES.avatar.prefix}/${userId}/`);
  await upsertProfileColumns(userId, { avatarR2Key: metadata.fileKey }, db);
};

export const deleteAvatar = async (userId: string, db: Database = getDb()): Promise<void> => {
  await db
    .update(userProfiles)
    .set({ avatarR2Key: null, updatedAt: new Date() })
    .where(eq(userProfiles.userId, userId));
};

// ── Banner ────────────────────────────────────────────────────────────────

export const generateBannerUploadUrl = async (
  userId: string,
  request: ProfileFileUploadRequest,
  now: Date = new Date(),
): Promise<UploadUrlGrant> => {
  assertR2Available();
  const fileKey = `${PROFILE_FILE_RULES.banner.prefix}/${userId}/${randomUUID()}`;
  return mintUploadUrl(fileKey, request, now);
};

export const recordBanner = async (
  userId: string,
  metadata: ProfileFileMetadata,
  db: Database = getDb(),
): Promise<void> => {
  assertKeyPrefix(metadata.fileKey, `${PROFILE_FILE_RULES.banner.prefix}/${userId}/`);
  await upsertProfileColumns(userId, { bannerR2Key: metadata.fileKey }, db);
};

export const deleteBanner = async (userId: string, db: Database = getDb()): Promise<void> => {
  await db
    .update(userProfiles)
    .set({ bannerR2Key: null, updatedAt: new Date() })
    .where(eq(userProfiles.userId, userId));
};

// ── Resume ──────────────────────────────────────────────────────────────────

export const generateResumeUploadUrl = async (
  userId: string,
  request: ProfileFileUploadRequest,
  now: Date = new Date(),
): Promise<UploadUrlGrant> => {
  assertR2Available();
  const fileKey = `${PROFILE_FILE_RULES.resume.prefix}/${userId}/${randomUUID()}`;
  return mintUploadUrl(fileKey, request, now);
};

const RESUME_SIGNATURE_READ_BYTES = 16;

export const expectedFamilyForResumeMime = (mimeType: string | null): DetectedFileFamily | null => {
  if (mimeType === RESUME_PDF_MIME_TYPE) return "application/pdf";
  if (mimeType === RESUME_DOCX_MIME_TYPE) return "application/zip";
  return null;
};

export const assertResumeBytesMatchMime = (bytes: Uint8Array, mimeType: string | null): void => {
  const expected = expectedFamilyForResumeMime(mimeType);
  if (expected === null || detectFileFamily(bytes) !== expected) {
    throw new ProfileFileError(
      "profile_resume_signature_mismatch",
      RESUME_SIGNATURE_MISMATCH_MESSAGE,
    );
  }
};

// The browser declares the type; only the stored bytes prove it. Throws before any column is
// written, so a mismatched upload never becomes the profile's resume.
const assertStoredResumeMatchesDeclaredType = async (
  metadata: ProfileFileMetadata,
): Promise<void> => {
  assertR2Available();
  const head = await readObjectHead(metadata.fileKey, RESUME_SIGNATURE_READ_BYTES);
  assertResumeBytesMatchMime(head, metadata.mimeType);
};

const readStoredResumeKey = async (userId: string, db: Database): Promise<string | null> => {
  const [profile] = await db
    .select({ resumeR2Key: userProfiles.resumeR2Key })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  return profile?.resumeR2Key ?? null;
};

// A failed delete leaves an orphan object and must not fail an upload that is already recorded.
const deleteReplacedResumeObject = async (oldKey: string): Promise<void> => {
  try {
    await deleteObject(oldKey);
  } catch (error) {
    logger.warn("profile.resume.replaced-object-delete.failed", {
      key: oldKey,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

// A first upload is public. A replacement keeps the public or private status the owner set on the
// CV it replaces, and the replaced object is deleted once the new row is written.
export const recordResume = async (
  userId: string,
  metadata: ProfileFileMetadata,
  db: Database = getDb(),
): Promise<void> => {
  assertKeyPrefix(metadata.fileKey, `${PROFILE_FILE_RULES.resume.prefix}/${userId}/`);
  await assertStoredResumeMatchesDeclaredType(metadata);
  const replacedKey = await readStoredResumeKey(userId, db);
  await upsertProfileColumns(
    userId,
    {
      resumeR2Key: metadata.fileKey,
      resumeFileName: metadata.fileName,
      resumeSizeBytes: metadata.sizeBytes,
      resumeMimeType: metadata.mimeType,
      resumeUploadedAt: new Date(),
      resumePublic: true,
    },
    db,
    {
      resumePublic: sql`CASE WHEN ${userProfiles.resumeR2Key} IS NULL THEN true ELSE ${userProfiles.resumePublic} END`,
    },
  );
  if (replacedKey !== null && replacedKey !== metadata.fileKey) {
    await deleteReplacedResumeObject(replacedKey);
  }
};

export const deleteResume = async (userId: string, db: Database = getDb()): Promise<void> => {
  await db
    .update(userProfiles)
    .set({
      resumeR2Key: null,
      resumeFileName: null,
      resumeSizeBytes: null,
      resumeMimeType: null,
      resumeUploadedAt: null,
      resumePublic: false,
      updatedAt: new Date(),
    })
    .where(eq(userProfiles.userId, userId));
};

export const setResumeVisibility = async (
  userId: string,
  isPublic: boolean,
  db: Database = getDb(),
): Promise<void> => {
  await db
    .update(userProfiles)
    .set({ resumePublic: isPublic, updatedAt: new Date() })
    .where(eq(userProfiles.userId, userId));
};

// ── Certificate file ──────────────────────────────────────────────────────────

// Confirms the certification row belongs to the caller before minting an upload URL.
const requireOwnedCertification = async (
  userId: string,
  certId: string,
  db: Database,
): Promise<void> => {
  const [row] = await db
    .select({ id: profileCertifications.id })
    .from(profileCertifications)
    .where(and(eq(profileCertifications.id, certId), eq(profileCertifications.userId, userId)))
    .limit(1);
  if (!row) {
    throw new ProfileFileError("profile_file_not_found", "Certification not found");
  }
};

export const generateCertificationFileUploadUrl = async (
  userId: string,
  certId: string,
  request: ProfileFileUploadRequest,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<UploadUrlGrant> => {
  assertR2Available();
  await requireOwnedCertification(userId, certId, db);
  const fileKey = `${PROFILE_FILE_RULES.certification.prefix}/${userId}/${certId}/${randomUUID()}`;
  return mintUploadUrl(fileKey, request, now);
};

export const recordCertificationFile = async (
  userId: string,
  certId: string,
  metadata: ProfileFileMetadata,
  db: Database = getDb(),
): Promise<void> => {
  assertKeyPrefix(
    metadata.fileKey,
    `${PROFILE_FILE_RULES.certification.prefix}/${userId}/${certId}/`,
  );
  const [row] = await db
    .update(profileCertifications)
    .set({
      fileR2Key: metadata.fileKey,
      fileName: metadata.fileName,
      fileSizeBytes: metadata.sizeBytes,
      fileMimeType: metadata.mimeType,
      updatedAt: sql`now()`,
    })
    .where(and(eq(profileCertifications.id, certId), eq(profileCertifications.userId, userId)))
    .returning({ id: profileCertifications.id });
  if (!row) {
    throw new ProfileFileError("profile_file_not_found", "Certification not found");
  }
};

export const deleteCertificationFile = async (
  userId: string,
  certId: string,
  db: Database = getDb(),
): Promise<void> => {
  const [row] = await db
    .update(profileCertifications)
    .set({
      fileR2Key: null,
      fileName: null,
      fileSizeBytes: null,
      fileMimeType: null,
      updatedAt: sql`now()`,
    })
    .where(and(eq(profileCertifications.id, certId), eq(profileCertifications.userId, userId)))
    .returning({ id: profileCertifications.id });
  if (!row) {
    throw new ProfileFileError("profile_file_not_found", "Certification not found");
  }
};
