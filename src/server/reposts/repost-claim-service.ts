import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-claim-service");

import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { isRepostIdShaped } from "@/lib/reposts/repost-id";
import { getDb, type Database } from "@/server/db/client";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import {
  competitions,
  institutionMemberships,
  institutions,
  repostClaimActionEnum,
  repostClaimMethodEnum,
  repostClaims,
} from "@/server/db/schema";
import { readUsableOrganizationEmailDomain } from "@/server/host-trust/host-trust-service";
import { ATTACHABLE_CLAIM_DOCUMENT_MAX_AGE_MS } from "@/server/reposts/claim-document-age";
import {
  anApprovedClaimExists,
  assertRepostStillOpenToClaims,
  claimNotFoundError,
  claimNotOpenError,
  markClaimDisputed,
  readRepostRow,
  repostNotFoundError,
  requireUsableClaimTarget,
} from "@/server/reposts/repost-claim-approval";
import { organizationEmailMatch } from "@/server/reposts/repost-claim-proof";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";
import { storageUnavailableError } from "@/server/competitions/competition-image-service";
import { assertAccountMayActOnReposts } from "@/server/reposts/repost-manual-mutation";
import {
  enqueueClaimApprovalNotices,
  posterOf,
  type ClaimApprovalNoticeFacts,
} from "@/server/reposts/repost-notice-enqueue";
import type { TransactionClient } from "@/server/reposts/repost-staff-mutation";
import { generatePresignedPutUrl, headObject, isR2Available } from "@/server/storage/r2.client";
import { R2_PREFIX_REPOST_CLAIMS } from "@/server/storage/r2-key-prefixes";

type Reader = Pick<Database, "select">;
type ClaimMethod = (typeof repostClaimMethodEnum.enumValues)[number];
type ClaimAction = (typeof repostClaimActionEnum.enumValues)[number];

export type ClaimFilingOutcome = "pending" | "disputed";

export type RepostClaimant = { userId: string };

/** What a claim request carries. Each field is checked before anything is read or written. */
export type ClaimFilingInput = {
  method: unknown;
  claimAction: unknown;
  targetInstitutionId: unknown;
};

export type FiledClaim = { claimId: string; outcome: ClaimFilingOutcome };

// What the caller needs after the commit: the answer, and the facts the notices are built from.
type FilingResult = { filed: FiledClaim; noticeFacts: ClaimApprovalNoticeFacts };

export type ClaimTarget = { institutionId: string; displayName: string; slug: string };

export type OpenClaimView = {
  id: string;
  status: "pending" | "disputed";
  claimAction: ClaimAction;
  documentCount: number;
};

export type ClaimPageState = {
  title: string;
  organizerLine: string;
  sourcePlatform: RepostRow["sourcePlatform"];
  offersOrganizationEmail: boolean;
  offersInstagramBio: boolean;
  targets: ClaimTarget[];
  // The current public address of the repost, as a path.
  repostPath: string;
  openClaim: OpenClaimView | null;
};

const CLAIM_DOCUMENT_EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

export const CLAIM_DOCUMENT_RULES = {
  maxDocuments: 3,
  maxBytes: 10 * 1024 * 1024,
  mimeTypes: Object.keys(CLAIM_DOCUMENT_EXTENSIONS),
} as const;

const DOCUMENT_UPLOAD_URL_EXPIRY_SECONDS = 300;
// What the key check accepts after the claim's own folder.
const KEY_TAIL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const INSTAGRAM_HANDLE_PATTERN = /^[a-z0-9._]+$/;
const OPEN_CLAIM_UNIQUE_INDEX = "repost_claims_competition_claimant_open_unique_idx";

const methodUnavailableError = (): RepostError =>
  new RepostError(
    "repost_claim_method_unavailable",
    400,
    "Cara bukti ini tidak tersedia untuk lomba ini.",
  );

const emailMismatchError = (): RepostError =>
  new RepostError(
    "repost_claim_email_mismatch",
    422,
    "Domain email organisasi Anda tidak cocok dengan situs penyelenggara.",
  );

const openClaimExistsError = (): RepostError =>
  new RepostError(
    "repost_claim_open_exists",
    409,
    "Anda sudah punya klaim yang menunggu untuk lomba ini.",
  );

const documentLimitError = (): RepostError =>
  new RepostError(
    "repost_claim_document_limit",
    409,
    `Maksimal ${CLAIM_DOCUMENT_RULES.maxDocuments} dokumen per klaim.`,
  );

/** Answers not found before any database call when the id in the address is not shaped as an id. */
export const assertClaimIdShaped = (claimId: string): void => {
  if (!isRepostIdShaped(claimId)) throw claimNotFoundError();
};

// ── Reading what a claim may be filed on ─────────────────────────────────────────────────────

const lockRepostRow = async (
  tx: TransactionClient,
  competitionId: string,
): Promise<RepostRow | undefined> => {
  const [row] = await tx
    .select()
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1)
    .for("update");
  return row;
};

const isInHouseWorkspace = async (db: Reader, institutionId: string): Promise<boolean> => {
  const [row] = await db
    .select({ isHouseWorkspace: institutions.isHouseWorkspace })
    .from(institutions)
    .where(eq(institutions.id, institutionId))
    .limit(1);
  return row?.isHouseWorkspace === true;
};

/**
 * The repost when a claim may be filed on it. A hosted competition, a missing, draft, deleted or
 * taken-down repost, and a repost a trusted workspace posted under its own name are each refused.
 */
const assertRepostClaimable = async (
  db: Reader,
  repost: RepostRow | undefined,
  now: Date,
): Promise<RepostRow> => {
  if (repost === undefined) throw repostNotFoundError();
  if (repost.channel === "hosted") {
    throw new RepostError("repost_not_hosted", 404, "Repost tidak ditemukan.");
  }
  if (repost.status !== "published") throw repostNotFoundError();
  await assertRepostStillOpenToClaims(db, repost, now);
  if (repost.claimedAt === null && !(await isInHouseWorkspace(db, repost.institutionId))) {
    throw new RepostError(
      "repost_not_claimable",
      409,
      "Lomba ini sudah dikelola penyelenggaranya.",
    );
  }
  return repost;
};

// ── The proof of a claim ─────────────────────────────────────────────────────────────────────

const instagramHandleOf = (repost: RepostRow): string | null => {
  if (repost.sourcePlatform !== "instagram") return null;
  const handle = repost.sourceAccount?.trim().toLowerCase().replace(/^@/, "");
  if (handle === undefined || !INSTAGRAM_HANDLE_PATTERN.test(handle)) return null;
  return handle;
};

// The domain or handle the server matched, never text the claimant typed. Null for staff_check.
const resolveProofValue = async (
  tx: TransactionClient,
  claimantUserId: string,
  repost: RepostRow,
  method: ClaimMethod,
): Promise<string | null> => {
  if (method === "staff_check") return null;

  if (method === "instagram_bio") {
    const handle = instagramHandleOf(repost);
    if (handle === null) throw methodUnavailableError();
    return handle;
  }

  const emailDomain = await readUsableOrganizationEmailDomain(tx, claimantUserId);
  if (emailDomain === null) throw methodUnavailableError();
  const websiteUrl = repost.organizerWebsiteUrl;
  const matchedDomain =
    websiteUrl === null ? null : organizationEmailMatch(emailDomain, websiteUrl);
  if (matchedDomain === null) throw emailMismatchError();
  return matchedDomain.trim().toLowerCase();
};

// ── Filing a claim ───────────────────────────────────────────────────────────────────────────

type ParsedFiling = {
  method: ClaimMethod;
  claimAction: ClaimAction;
  targetInstitutionId: string | null;
};

const parseFiling = (input: ClaimFilingInput): ParsedFiling => {
  const method = repostClaimMethodEnum.enumValues.find((value) => value === input.method);
  if (method === undefined) {
    throw invalidRepostValue("method", SENTENCES.fixed.proof_type_missing, {
      reason: "proof_type_missing",
    });
  }
  const claimAction = repostClaimActionEnum.enumValues.find((value) => value === input.claimAction);
  if (claimAction === undefined) {
    throw invalidRepostValue("claimAction", SENTENCES.fixed.claim_action_missing, {
      reason: "claim_action_missing",
    });
  }
  if (claimAction === "take_down") return { method, claimAction, targetInstitutionId: null };

  const target = input.targetInstitutionId;
  if (typeof target !== "string" || target === "") {
    throw invalidRepostValue("targetInstitutionId", SENTENCES.fixed.claim_target_missing, {
      reason: "claim_target_missing",
    });
  }
  return { method, claimAction, targetInstitutionId: target };
};

const insertPendingClaim = async (
  tx: TransactionClient,
  claimantUserId: string,
  repost: RepostRow,
  filing: ParsedFiling,
  proofValue: string | null,
): Promise<string> => {
  const [row] = await tx
    .insert(repostClaims)
    .values({
      competitionId: repost.id,
      claimantUserId,
      method: filing.method,
      claimAction: filing.claimAction,
      proofValue,
      status: "pending",
      targetInstitutionId: filing.targetInstitutionId,
    })
    .returning({ id: repostClaims.id });
  if (!row) throw new Error("Failed to store the claim");
  return row.id;
};

// A claim of a repost another claim already won is stored as disputed.
const settleFiledStatus = async (
  tx: TransactionClient,
  claimId: string,
  repost: RepostRow,
): Promise<ClaimFilingOutcome> => {
  if (await anApprovedClaimExists(tx, repost)) {
    await markClaimDisputed(tx, claimId);
    return "disputed";
  }
  return "pending";
};

// The row lock orders a filing against the approval of another claim of the same repost.
const fileUnderRepostLock = (
  db: Database,
  claimant: RepostClaimant,
  competitionId: string,
  filing: ParsedFiling,
  now: Date,
): Promise<FilingResult> =>
  db.transaction(async (tx) => {
    const lockedRow = await lockRepostRow(tx, competitionId);
    const repost = await assertRepostClaimable(tx, lockedRow, now);
    const proofValue = await resolveProofValue(tx, claimant.userId, repost, filing.method);
    const claimId = await insertPendingClaim(tx, claimant.userId, repost, filing, proofValue);
    const outcome = await settleFiledStatus(tx, claimId, repost);
    return {
      filed: { claimId, outcome },
      noticeFacts: {
        competitionId,
        outcome,
        claimantUserId: claimant.userId,
        claimAction: filing.claimAction,
        posterUserId: posterOf(repost),
      },
    };
  });

const isOpenClaimViolation = (error: unknown): boolean => {
  const driverError = findPostgresDriverError(error);
  if (driverError === undefined || driverError.code !== "23505") return false;
  if ((driverError.constraint_name ?? driverError.constraint) === OPEN_CLAIM_UNIQUE_INDEX) {
    return true;
  }
  return (driverError.detail ?? "").includes("(competition_id, claimant_user_id)");
};

const fileUnlessAlreadyOpen = async (
  db: Database,
  claimant: RepostClaimant,
  competitionId: string,
  filing: ParsedFiling,
  now: Date,
): Promise<FilingResult> => {
  try {
    return await fileUnderRepostLock(db, claimant, competitionId, filing, now);
  } catch (error) {
    if (isOpenClaimViolation(error)) throw openClaimExistsError();
    throw error;
  }
};

/**
 * Files a claim of a repost as its organiser, to move it into a workspace the claimant runs or to
 * take it down. Staff check every claim, so it is stored as pending, or as disputed when the repost
 * is already claimed. Nothing of the repost changes here.
 */
export const fileRepostClaim = async (
  claimant: RepostClaimant,
  competitionId: string,
  input: ClaimFilingInput,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<FiledClaim> => {
  const filing = parseFiling(input);
  await assertAccountMayActOnReposts(claimant.userId, db);
  const storedRow = await readRepostRow(db, competitionId);
  const repost = await assertRepostClaimable(db, storedRow, now);
  await db.transaction((tx) => resolveProofValue(tx, claimant.userId, repost, filing.method));
  if (filing.claimAction === "move") {
    await requireUsableClaimTarget(db, claimant.userId, filing.targetInstitutionId);
  }

  const { filed, noticeFacts } = await fileUnlessAlreadyOpen(
    db,
    claimant,
    competitionId,
    filing,
    now,
  );
  await enqueueClaimApprovalNotices(noticeFacts);
  return filed;
};

// ── What the claim page shows ────────────────────────────────────────────────────────────────

/** The workspaces the claimant runs that may take a moved repost: active owner or staff, not suspended, not the house. */
export const listClaimTargets = async (
  claimantUserId: string,
  db: Database = getDb(),
): Promise<ClaimTarget[]> =>
  db
    .select({
      institutionId: institutions.id,
      displayName: institutions.displayName,
      slug: institutions.slug,
    })
    .from(institutionMemberships)
    .innerJoin(institutions, eq(institutions.id, institutionMemberships.institutionId))
    .where(
      and(
        eq(institutionMemberships.userId, claimantUserId),
        eq(institutionMemberships.status, "active"),
        inArray(institutionMemberships.membershipRole, ["institution_owner", "institution_staff"]),
        eq(institutions.isHouseWorkspace, false),
        isNull(institutions.suspendedAt),
      ),
    )
    .orderBy(asc(institutions.displayName));

const readOpenClaimView = async (
  db: Reader,
  claimantUserId: string,
  competitionId: string,
): Promise<OpenClaimView | null> => {
  const [claim] = await db
    .select({
      id: repostClaims.id,
      status: repostClaims.status,
      claimAction: repostClaims.claimAction,
      documentR2Keys: repostClaims.documentR2Keys,
    })
    .from(repostClaims)
    .where(
      and(
        eq(repostClaims.competitionId, competitionId),
        eq(repostClaims.claimantUserId, claimantUserId),
        inArray(repostClaims.status, ["pending", "disputed"]),
      ),
    )
    .limit(1);
  if (!claim) return null;
  const status = claim.status === "disputed" ? "disputed" : "pending";
  return {
    id: claim.id,
    status,
    claimAction: claim.claimAction,
    documentCount: claim.documentR2Keys.length,
  };
};

const readRepostPath = async (db: Reader, repost: RepostRow): Promise<string> => {
  const [workspace] = await db
    .select({ slug: institutions.slug })
    .from(institutions)
    .where(eq(institutions.id, repost.institutionId))
    .limit(1);
  if (!workspace) throw new Error("The workspace of the repost does not exist");
  return `/competitions/${workspace.slug}/${repost.slug}`;
};

const organizerLineOf = (repost: RepostRow): string => {
  const name = repost.organizerDisplayName?.trim();
  if (name) return name;
  return repost.sourceAccount ?? "";
};

/** Everything the claim page needs, or the refusal a claim on this repost would get. */
export const readClaimPageState = async (
  claimantUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<ClaimPageState> => {
  const storedRow = await readRepostRow(db, competitionId);
  const repost = await assertRepostClaimable(db, storedRow, now);
  const organizationEmailDomain = await db.transaction((tx) =>
    readUsableOrganizationEmailDomain(tx, claimantUserId),
  );
  return {
    title: repost.title,
    organizerLine: organizerLineOf(repost),
    sourcePlatform: repost.sourcePlatform,
    offersOrganizationEmail: organizationEmailDomain !== null,
    offersInstagramBio: instagramHandleOf(repost) !== null,
    targets: await listClaimTargets(claimantUserId, db),
    repostPath: await readRepostPath(db, repost),
    openClaim: await readOpenClaimView(db, claimantUserId, competitionId),
  };
};

// ── Claim documents ──────────────────────────────────────────────────────────────────────────

export type ClaimDocumentUploadGrant = { uploadUrl: string; fileKey: string; expiresAt: Date };

type OwnClaim = typeof repostClaims.$inferSelect;

const claimKeyPrefix = (userId: string, claimId: string): string =>
  R2_PREFIX_REPOST_CLAIMS.replace("{userId}", userId).replace("{claimId}", claimId);

const assertClaimIsOpen = (claim: OwnClaim): void => {
  if (claim.status !== "pending" && claim.status !== "disputed") throw claimNotOpenError();
};

const ownClaimCondition = (claimantUserId: string, competitionId: string, claimId: string) =>
  and(
    eq(repostClaims.id, claimId),
    eq(repostClaims.competitionId, competitionId),
    eq(repostClaims.claimantUserId, claimantUserId),
  );

const readOwnOpenClaim = async (
  db: Reader,
  claimantUserId: string,
  competitionId: string,
  claimId: string,
): Promise<OwnClaim> => {
  const [claim] = await db
    .select()
    .from(repostClaims)
    .where(ownClaimCondition(claimantUserId, competitionId, claimId))
    .limit(1);
  if (!claim) throw claimNotFoundError();
  assertClaimIsOpen(claim);
  return claim;
};

const SENTENCES = REPOST_VALUE_WORDS.id;

const documentTypeError = (field: string): RepostError =>
  invalidRepostValue(field, SENTENCES.fixed.claim_document_wrong_type, {
    reason: "claim_document_wrong_type",
  });

const documentTooLargeError = (field: string): RepostError =>
  invalidRepostValue(field, SENTENCES.fixed.document_too_large, { reason: "document_too_large" });

const assertDocumentFileAllowed = (file: {
  contentType: unknown;
  sizeBytes: unknown;
}): { contentType: string; sizeBytes: number } => {
  const { contentType, sizeBytes } = file;
  const allowedTypes: readonly unknown[] = CLAIM_DOCUMENT_RULES.mimeTypes;
  if (typeof contentType !== "string" || !allowedTypes.includes(contentType)) {
    throw documentTypeError("mimeType");
  }
  if (typeof sizeBytes !== "number" || !Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw invalidRepostValue("sizeBytes", SENTENCES.fixed.document_size_not_valid, {
      reason: "document_size_not_valid",
    });
  }
  if (sizeBytes > CLAIM_DOCUMENT_RULES.maxBytes) {
    throw documentTooLargeError("sizeBytes");
  }
  return { contentType, sizeBytes };
};

/**
 * Presigns a direct-to-storage PUT for one document of the claimant's own open claim. It writes
 * nothing: the key reaches the claim only when it is attached.
 */
export const createClaimDocumentUploadGrant = async (
  claimant: RepostClaimant,
  competitionId: string,
  claimId: string,
  file: { contentType: unknown; sizeBytes: unknown },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<ClaimDocumentUploadGrant> => {
  const claim = await readOwnOpenClaim(db, claimant.userId, competitionId, claimId);
  const { contentType, sizeBytes } = assertDocumentFileAllowed(file);
  if (claim.documentR2Keys.length >= CLAIM_DOCUMENT_RULES.maxDocuments) throw documentLimitError();
  if (!isR2Available()) throw storageUnavailableError();

  const extension = CLAIM_DOCUMENT_EXTENSIONS[contentType];
  const fileKey = `${claimKeyPrefix(claimant.userId, claim.id)}${randomUUID()}.${extension}`;
  const uploadUrl = await generatePresignedPutUrl(
    fileKey,
    contentType,
    DOCUMENT_UPLOAD_URL_EXPIRY_SECONDS,
    sizeBytes,
  );
  return {
    uploadUrl,
    fileKey,
    expiresAt: new Date(now.getTime() + DOCUMENT_UPLOAD_URL_EXPIRY_SECONDS * 1000),
  };
};

const assertKeyBelongsToClaim = (userId: string, claimId: string, fileKey: unknown): string => {
  const prefix = claimKeyPrefix(userId, claimId);
  const refusal = invalidRepostValue("fileKey", "Dokumen tidak cocok dengan klaim ini.");
  if (typeof fileKey !== "string" || !fileKey.startsWith(prefix)) throw refusal;
  if (!KEY_TAIL_PATTERN.test(fileKey.slice(prefix.length))) throw refusal;
  return fileKey;
};

// A file with no storage time is one the daily purge keeps too.
const assertDocumentWasStoredRecently = (storedAt: Date | null): void => {
  if (!storedAt) return;
  if (Date.now() - storedAt.getTime() <= ATTACHABLE_CLAIM_DOCUMENT_MAX_AGE_MS) return;
  throw invalidRepostValue("fileKey", SENTENCES.fixed.document_upload_expired, {
    reason: "document_upload_expired",
  });
};

const assertObjectIsAnAllowedDocument = async (fileKey: string): Promise<void> => {
  if (!isR2Available()) throw storageUnavailableError();
  const object = await headObject(fileKey);
  if (object === null) {
    throw invalidRepostValue("fileKey", SENTENCES.fixed.document_not_uploaded, {
      reason: "document_not_uploaded",
    });
  }
  assertDocumentWasStoredRecently(object.lastModified);
  if (object.sizeBytes > CLAIM_DOCUMENT_RULES.maxBytes) {
    throw documentTooLargeError("fileKey");
  }
  const allowedTypes: readonly unknown[] = CLAIM_DOCUMENT_RULES.mimeTypes;
  if (object.contentType !== null && !allowedTypes.includes(object.contentType)) {
    throw documentTypeError("fileKey");
  }
};

/** Attaches an uploaded object to the claimant's own open claim, after its key, size and type are checked. */
export const attachClaimDocument = async (
  claimant: RepostClaimant,
  competitionId: string,
  claimId: string,
  fileKeyInput: unknown,
  db: Database = getDb(),
): Promise<{ documentCount: number }> => {
  const fileKey = assertKeyBelongsToClaim(claimant.userId, claimId, fileKeyInput);
  await assertObjectIsAnAllowedDocument(fileKey);

  return db.transaction(async (tx) => {
    const [claim] = await tx
      .select()
      .from(repostClaims)
      .where(ownClaimCondition(claimant.userId, competitionId, claimId))
      .limit(1)
      .for("update");
    if (!claim) throw claimNotFoundError();
    assertClaimIsOpen(claim);
    if (claim.documentR2Keys.length >= CLAIM_DOCUMENT_RULES.maxDocuments) {
      throw documentLimitError();
    }
    if (claim.documentR2Keys.includes(fileKey)) {
      throw invalidRepostValue("fileKey", SENTENCES.fixed.document_already_attached, {
        reason: "document_already_attached",
      });
    }

    const documentR2Keys = [...claim.documentR2Keys, fileKey];
    await tx.update(repostClaims).set({ documentR2Keys }).where(eq(repostClaims.id, claim.id));
    return { documentCount: documentR2Keys.length };
  });
};
