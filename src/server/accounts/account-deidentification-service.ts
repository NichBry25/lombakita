import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { logger } from "@/lib/logger";
import { toDialDigits } from "@/lib/competitions/organizer-contact";
import { DEIDENTIFIED_REPOST_TAKEDOWN_REASON } from "@/lib/reposts/repost-takedown-reasons";
import { getDb, type Database } from "@/server/db/client";
import { pgErrorCode } from "@/server/db/pg-error-code";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import {
  accounts,
  candidateProfiles,
  competitionAddressRedirects,
  competitionDocumentRequestFiles,
  competitionDocumentRequests,
  competitionRegistrations,
  competitionParticipantRemovals,
  competitionReports,
  competitionResults,
  competitionReviewUpvotes,
  competitionReviews,
  competitionSaves,
  competitionSubmissions,
  competitions,
  connectedAppGrants,
  financePaymentInstructionSnapshots,
  hostOrganizationEmails,
  institutionInvitations,
  institutionMemberships,
  institutionPaymentInstructions,
  institutionSocialLinks,
  institutionVerificationDocuments,
  institutionVerificationSubmissions,
  institutions,
  mfaFactors,
  mfaRecoveryCodes,
  notifications,
  organizationEmailChallenges,
  platformOpsNotes,
  profileCertifications,
  profileEducations,
  profileExperiences,
  profileSkills,
  profileSocialLinks,
  recruiterVerificationDocuments,
  recruiterVerificationSubmissions,
  type RecruiterVerificationTier,
  registrationSeenMarks,
  repostClaims,
  competitionContacts,
  repostTakedownRequests,
  sessions,
  teamCaptainOffers,
  teamInvitations,
  teams,
  userEmailVerificationTokens,
  userPasswordCredentials,
  userPasswordResetTokens,
  userPlatformRoles,
  userProfiles,
  users,
  verificationTokens,
} from "@/server/db/schema";
import {
  OperatorActorError,
  recordOperatorAuditEntry,
  resolvePlatformOpsActor,
  type OperatorActorTransaction,
} from "@/server/platform-ops/operator-actor";
import { reportUnexpectedErrorWithoutText } from "@/server/observability/report-unexpected-error";
import { ACCOUNT_DEIDENTIFICATION_REPORT_WHERE } from "@/lib/observability/scrub-sentry-event";
import { deleteObject, isR2Available, listObjects } from "@/server/storage/r2.client";
import {
  R2_PREFIX_AVATARS,
  R2_PREFIX_BANNERS,
  R2_PREFIX_INSTITUTION_BANNERS,
  R2_PREFIX_INSTITUTION_LOGOS,
  R2_PREFIX_PROFILE_CERTIFICATIONS,
  R2_PREFIX_RECRUITER_VERIFICATION,
  R2_PREFIX_REGISTRATION_DOCUMENTS,
  R2_PREFIX_REPOST_CLAIMS,
  R2_PREFIX_RESUMES,
  R2_PREFIX_VERIFICATION,
} from "@/server/storage/r2-key-prefixes";
import { R2_PREFIX_PAYMENT_INSTRUCTIONS } from "@/server/storage/r2-financial-key-prefixes";
import {
  enqueueSearchSyncForCompetitions,
  readCompetitionIdsOf,
} from "@/server/search/institution-search-resync";
import {
  hasCompetitionTransferAwaitingReview,
  hasInstitutionOpenPricedPayment,
} from "@/server/finance/paid-registration";
import { lockInstitutionOwnership } from "@/server/institution-members/owner-membership-lock";
import {
  DEIDENTIFIED_DISPLAY_NAME,
  DEIDENTIFIED_INSTITUTION_NAME,
  DEIDENTIFIED_INSTITUTION_SUSPENSION_REASON,
  DEIDENTIFIED_SUSPENSION_REASON,
  DEIDENTIFIED_TEXT,
  deidentifiedEmail,
  deidentifiedUsername,
} from "@/server/accounts/deidentified-identity";
import { recordRemovedHostIdentity } from "@/server/host-trust/removed-host-identity";
import { sweepOrphanedRequestObjects } from "@/server/registration-documents/registration-document-service";
import { deriveInstitutionSlugBase } from "@/server/institution-workspace/institution-core";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/accounts/account-deidentification-service");

// De-identify an account on its owner's request (LAUNCH-D104, LAUNCH-D172, TRUST-D12).
//
// The action is "completely and always": every file the person uploaded is deleted from storage,
// every row that exists only because they exist is removed, and every row other people depend on
// survives with the person's own text stripped out. `users` keeps the row and becomes a tombstone,
// which is what stops the account signing in again — the address it now holds can never resolve
// and the route's own suppression branch refuses to send to it.
//
// THREE ORDERED STAGES, and the order is the whole of the safety story.
//   rehearsal → storage → commit
// Every write the action performs runs to completion inside a transaction that always rolls back,
// before a single object is removed. A constraint, a permission problem or a bug that would fail
// the real transaction therefore fails while the account is still whole. Storage runs second,
// because an object delete cannot be rolled back: once it has happened the only way to finish is to
// run the action again, which is safe precisely because the commit has not happened yet. The
// commit is last, and it re-runs every precondition from the start.
//
// THE ACTOR IS RESOLVED TWICE, and that is deliberate (LAUNCH-D141). The pre-read resolves it to
// answer "may this account be the target", and the writing transaction resolves it AGAIN from its
// own handle rather than accepting the earlier value: a resolution taken outside the writing
// transaction is one a suspension can overtake, and the audit row this action writes must not name
// an actor the database has since stopped vouching for.
//
// WHAT CAN SURVIVE, stated rather than implied, and recorded as open debt in
// `docs/operations/account-deletion-procedure.md`: an object uploaded through a presigned URL that
// was minted before this operation ran, a registration created between the rehearsal and the
// commit, and a document file attached to a request on a registration the target holds alone after
// the files stage listed its prefix, whose row the commit removes while its object stays because
// the delete after the commit takes only the files that are named by key. The second is why the
// prefix list comes from the rehearsal's read rather than the pre-read's — the narrower gap, not a
// closed one. The commit can also refuse after the files stage, for example
// because a registration with an open payment was made in between. The account and its institution
// then stay while the files are already gone, the QRIS image included.
//
// THE FIRST IS BOUNDED BY THE URL'S OWN EXPIRY, and nothing here shortens it. A presigned PUT is
// valid until the moment it was signed to expire, so a URL minted a second before this action ran
// still uploads after it: at `SUBMISSIONS_UPLOAD_EXPIRY_SECONDS = 900`
// (`src/server/submissions/submission-constants.ts:9`), at `PRESIGNED_UPLOAD_EXPIRY_SECONDS = 300`
// (`src/server/registration-documents/registration-document-service.ts:75`), or at
// `PRESIGNED_URL_EXPIRY_SECONDS = 3600`
// (`src/server/institution-verification/submission-service.ts:34`) — the surfaces that write into
// the prefixes this action deletes. The object lands under a prefix that was already listed, and it
// is open debt until that URL expires; a rerun finds the account deactivated and does not collect
// it. Neither survivor is a reason to re-open an account the commit has already finished with.

export type DeidentificationErrorCode =
  | "deidentify_invalid_payload"
  | "deidentify_reason_required"
  | "deidentify_reason_too_long"
  | "deidentify_account_not_found"
  | "deidentify_target_is_operator"
  | "deidentify_already_done"
  | "deidentify_confirmation_mismatch"
  | "deidentify_last_owner"
  | "deidentify_sole_institution_has_transfer_awaiting_review"
  | "deidentify_sole_institution_has_open_payment"
  | "deidentify_sole_institution_has_open_invitation"
  | "deidentify_institution_named_after_username"
  | "deidentify_team_captain"
  | "deidentify_retry"
  | "deidentify_storage_unavailable"
  | "deidentify_rehearsal_failed"
  | "deidentify_storage_failed"
  | "deidentify_commit_failed";

// What the sentence of a refusal names, for a page that words it in the language of its reader.
export type DeidentificationErrorDetails = {
  institutionSlugs?: string[];
  teamCount?: number;
  // Sent only with the sentence that says so, because another retry can also follow the deletion.
  filesDeleted?: true;
};

export class DeidentificationError extends Error {
  constructor(
    public readonly code: DeidentificationErrorCode,
    public readonly status: 400 | 403 | 404 | 409 | 500 | 502 | 503,
    message: string,
    public readonly details?: DeidentificationErrorDetails,
  ) {
    super(message);
  }
}

// Audit event type. Distinct from `recruiter_tier.elevated` and from every suspension event: a
// reader of the trail must be able to tell "this account was de-identified" from "this account was
// suspended", because only the first is irreversible.
export const ACCOUNT_DEIDENTIFIED_EVENT = "account_deidentified";

// The one sentence the action says when it cannot get a consistent view before any file is deleted:
// a rollback it did not cause (a deadlock or a serialization failure, both of which Postgres raises
// as a transient abort) and a membership set that grew under it are the same answer to the operator,
// no row was changed, and running it again is the next step. A retry of the committing writes says
// DEIDENTIFY_COMMIT_FAILED_MESSAGE instead, because the files are deleted by then.
export const DEIDENTIFY_RETRY_MESSAGE =
  "Sedang ada perubahan lain pada akun atau institusi ini. Coba lagi.";

const DEIDENTIFY_COMMIT_FAILED_MESSAGE =
  "Berkas sudah dihapus tetapi data akun belum diubah. Jalankan lagi untuk menyelesaikan.";

// The retry of a committing run, which starts after the storage stage has deleted the files.
const retryAfterFilesWereDeleted = (): DeidentificationError =>
  new DeidentificationError("deidentify_retry", 503, DEIDENTIFY_COMMIT_FAILED_MESSAGE, {
    filesDeleted: true,
  });

export type DeidentifyAccountInput = {
  confirmUsername: string;
  reason: string;
};

export type DeidentifyAccountResult = {
  objectsDeleted: number;
  soleOwnedInstitutionIds: string[];
};

/**
 * The route's shape check, and only that. `deidentify_invalid_payload` is this module's counterpart
 * to `tier_invalid_payload` on the elevation route, and it is the one code here that no sentence in
 * the action's own vocabulary covers — a body that is not an object, or whose two fields are not
 * both strings, is not a confirmation that failed or a reason that is missing. Both of those are
 * decided later, by the vocabulary that means them.
 */
export const parseDeidentifyInput = (payload: unknown): DeidentifyAccountInput => {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new DeidentificationError(
      "deidentify_invalid_payload",
      400,
      "Request body must be a JSON object",
    );
  }

  const { confirmUsername, reason } = payload as {
    confirmUsername?: unknown;
    reason?: unknown;
  };

  if (typeof confirmUsername !== "string" || typeof reason !== "string") {
    throw new DeidentificationError(
      "deidentify_invalid_payload",
      400,
      "confirmUsername and reason must both be strings",
    );
  }

  // After trim, so trailing whitespace cannot make an acceptable reason unacceptable.
  if (reason.trim().length > 500) {
    throw new DeidentificationError(
      "deidentify_reason_too_long",
      400,
      "Alasan terlalu panjang (maksimal 500 karakter).",
    );
  }

  return { confirmUsername, reason };
};

/**
 * One registration the target holds. The two ids are what an R2 scope is built from; `teamId` is
 * what says whether that scope may be used at all.
 *
 * A registration with a team is one other people also hold, and the rows hanging off it are not
 * all the target's: a teammate's submission under this registration is theirs. Only the target's
 * own rows are touched there, and `deidentificationObjectPrefixes` lists no prefix for it — the
 * objects it does own are named by key from those rows.
 */
type TargetRegistration = {
  registrationId: string;
  competitionId: string;
  teamId: string | null;
};

type TargetFacts = {
  originalEmail: string;
  registrations: TargetRegistration[];
  soleOwnedInstitutionIds: string[];
};

type WriteOutcome = {
  rowsDeleted: Record<string, number>;
  rowsScrubbed: Record<string, number>;
  soleOwnedInstitutionIds: string[];
  // The competitions of those institutions, read by the writing transaction. Carried out of it
  // because their search documents are synced after the commit and never inside it.
  soleOwnedCompetitionIds: string[];
  // Carried out of the transaction because the storage stage needs them and must not read them for
  // itself: a listing taken before the stage runs is a listing a concurrent registration can overtake.
  registrations: TargetRegistration[];
  // The keys of the objects the submission scrub above emptied, read before it ran. Carried for the
  // same reason as the registrations: the store is cleaned after the transaction closes, and the
  // rows that named these objects no longer do.
  submissionKeys: string[];
  // The same, for the document-request files this run deleted that sit on a team registration the
  // target holds, or that the target uploaded to a team request on another member's registration.
  // The action keeps both out of the prefix list, so their objects have to be named individually.
  documentKeys: string[];
  // The requests this run locked, each with the key prefix parts the storage stage sweeps for objects no file row names.
  documentRequestsWritten: { requestId: string; competitionId: string; registrationId: string }[];
  // The QRIS objects named by a finance snapshot with no complete bank account, which the storage
  // stage must not remove.
  retainedKeys: string[];
};

// Thrown inside the rehearsal transaction to force its rollback. Never escapes `performWrites`:
// the catch there recognises it and returns the counts it carries, so the rehearsal's own writes
// are discarded while its measurements are kept.
class RehearsalRollback extends Error {
  constructor(readonly written: WriteOutcome) {
    super("rehearsal rollback");
  }
}

// ---------------------------------------------------------------------------------------------
// Preconditions.

const assertReasonPresent = (input: DeidentifyAccountInput): void => {
  if (input.reason.trim().length === 0) {
    throw new DeidentificationError("deidentify_reason_required", 400, "Alasan wajib diisi.");
  }
};

// The `preflight-owners` predicate from docs/operations/account-deletion-procedure.md, narrowed to
// institutions where someone other than the target is still an active member.
//
// The narrowing is the difference between the two operations. The procedure hard-deletes the
// account and its memberships, so an institution left without an active owner is left standing and
// unadministrable for everyone. This action de-identifies instead: an institution where the target
// is the only active member, of any kind, is suspended and scrubbed by the caller, because nobody
// is left in it. Where other people are still active they would be stranded without an owner, which
// is what the refusal is for.
const findInstitutionsWhereTargetIsLastActiveOwner = async (
  tx: OperatorActorTransaction,
  accountId: string,
): Promise<string[]> => {
  const rows = await tx.execute(sql`
    select i.slug
    from institutions i
    where exists (
        select 1 from institution_memberships mine
        where mine.institution_id = i.id
          and mine.user_id = ${accountId}
          and mine.membership_role = 'institution_owner'
          and mine.status = 'active'
      )
      and not exists (
        select 1 from institution_memberships other
        where other.institution_id = i.id
          and other.membership_role = 'institution_owner'
          and other.status = 'active'
          and other.user_id <> ${accountId}
      )
      and exists (
        select 1 from institution_memberships remaining
        where remaining.institution_id = i.id
          and remaining.status = 'active'
          and remaining.user_id <> ${accountId}
      )
    order by i.slug
  `);

  return [...rows].map((row) => (row as { slug: string }).slug);
};

// Every institution this target holds an ACTIVE membership of, whatever the role.
//
// The width is the point. What the writing transaction has to serialize is the institution, because
// every operation it can collide with, such as a demotion, a removal, the accept of an invitation or
// another de-identification, is keyed on the institution rather than on the role the target happens
// to hold there. Narrowing this to the ones the target OWNS would leave a membership of any other
// role locked by nobody.
const findInstitutionsWhereTargetIsActiveMember = async (
  tx: OperatorActorTransaction,
  accountId: string,
): Promise<string[]> => {
  const rows = await tx.execute(sql`
    select i.id
    from institutions i
    where exists (
        select 1 from institution_memberships mine
        where mine.institution_id = i.id
          and mine.user_id = ${accountId}
          and mine.status = 'active'
      )
    order by i.id
  `);

  return [...rows].map((row) => (row as { id: string }).id);
};

const assertNotLastActiveOwner = async (
  tx: OperatorActorTransaction,
  accountId: string,
): Promise<void> => {
  const slugs = await findInstitutionsWhereTargetIsLastActiveOwner(tx, accountId);

  if (slugs.length > 0) {
    throw new DeidentificationError(
      "deidentify_last_owner",
      409,
      `Akun ini pemilik terakhir institusi: ${slugs.join(", ")}. Pindahkan kepemilikan terlebih dahulu.`,
      { institutionSlugs: slugs },
    );
  }
};

// Every institution the target actively owns where no one else holds an active membership of any
// role. The writes suspend and scrub these in place, and their competitions stay as rows.
const findInstitutionsOwnedSolelyByTarget = async (
  tx: OperatorActorTransaction,
  accountId: string,
): Promise<string[]> => {
  const rows = await tx.execute(sql`
    select i.id
    from institutions i
    where exists (
        select 1 from institution_memberships mine
        where mine.institution_id = i.id
          and mine.user_id = ${accountId}
          and mine.membership_role = 'institution_owner'
          and mine.status = 'active'
      )
      and not exists (
        select 1 from institution_memberships other
        where other.institution_id = i.id
          and other.status = 'active'
          and other.user_id <> ${accountId}
      )
    order by i.id
  `);

  return [...rows].map((row) => (row as { id: string }).id);
};

const readInstitutionSlugs = async (
  tx: OperatorActorTransaction,
  institutionIds: readonly string[],
): Promise<string[]> => {
  const rows = await tx
    .select({ slug: institutions.slug })
    .from(institutions)
    .where(inArray(institutions.id, [...institutionIds]))
    .orderBy(institutions.slug);

  return rows.map((row) => row.slug);
};

// The institutions among `institutionIds` that `holds` answers yes for, in the order given.
const institutionsWhere = async (
  institutionIds: readonly string[],
  holds: (institutionId: string) => Promise<boolean>,
): Promise<string[]> => {
  const matching: string[] = [];

  for (const institutionId of institutionIds) {
    if (await holds(institutionId)) {
      matching.push(institutionId);
    }
  }

  return matching;
};

const institutionHasTransferAwaitingReview = async (
  tx: OperatorActorTransaction,
  institutionId: string,
): Promise<boolean> => {
  const scoped = tx as unknown as Database;
  const competitionRows = await tx
    .select({ id: competitions.id })
    .from(competitions)
    .where(eq(competitions.institutionId, institutionId));

  for (const competition of competitionRows) {
    if (await hasCompetitionTransferAwaitingReview(competition.id, scoped)) {
      return true;
    }
  }

  return false;
};

// An open invitation could be taken while the institution's files are deleted, which happens with no
// lock held between the rehearsal and the commit, and would leave a member in an institution whose
// files are gone. A row past `expires_at` is not counted: expiry is written lazily, and the accept
// refuses it.
const assertNoOpenInvitationInSoleOwnedInstitutions = async (
  tx: OperatorActorTransaction,
  soleOwnedInstitutionIds: readonly string[],
): Promise<void> => {
  if (soleOwnedInstitutionIds.length === 0) {
    return;
  }

  const rows = await tx
    .selectDistinct({ slug: institutions.slug })
    .from(institutionInvitations)
    .innerJoin(institutions, eq(institutions.id, institutionInvitations.institutionId))
    .where(
      and(
        inArray(institutionInvitations.institutionId, [...soleOwnedInstitutionIds]),
        inArray(institutionInvitations.status, ["pending", "pending_claim"]),
        gt(institutionInvitations.expiresAt, sql`now()`),
      ),
    )
    .orderBy(institutions.slug);

  if (rows.length === 0) {
    return;
  }

  const slugs = rows.map((row) => row.slug);

  throw new DeidentificationError(
    "deidentify_sole_institution_has_open_invitation",
    409,
    `Institusi yang hanya dikelola akun ini masih punya undangan terbuka: ${slugs.join(", ")}. Batalkan undangannya dulu.`,
    { institutionSlugs: slugs },
  );
};

// A proof waiting for review needs an organizer to decide it, and the writes delete the payment
// instructions it was paid against. A verified proof is settled and does not count.
const assertNoTransferAwaitingReviewInSoleOwnedInstitutions = async (
  tx: OperatorActorTransaction,
  soleOwnedInstitutionIds: readonly string[],
): Promise<void> => {
  const blockedIds = await institutionsWhere(soleOwnedInstitutionIds, (institutionId) =>
    institutionHasTransferAwaitingReview(tx, institutionId),
  );

  if (blockedIds.length === 0) {
    return;
  }

  const slugs = await readInstitutionSlugs(tx, blockedIds);

  throw new DeidentificationError(
    "deidentify_sole_institution_has_transfer_awaiting_review",
    409,
    `Institusi yang hanya dikelola akun ini masih punya bukti transfer yang menunggu pemeriksaan: ${slugs.join(", ")}. Periksa buktinya dulu.`,
    { institutionSlugs: slugs },
  );
};

// A payer of an open priced payment may still transfer and send a proof that no organizer would be
// left to review.
const assertNoOpenPricedPaymentInSoleOwnedInstitutions = async (
  tx: OperatorActorTransaction,
  soleOwnedInstitutionIds: readonly string[],
  now: Date,
): Promise<void> => {
  const scoped = tx as unknown as Database;
  const blockedIds = await institutionsWhere(soleOwnedInstitutionIds, (institutionId) =>
    hasInstitutionOpenPricedPayment(institutionId, now, scoped),
  );

  if (blockedIds.length === 0) {
    return;
  }

  const slugs = await readInstitutionSlugs(tx, blockedIds);

  throw new DeidentificationError(
    "deidentify_sole_institution_has_open_payment",
    409,
    `Institusi yang hanya dikelola akun ini masih punya pembayaran peserta yang belum selesai: ${slugs.join(", ")}. Tunggu sampai batas waktunya lewat atau pembayarannya selesai.`,
    { institutionSlugs: slugs },
  );
};

// A workspace named or addressed after the username keeps the person findable by it after the
// deletion. The address is read on every workspace the account ever joined, whatever its role
// now, so a workspace it was moved out of still counts and one it never joined does not. The
// name is free text any owner can type, so it is read only where the account is an active
// member. A workspace the account owns alone is left out, because the deletion renames and
// readdresses it.
const assertNoInstitutionNamedAfterUsername = async (
  tx: OperatorActorTransaction,
  accountId: string,
  username: string,
  soleOwnedInstitutionIds: readonly string[],
): Promise<void> => {
  const usernameSlug = deriveInstitutionSlugBase(username);
  const usernameName = `${username}'s Institution`;
  const accountIsActiveMember = sql`exists (
    select 1 from institution_memberships mine
    where mine.institution_id = ${institutions.id}
      and mine.user_id = ${accountId}
      and mine.status = 'active'
  )`;
  const accountEverJoined = sql`exists (
    select 1 from institution_memberships joined
    where joined.institution_id = ${institutions.id}
      and joined.user_id = ${accountId}
  )`;

  const rows = await tx
    .select({ slug: institutions.slug })
    .from(institutions)
    .where(
      and(
        or(
          and(eq(institutions.slug, usernameSlug), accountEverJoined),
          and(eq(institutions.displayName, usernameName), accountIsActiveMember),
        ),
        notInArray(institutions.id, [...soleOwnedInstitutionIds]),
      ),
    )
    .orderBy(institutions.slug);

  if (rows.length === 0) {
    return;
  }

  const slugs = rows.map((row) => row.slug);

  throw new DeidentificationError(
    "deidentify_institution_named_after_username",
    409,
    `Ganti nama dan alamat institusi ${slugs.join(", ")} dulu.`,
    { institutionSlugs: slugs },
  );
};

// How many teams this account is the captain of that are still being formed.
//
// `teams.captain_id` is the column that records the captain, and `teams.status` is what says whether
// the team has been registered yet. A FORMING team is one whose captain has not taken it anywhere:
// it holds no registration, so nothing in the write set below reaches it, and the team row survives
// the account still naming a captain who can never sign in again and who can therefore never
// register it or disband it. `submitted` and `cancelled` are the two states that do not refuse — a
// submitted team's registration is in the write set, and a cancelled one is already dissolved.
const countFormingTeamsCaptainedBy = async (
  tx: OperatorActorTransaction,
  accountId: string,
): Promise<number> => {
  const [row] = await tx
    .select({ total: count() })
    .from(teams)
    .where(and(eq(teams.captainId, accountId), eq(teams.status, "forming")));

  return row?.total ?? 0;
};

/**
 * Every refusal the action makes against its target, in one sequence, ending with the facts the
 * caller needs afterwards.
 *
 * ONE FUNCTION FOR BOTH CALLERS. The pre-read and the writing transaction run the same checks in
 * the same order, rather than two copies of the sequence that would drift apart invisibly. The
 * writing transaction is the one that has to be right, and it is the only one whose answer is
 * carried out of it.
 *
 * `deactivated` MEANS DONE, in both callers and on status alone. The commit is the last of the
 * three stages, so every failure before it leaves the account not deactivated and a rerun finds it
 * eligible; there is no interrupted state this action has to resume. An account that does read
 * deactivated with objects still under its prefixes is one an upload raced — an object uploaded
 * through a presigned URL minted before this operation, which stays valid for the expiry it was
 * signed with (900 seconds on the submission surface, `SUBMISSIONS_UPLOAD_EXPIRY_SECONDS`; 300 on
 * registration documents, `PRESIGNED_UPLOAD_EXPIRY_SECONDS`; 3600 on institution verification,
 * `PRESIGNED_URL_EXPIRY_SECONDS`) — and `deleteTargetObjects` has already run by then, so the
 * object is not reachable from any prefix this action listed, and no rerun collects it: it is open
 * debt. The other survivor is a registration created between the rehearsal and the commit: the
 * commit scrubs its row and the objects under its prefixes were never listed. Neither is a reason to
 * re-open a finished account.
 */
const assertTargetIsEligible = async (
  tx: OperatorActorTransaction,
  accountId: string,
  input: DeidentifyAccountInput,
): Promise<TargetFacts> => {
  const [target] = await tx
    .select({
      email: users.email,
      username: users.username,
      role: users.role,
      status: users.status,
    })
    .from(users)
    .where(eq(users.id, accountId))
    .limit(1);

  if (target === undefined) {
    throw new DeidentificationError("deidentify_account_not_found", 404, "Akun tidak ditemukan.");
  }

  // Both internal operator roles. The same pair the moderation surface refuses to suspend, and for
  // the same reason: these are not accounts the platform's own operator tooling acts on.
  if (target.role === "platform_ops" || target.role === "finance_ops") {
    throw new DeidentificationError(
      "deidentify_target_is_operator",
      403,
      "Akun operator tidak dapat dihapus lewat tindakan ini.",
    );
  }

  if (target.status === "deactivated") {
    throw new DeidentificationError(
      "deidentify_already_done",
      409,
      "Data akun ini sudah dihapus sebelumnya.",
    );
  }

  // Exact and case-sensitive: the operator is asked to type the username they can see, and a
  // near-match is not a confirmation.
  if (input.confirmUsername !== target.username) {
    throw new DeidentificationError(
      "deidentify_confirmation_mismatch",
      400,
      "Nama pengguna konfirmasi tidak cocok.",
    );
  }

  await assertNotLastActiveOwner(tx, accountId);

  const soleOwnedInstitutionIds = await findInstitutionsOwnedSolelyByTarget(tx, accountId);

  await assertNoInstitutionNamedAfterUsername(
    tx,
    accountId,
    target.username,
    soleOwnedInstitutionIds,
  );

  await assertNoOpenInvitationInSoleOwnedInstitutions(tx, soleOwnedInstitutionIds);
  await assertNoTransferAwaitingReviewInSoleOwnedInstitutions(tx, soleOwnedInstitutionIds);
  await assertNoOpenPricedPaymentInSoleOwnedInstitutions(tx, soleOwnedInstitutionIds, new Date());

  // A team still being formed is a dependency on the target that the writes cannot resolve, so it
  // has to be registered or disbanded before the account can go.
  const formingTeams = await countFormingTeamsCaptainedBy(tx, accountId);

  if (formingTeams > 0) {
    throw new DeidentificationError(
      "deidentify_team_captain",
      409,
      `Akun ini kapten dari ${formingTeams} tim yang masih dibentuk. Tim itu harus didaftarkan atau dibubarkan dulu.`,
      { teamCount: formingTeams },
    );
  }

  const registrations = await tx
    .select({
      registrationId: competitionRegistrations.id,
      competitionId: competitionRegistrations.competitionId,
      teamId: competitionRegistrations.teamId,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.studentId, accountId));

  return {
    originalEmail: target.email,
    registrations,
    soleOwnedInstitutionIds,
  };
};

// ---------------------------------------------------------------------------------------------
// The storage stage.

const fillUserPrefix = (template: string, userId: string): string =>
  template.replace("{userId}", userId);

const fillInstitutionPrefix = (template: string, institutionId: string): string =>
  template.replace("{institutionId}", institutionId);

const fillRegistrationPrefix = (template: string, registration: TargetRegistration): string =>
  template
    .replace("{competitionId}", registration.competitionId)
    .replace("{registrationId}", registration.registrationId);

// The template up to and including `placeholder`, so a caller that knows only the outer scope lists
// a superset rather than guessing at the inner ids. The superset direction is the safe one: an
// over-listed prefix finds nothing, an under-listed one leaves the file behind.
//
// It runs on the RAW template, before any substitution: `{userId}` names a placeholder only while
// the braces are still in it.
const prefixUpTo = (template: string, placeholder: string): string => {
  const end = template.indexOf(placeholder);

  if (end === -1) {
    throw new Error(`${placeholder} is not a placeholder of ${template}`);
  }

  return template.slice(0, end + placeholder.length);
};

/**
 * Every R2 prefix the action deletes under, for one target.
 *
 * `submissions/` IS ABSENT ON PURPOSE AND MUST STAY ABSENT. A competition entry file is one the
 * person uploaded, but the prefix is scoped by REGISTRATION, and a registration with a team is
 * shared — listing it deletes a teammate's entry along with the target's. Those objects are deleted
 * by key instead, from the `submission_keys` the writing transaction reads (`deleteObjectsByKey`),
 * which reaches exactly the rows the target's own uploader id is on, under a team registration
 * included.
 *
 * `registration-documents/` under a TEAM registration is absent for the reason the submission prefix
 * is: a teammate may have uploaded to it, so its objects are named by key from the rows the writing
 * transaction removes, not listed here. The rows removed are the target's own uploads and the files
 * under the target's key prefixes that record no uploader, for team and solo registrations alike.
 *
 * `payment-proofs/` is absent for a different reason and must also stay absent. Those objects sit
 * behind rows DEC-0133 forbids deleting — the ledger is append-only and a payment proof is evidence
 * — so removing the image would leave an immutable row pointing at nothing.
 */
export const deidentificationObjectPrefixes = (target: {
  userId: string;
  registrations: readonly TargetRegistration[];
  soleOwnedInstitutionIds: readonly string[];
}): string[] => {
  const prefixes = [
    fillUserPrefix(R2_PREFIX_AVATARS, target.userId),
    fillUserPrefix(R2_PREFIX_BANNERS, target.userId),
    fillUserPrefix(R2_PREFIX_RESUMES, target.userId),
    fillUserPrefix(R2_PREFIX_PROFILE_CERTIFICATIONS, target.userId),
    fillUserPrefix(prefixUpTo(R2_PREFIX_RECRUITER_VERIFICATION, "{userId}/"), target.userId),
    fillUserPrefix(prefixUpTo(R2_PREFIX_REPOST_CLAIMS, "{userId}/"), target.userId),
  ];

  for (const registration of target.registrations) {
    // Only a registration the target holds alone, because a team registration's document-request
    // objects are deleted by KEY instead — the transaction reads the keys of the files it removes,
    // and naming the same objects here as well would delete and count them twice.
    if (registration.teamId !== null) {
      continue;
    }

    prefixes.push(
      fillRegistrationPrefix(
        prefixUpTo(R2_PREFIX_REGISTRATION_DOCUMENTS, "{registrationId}/"),
        registration,
      ),
    );
  }

  for (const institutionId of target.soleOwnedInstitutionIds) {
    prefixes.push(
      fillInstitutionPrefix(R2_PREFIX_INSTITUTION_LOGOS, institutionId),
      fillInstitutionPrefix(R2_PREFIX_INSTITUTION_BANNERS, institutionId),
      fillInstitutionPrefix(R2_PREFIX_PAYMENT_INSTRUCTIONS, institutionId),
      fillInstitutionPrefix(prefixUpTo(R2_PREFIX_VERIFICATION, "{institutionId}/"), institutionId),
    );
  }

  return prefixes;
};

// Thrown the moment a storage call fails, carrying how many objects were already removed. The
// count is the difference between an operator who knows a rerun will finish the job and one who
// does not know what state they are in.
class StorageDeletionFailure extends Error {
  constructor(readonly objectsDeleted: number) {
    super("storage deletion failed");
  }
}

/**
 * Delete the objects this action owns, counting as it goes.
 *
 * TWO REACHES, ONE STAGE. `prefixes` is every scope the target holds alone; `keys` are the objects
 * the writing transaction named outright. A submission is reached the second way because its prefix
 * is scoped by registration and a team's entry files all sit under the same one; a team
 * registration's document-request files are reached the second way because the transaction already
 * holds the rows that name them. `retainedKeys` is subtracted from the prefixes because a surviving
 * ledger row names each of those objects and holds no complete bank account beside it.
 *
 * One function rather than two so that there is ONE count. `StorageDeletionFailure` carries how many
 * objects are already gone, and two call sites would report only the failing half: an operator told
 * "5 deleted" when 12 are would not know what state they are in, which is the whole point of the
 * count.
 *
 * The underlying error is deliberately not carried. An S3 failure quotes the key it failed on, and
 * a key contains the account or registration id it was built from — so propagating it would put a
 * value from the deleted person's record into a log, an error detail and an HTTP response. The
 * count is what the caller can act on and is all that is kept.
 */
const deleteTargetObjects = async (
  prefixes: readonly string[],
  keys: readonly string[],
  retainedKeys: ReadonlySet<string>,
): Promise<number> => {
  let objectsDeleted = 0;

  const deleteOne = async (key: string): Promise<void> => {
    await deleteObject(key);
    objectsDeleted += 1;
  };

  try {
    for (const prefix of prefixes) {
      const objects = await listObjects(prefix);

      for (const object of objects) {
        // A retained image can be the only record of where a payer was told to pay. The ledger row
        // that names it is append-only (DEC-0133), so it outlives the account.
        if (retainedKeys.has(object.key)) {
          continue;
        }

        await deleteOne(object.key);
      }
    }

    for (const key of keys) {
      await deleteOne(key);
    }
  } catch {
    throw new StorageDeletionFailure(objectsDeleted);
  }

  return objectsDeleted;
};

// Runs after the commit, when a rerun is refused. So every file is tried, and a failure is reported
// and never thrown. Returns how many were deleted.
const deleteFilesRecordedDuringDeletion = async (keys: readonly string[]): Promise<number> => {
  const deletions = await Promise.allSettled(keys.map((key) => deleteObject(key)));
  const failures = deletions.filter((deletion) => deletion.status === "rejected");
  const [firstFailure] = failures;

  if (firstFailure) {
    logger.error("deidentify_late_file_delete_failed", { fileCount: failures.length });
    // A storage error quotes the key, and a key holds ids of the deleted person.
    reportUnexpectedErrorWithoutText(
      ACCOUNT_DEIDENTIFICATION_REPORT_WHERE,
      firstFailure.reason,
      "storage deletion failed",
    );
  }

  return keys.length - failures.length;
};

/**
 * The QRIS object keys named by a finance snapshot that has no complete bank account.
 *
 * `finance_payment_instruction_snapshots` records the payment instructions a payer was given, and it
 * outlives the account. Where a snapshot lacks the bank name, the account number or the account
 * holder name, the QRIS image can be the only record of where the money was to go, so it has to
 * outlive the account too. One such snapshot is enough to keep a key. An account number without a
 * digit counts as lacking, because an organizer can type a dash or a hint such as "lihat QRIS" into
 * that field.
 *
 * Read from the writing transaction's handle, like every other fact the storage stage runs on. The
 * one residue is a snapshot written between this read and the delete, whose key can then be removed
 * from under it, the same class of gap as the other two, and recorded with them.
 */
const findQrisKeysOfSnapshotsWithoutCompleteBankAccount = async (
  tx: OperatorActorTransaction,
): Promise<string[]> => {
  const rows = await tx
    .select({ qrisR2Key: financePaymentInstructionSnapshots.qrisR2Key })
    .from(financePaymentInstructionSnapshots)
    .where(
      and(
        isNotNull(financePaymentInstructionSnapshots.qrisR2Key),
        or(
          isNull(financePaymentInstructionSnapshots.bankName),
          isNull(financePaymentInstructionSnapshots.accountNumber),
          sql`${financePaymentInstructionSnapshots.accountNumber} !~ '[0-9]'`,
          isNull(financePaymentInstructionSnapshots.accountHolderName),
        ),
      ),
    );

  return rows.map((row) => row.qrisR2Key as string);
};

/**
 * The dial digits of the host sign-up numbers whose contacts the deletion clears.
 *
 * DEC-0274: an elevated account counts every one of its sign-ups, whatever the status, because the
 * wider reach is deliberate. Any other account counts only its approved ones, a backstop that an
 * unapproved number never clears another host's contact. The tier is an argument so that the caller
 * has to read it first, from the row it locks.
 *
 * Read BEFORE the sign-up rows are deleted, since afterwards nothing names the numbers.
 */
const readSignupContactDigits = async (
  tx: OperatorActorTransaction,
  accountId: string,
  tier: RecruiterVerificationTier,
): Promise<string[]> => {
  const ownSignups = eq(recruiterVerificationSubmissions.userId, accountId);
  const countedSignups =
    tier === "elevated"
      ? ownSignups
      : and(ownSignups, eq(recruiterVerificationSubmissions.status, "approved"));
  const rows = await tx
    .select({ mobileNumber: recruiterVerificationSubmissions.mobileNumber })
    .from(recruiterVerificationSubmissions)
    .where(countedSignups);

  return rows.flatMap((row) => {
    const digits = toDialDigits(row.mobileNumber);
    return digits === null ? [] : [digits];
  });
};

// ---------------------------------------------------------------------------------------------
// The writes.

// The storage stage deleted the files of the institutions the rehearsal found owned alone, so the
// commit may anonymise only those. Both lists come from findInstitutionsOwnedSolelyByTarget, ordered
// by id, so the same set is the same list. A set that changed between the two stages is refused
// before anything is written, and a rerun lists the files of the new set.
const assertSoleOwnedSetUnchangedSinceRehearsal = (
  rehearsedIds: readonly string[],
  committingIds: readonly string[],
): void => {
  if (committingIds.join(",") === rehearsedIds.join(",")) {
    return;
  }

  throw retryAfterFilesWereDeleted();
};

// The objects under the account's claim prefix are deleted by the storage stage, so the keys that
// named them go too.
const clearClaimDocumentKeysOf = (tx: OperatorActorTransaction, accountId: string) =>
  tx
    .update(repostClaims)
    .set({ documentR2Keys: [] })
    .where(eq(repostClaims.claimantUserId, accountId))
    .returning({ id: repostClaims.id });

// A claim of a deleted account can never be decided by its claimant, so staff are not asked to.
const refuseOpenClaimsOf = (
  tx: OperatorActorTransaction,
  accountId: string,
  operatorUserId: string,
) =>
  tx
    .update(repostClaims)
    .set({ status: "refused", decidedAt: sql`now()`, decidedByUserId: operatorUserId })
    .where(
      and(
        eq(repostClaims.claimantUserId, accountId),
        inArray(repostClaims.status, ["pending", "disputed"]),
      ),
    )
    .returning({ id: repostClaims.id });

// Read before the rename, because the rename is what changes the slug these rows name.
const deleteRedirectsFromWorkspacesBeingRenamed = async (
  tx: OperatorActorTransaction,
  institutionIds: readonly string[],
): Promise<{ competitionId: string }[]> => {
  const workspaces = await tx
    .select({ slug: institutions.slug })
    .from(institutions)
    .where(inArray(institutions.id, [...institutionIds]));
  const oldSlugs = workspaces.map((workspace) => workspace.slug);
  if (oldSlugs.length === 0) return [];

  return tx
    .delete(competitionAddressRedirects)
    .where(inArray(competitionAddressRedirects.oldInstitutionSlug, oldSlugs))
    .returning({ competitionId: competitionAddressRedirects.competitionId });
};

// Staff-kind with the links freed in the same write, so an organiser can post the competition again.
const takeDownRepostsOfSuspendedWorkspaces = (
  tx: OperatorActorTransaction,
  institutionIds: readonly string[],
  operatorUserId: string,
) =>
  tx
    .update(competitions)
    .set({
      takenDownAt: sql`now()`,
      takenDownKind: "staff",
      takenDownReason: DEIDENTIFIED_REPOST_TAKEDOWN_REASON,
      takenDownByUserId: operatorUserId,
      linksReleasedAt: sql`now()`,
      linksReleasedByUserId: operatorUserId,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        inArray(competitions.institutionId, [...institutionIds]),
        ne(competitions.channel, "hosted"),
        isNull(competitions.deletedAt),
        isNull(competitions.takenDownAt),
      ),
    )
    .returning({ id: competitions.id });

// A request on a repost the deletion took down is answered by that takedown, so staff are not asked.
const closeOpenTakedownRequestsOfReposts = async (
  tx: OperatorActorTransaction,
  competitionIds: readonly string[],
  operatorUserId: string,
): Promise<{ id: string }[]> => {
  if (competitionIds.length === 0) return [];

  return tx
    .update(repostTakedownRequests)
    .set({ status: "done", decidedByUserId: operatorUserId, decidedAt: sql`now()` })
    .where(
      and(
        inArray(repostTakedownRequests.competitionId, [...competitionIds]),
        eq(repostTakedownRequests.status, "open"),
      ),
    )
    .returning({ id: repostTakedownRequests.id });
};

// A claim of another account on a repost the deletion took down waits on a workspace that is gone.
// The status condition makes a claim an approval decided meanwhile stay as that decision left it.
const refuseOpenClaimsOnReposts = async (
  tx: OperatorActorTransaction,
  competitionIds: readonly string[],
  operatorUserId: string,
): Promise<{ id: string }[]> => {
  if (competitionIds.length === 0) return [];

  return tx
    .update(repostClaims)
    .set({ status: "refused", decidedAt: sql`now()`, decidedByUserId: operatorUserId })
    .where(
      and(
        inArray(repostClaims.competitionId, [...competitionIds]),
        inArray(repostClaims.status, ["pending", "disputed"]),
      ),
    )
    .returning({ id: repostClaims.id });
};

const deleteHostedContactsWithNumbers = async (
  tx: OperatorActorTransaction,
  dialDigits: readonly string[],
): Promise<{
  contactIds: { id: string }[];
  clearedCompetitions: { competitionId: string; institutionId: string }[];
}> => {
  if (dialDigits.length === 0) return { contactIds: [], clearedCompetitions: [] };

  const matching = await tx
    .select({
      id: competitionContacts.id,
      competitionId: competitions.id,
      institutionId: competitions.institutionId,
    })
    .from(competitionContacts)
    .innerJoin(competitions, eq(competitions.id, competitionContacts.competitionId))
    .where(
      and(eq(competitions.channel, "hosted"), inArray(competitionContacts.phone, [...dialDigits])),
    );
  if (matching.length === 0) return { contactIds: [], clearedCompetitions: [] };

  const contactIds = await tx
    .delete(competitionContacts)
    .where(
      inArray(
        competitionContacts.id,
        matching.map((row) => row.id),
      ),
    )
    .returning({ id: competitionContacts.id });
  const clearedByCompetition = new Map(
    matching.map((row) => [
      row.competitionId,
      { competitionId: row.competitionId, institutionId: row.institutionId },
    ]),
  );
  return { contactIds, clearedCompetitions: [...clearedByCompetition.values()] };
};

const deleteContactsOfHostedCompetitions = async (
  tx: OperatorActorTransaction,
  institutionIds: readonly string[],
): Promise<{ id: string }[]> => {
  if (institutionIds.length === 0) return [];

  return tx
    .delete(competitionContacts)
    .where(
      inArray(
        competitionContacts.competitionId,
        tx
          .select({ id: competitions.id })
          .from(competitions)
          .where(
            and(
              eq(competitions.channel, "hosted"),
              inArray(competitions.institutionId, [...institutionIds]),
            ),
          ),
      ),
    )
    .returning({ id: competitionContacts.id });
};

const deleteContactsOfReposts = async (
  tx: OperatorActorTransaction,
  competitionIds: readonly string[],
): Promise<{ id: string }[]> => {
  if (competitionIds.length === 0) return [];

  return tx
    .delete(competitionContacts)
    .where(inArray(competitionContacts.competitionId, [...competitionIds]))
    .returning({ id: competitionContacts.id });
};

/**
 * Every write the action performs, against a transaction handle the caller owns.
 *
 * Called twice: once inside a transaction that rolls back, once inside the one that commits. Every
 * write runs the same way in both. The commit alone is handed the institutions the rehearsal found
 * owned alone, because the storage stage deleted the files of exactly those, and the rehearsal
 * passes null, because no stage before it listed any file.
 */
const runDeidentificationWrites = async (
  tx: OperatorActorTransaction,
  actorUserId: string,
  accountId: string,
  input: DeidentifyAccountInput,
  rehearsedSoleOwnedInstitutionIds: readonly string[] | null,
): Promise<WriteOutcome> => {
  // Resolved from THIS handle, never passed in (LAUNCH-D141). An actor resolved in the pre-read is
  // one a suspension can overtake before this row is written.
  const actor = await resolvePlatformOpsActor(tx, actorUserId);

  if (actor.userId === accountId) {
    throw new OperatorActorError(
      "operator_actor_is_target",
      403,
      "Anda tidak dapat menghapus akun Anda sendiri.",
    );
  }

  // INSTITUTIONS FIRST, THEN THE ROW. The order is fixed for every writer, and both halves of it are
  // load-bearing.
  //
  // The institution locks come first because they are what the operations this can collide with take
  // first too, so two of them overlapping on institution sets queue in one order instead of each
  // holding half of what the other wants.
  //
  // The set is read, locked, and then re-read under the row lock, because it is a predicate over
  // other rows: an institution the target joins while this transaction waits on the row lock would
  // otherwise be counted below while locked by nobody. A set that grew is refused rather than
  // re-locked — taking the new locks here would be taking them out of order, which is the deadlock
  // the ordering exists to prevent — and the refusal is safe because nothing has been written yet.
  const lockedInstitutionIds = await findInstitutionsWhereTargetIsActiveMember(tx, accountId);

  await lockInstitutionOwnership(tx, lockedInstitutionIds);

  // Held for the rest of the transaction: a concurrent run on the same account blocks here, and
  // when the lock releases it is refused by the eligibility re-check below, which reads the row this
  // transaction has by then deactivated. The conditional UPDATE on the flip is the backstop for a
  // run that arrives without this lock held — it flips at most one row, so the loser of that race is
  // refused there instead.
  const [lockedAccount] = await tx
    .select({ recruiterVerificationTier: users.recruiterVerificationTier })
    .from(users)
    .where(eq(users.id, accountId))
    .for("update");

  if (lockedAccount === undefined) {
    throw new DeidentificationError("deidentify_account_not_found", 404, "Akun tidak ditemukan.");
  }

  const currentInstitutionIds = await findInstitutionsWhereTargetIsActiveMember(tx, accountId);
  const appearedWhileWaiting = currentInstitutionIds.some(
    (institutionId) => !lockedInstitutionIds.includes(institutionId),
  );

  if (appearedWhileWaiting) {
    const isRehearsal = rehearsedSoleOwnedInstitutionIds === null;
    if (isRehearsal) {
      throw new DeidentificationError("deidentify_retry", 503, DEIDENTIFY_RETRY_MESSAGE);
    }
    throw retryAfterFilesWereDeleted();
  }

  // The pre-read's values are not reused: this transaction answers every question itself, from its
  // own handle and under its own lock, the institutions the target owns alone included. The set
  // the rehearsal found is handed in only to be compared with this one, below.
  const facts = await assertTargetIsEligible(tx, accountId, input);
  const soleOwnedInstitutionIds = facts.soleOwnedInstitutionIds;

  if (rehearsedSoleOwnedInstitutionIds !== null) {
    assertSoleOwnedSetUnchangedSinceRehearsal(
      rehearsedSoleOwnedInstitutionIds,
      soleOwnedInstitutionIds,
    );
  }

  const rowsDeleted: Record<string, number> = {};
  const rowsScrubbed: Record<string, number> = {};

  const deleteFrom = async (table: string, remove: () => Promise<unknown[]>): Promise<void> => {
    rowsDeleted[table] = (rowsDeleted[table] ?? 0) + (await remove()).length;
  };

  const scrubIn = async (table: string, update: () => Promise<unknown[]>): Promise<void> => {
    rowsScrubbed[table] = (await update()).length;
  };

  const registrationIds = facts.registrations.map((registration) => registration.registrationId);

  // The registrations the target holds ALONE. A registration with a team is shared, so the notes on
  // it and the documents filed against it are not all the target's to erase — only the rows that
  // record the target as the author or the uploader are, and those are scoped by user id below.
  const soloRegistrationIds = facts.registrations
    .filter((registration) => registration.teamId === null)
    .map((registration) => registration.registrationId);

  // Read BEFORE the scrub that empties these keys, because after it the rows no longer name them and
  // the storage stage has nothing to delete. Scoped by uploader and not by registration, so an entry
  // the target filed under a TEAMMATE's registration is reached while the teammate's own entries —
  // under that same registration — are not.
  const storedSubmissionKeys = (
    await tx
      .select({ fileKey: competitionSubmissions.fileKey })
      .from(competitionSubmissions)
      .where(eq(competitionSubmissions.submittedById, accountId))
  ).map((row) => row.fileKey);
  // The value of an emptied key names no object.
  const submissionKeys = storedSubmissionKeys.filter((key) => key !== DEIDENTIFIED_TEXT);

  // Every request this transaction writes, locked once and in id order before any of them is
  // written. The set is read here and the lock taken here, so the file delete, the reset of a
  // request that lost its last file and the review-note scrub below all stay inside it.
  const documentRequestIdsWritten = await selectDocumentRequestIdsDeidentificationWrites(
    tx,
    accountId,
    facts.registrations,
  );
  await lockDocumentRequestsInIdOrder(tx, documentRequestIdsWritten);
  const documentRequestsWritten = await readDocumentRequestKeyPrefixParts(
    tx,
    documentRequestIdsWritten,
  );

  // The document-request objects this run deletes by key, read before the rows that name them are
  // deleted and carried out for the same reason as the submission keys: the files on a team
  // registration the target holds, and the files the target uploaded to a team request that sits on
  // another member's registration. A registration the target holds alone is left out: its prefix is
  // listed by the storage stage, and naming its objects here as well would delete and count the same
  // object twice.
  //
  // The reach is `documentFilesTheTargetReaches`: the files the target uploaded, and the files
  // that record no uploader under the key prefix of a registration the target holds. A file a
  // teammate uploaded to a request on the target's registration is not reached.
  const documentKeys = (
    await tx
      .select({ r2Key: competitionDocumentRequestFiles.r2Key })
      .from(competitionDocumentRequestFiles)
      .where(documentFilesDeletedByKey(tx, accountId, facts.registrations, soloRegistrationIds))
  ).map((row) => row.r2Key);

  // QRIS images this action must leave where they are, because a ledger row that outlives the
  // account names them and holds no complete bank account.
  const retainedKeys = await findQrisKeysOfSnapshotsWithoutCompleteBankAccount(tx);

  // Read BEFORE the host sign-up rows are deleted below. A sign-up number is never checked, so an
  // elevated account clears the numbers of every sign-up it made, and any other account only those
  // of approved ones. The elevated reach is wider on purpose (DEC-0274).
  const ownContactDigits = await readSignupContactDigits(
    tx,
    accountId,
    lockedAccount.recruiterVerificationTier,
  );

  // Recorded before the email flip and the deletes below, so the record of a staff trust removal
  // gains every proven email the account holds now. Its phones stay as the removal recorded them.
  // It writes nothing for an account with no removal in the last 2 years.
  await recordRemovedHostIdentity(tx, accountId, "proven_emails_only");

  const flipped = await tx
    .update(users)
    .set({
      name: DEIDENTIFIED_DISPLAY_NAME,
      email: deidentifiedEmail(accountId),
      username: deidentifiedUsername(accountId),
      image: null,
      status: "deactivated",
      suspendedAt: sql`now()`,
      suspensionReason: DEIDENTIFIED_SUSPENSION_REASON,
      updatedAt: sql`now()`,
    })
    .where(and(eq(users.id, accountId), ne(users.status, "deactivated")))
    .returning({ id: users.id });

  if (flipped.length === 0) {
    throw new DeidentificationError(
      "deidentify_already_done",
      409,
      "Data akun ini sudah dihapus sebelumnya.",
    );
  }

  await deleteFrom("accounts", () =>
    tx.delete(accounts).where(eq(accounts.userId, accountId)).returning({ id: accounts.userId }),
  );

  await deleteFrom("sessions", () =>
    tx.delete(sessions).where(eq(sessions.userId, accountId)).returning({ id: sessions.userId }),
  );

  await deleteFrom("user_password_credentials", () =>
    tx
      .delete(userPasswordCredentials)
      .where(eq(userPasswordCredentials.userId, accountId))
      .returning({ id: userPasswordCredentials.userId }),
  );

  await deleteFrom("user_email_verification_tokens", () =>
    tx
      .delete(userEmailVerificationTokens)
      .where(eq(userEmailVerificationTokens.userId, accountId))
      .returning({ id: userEmailVerificationTokens.id }),
  );

  await deleteFrom("user_password_reset_tokens", () =>
    tx
      .delete(userPasswordResetTokens)
      .where(eq(userPasswordResetTokens.userId, accountId))
      .returning({ id: userPasswordResetTokens.id }),
  );

  await deleteFrom("mfa_factors", () =>
    tx.delete(mfaFactors).where(eq(mfaFactors.userId, accountId)).returning({ id: mfaFactors.id }),
  );

  await deleteFrom("mfa_recovery_codes", () =>
    tx
      .delete(mfaRecoveryCodes)
      .where(eq(mfaRecoveryCodes.userId, accountId))
      .returning({ id: mfaRecoveryCodes.id }),
  );

  await deleteFrom("connected_app_grants", () =>
    tx
      .delete(connectedAppGrants)
      .where(eq(connectedAppGrants.userId, accountId))
      .returning({ id: connectedAppGrants.id }),
  );

  await deleteFrom("user_platform_roles", () =>
    tx
      .delete(userPlatformRoles)
      .where(eq(userPlatformRoles.userId, accountId))
      .returning({ id: userPlatformRoles.userId }),
  );

  await deleteFrom("profile_certifications", () =>
    tx
      .delete(profileCertifications)
      .where(eq(profileCertifications.userId, accountId))
      .returning({ id: profileCertifications.id }),
  );

  await deleteFrom("profile_educations", () =>
    tx
      .delete(profileEducations)
      .where(eq(profileEducations.userId, accountId))
      .returning({ id: profileEducations.id }),
  );

  await deleteFrom("profile_experiences", () =>
    tx
      .delete(profileExperiences)
      .where(eq(profileExperiences.userId, accountId))
      .returning({ id: profileExperiences.id }),
  );

  await deleteFrom("profile_skills", () =>
    tx
      .delete(profileSkills)
      .where(eq(profileSkills.userId, accountId))
      .returning({ id: profileSkills.id }),
  );

  await deleteFrom("profile_social_links", () =>
    tx
      .delete(profileSocialLinks)
      .where(eq(profileSocialLinks.userId, accountId))
      .returning({ id: profileSocialLinks.id }),
  );

  await deleteFrom("notifications", () =>
    tx
      .delete(notifications)
      .where(eq(notifications.userId, accountId))
      .returning({ id: notifications.id }),
  );

  await deleteFrom("competition_saves", () =>
    tx
      .delete(competitionSaves)
      .where(eq(competitionSaves.userId, accountId))
      .returning({ id: competitionSaves.competitionId }),
  );

  await deleteFrom("competition_review_upvotes", () =>
    tx
      .delete(competitionReviewUpvotes)
      .where(eq(competitionReviewUpvotes.userId, accountId))
      .returning({ id: competitionReviewUpvotes.reviewId }),
  );

  await deleteFrom("registration_seen_marks", () =>
    tx
      .delete(registrationSeenMarks)
      .where(eq(registrationSeenMarks.userId, accountId))
      .returning({ id: registrationSeenMarks.registrationId }),
  );

  // The candidate onboarding profile carries a NOT NULL occupation enum and date of birth, so it
  // cannot be scrubbed into a row that still satisfies its own columns; it exists only for the
  // person, so it goes.
  await deleteFrom("candidate_profiles", () =>
    tx
      .delete(candidateProfiles)
      .where(eq(candidateProfiles.userId, accountId))
      .returning({ id: candidateProfiles.userId }),
  );

  // Auth.js address-keyed token. Read from the pre-update email, because the row's key is the
  // address the account signed up with and the update above has already replaced it.
  await deleteFrom("verification_tokens", () =>
    tx
      .delete(verificationTokens)
      .where(eq(verificationTokens.identifier, facts.originalEmail))
      .returning({ id: verificationTokens.token }),
  );

  await deleteFrom("recruiter_verification_documents", () =>
    tx
      .delete(recruiterVerificationDocuments)
      .where(
        inArray(
          recruiterVerificationDocuments.submissionId,
          tx
            .select({ id: recruiterVerificationSubmissions.id })
            .from(recruiterVerificationSubmissions)
            .where(eq(recruiterVerificationSubmissions.userId, accountId)),
        ),
      )
      .returning({ id: recruiterVerificationDocuments.id }),
  );

  await deleteFrom("recruiter_verification_submissions", () =>
    tx
      .delete(recruiterVerificationSubmissions)
      .where(eq(recruiterVerificationSubmissions.userId, accountId))
      .returning({ id: recruiterVerificationSubmissions.id }),
  );

  await deleteFrom("host_organization_emails", () =>
    tx
      .delete(hostOrganizationEmails)
      .where(eq(hostOrganizationEmails.userId, accountId))
      .returning({ id: hostOrganizationEmails.userId }),
  );

  await deleteFrom("organization_email_challenges", () =>
    tx
      .delete(organizationEmailChallenges)
      .where(eq(organizationEmailChallenges.userId, accountId))
      .returning({ id: organizationEmailChallenges.id }),
  );

  // Invitations addressed to the person, by id or by an address that resolves to them. `lower()`
  // on both sides because an address is matched the way a mail system would match it.
  await deleteFrom("institution_invitations", () =>
    tx
      .delete(institutionInvitations)
      .where(
        or(
          eq(institutionInvitations.targetUserId, accountId),
          sql`lower(${institutionInvitations.invitedEmail}) = lower(${facts.originalEmail})`,
        ),
      )
      .returning({ id: institutionInvitations.id }),
  );

  // The offer rows survive with their keys set null, so an open one is closed here: the team could
  // not make a new offer while a dead one held the single open slot.
  await tx
    .update(teamCaptainOffers)
    .set({ status: "lapsed", decidedAt: sql`now()` })
    .where(
      and(
        eq(teamCaptainOffers.status, "open"),
        or(eq(teamCaptainOffers.fromUserId, accountId), eq(teamCaptainOffers.toUserId, accountId)),
      ),
    );

  await deleteFrom("team_invitations", () =>
    tx
      .delete(teamInvitations)
      .where(
        or(
          eq(teamInvitations.targetUserId, accountId),
          sql`lower(${teamInvitations.invitedEmail}) = lower(${facts.originalEmail})`,
        ),
      )
      .returning({ id: teamInvitations.id }),
  );

  // A note names exactly one target, so the two clauses are disjoint. An institution the target
  // owned alone held nobody else, so a note filed against it is a note about the person and goes
  // with the ones that name them outright.
  await deleteFrom("platform_ops_notes", () =>
    tx
      .delete(platformOpsNotes)
      .where(
        soleOwnedInstitutionIds.length === 0
          ? eq(platformOpsNotes.targetUserId, accountId)
          : or(
              eq(platformOpsNotes.targetUserId, accountId),
              inArray(platformOpsNotes.targetInstitutionId, soleOwnedInstitutionIds),
            ),
      )
      .returning({ id: platformOpsNotes.id }),
  );

  // The rows go for every registration the target holds, team or solo alike, by the same reach as
  // the key read above; the objects are reached two different ways and the split is between those
  // ways rather than between the rows.
  const deletedDocumentFiles = await tx
    .delete(competitionDocumentRequestFiles)
    .where(documentFilesTheTargetReaches(accountId, facts.registrations))
    .returning({
      id: competitionDocumentRequestFiles.id,
      requestId: competitionDocumentRequestFiles.requestId,
    });
  rowsDeleted["competition_document_request_files"] = deletedDocumentFiles.length;

  // A locked request that was awaiting a verdict and lost its last file waits for an upload again,
  // as when a member removes the last file.
  const requestIdsThatLostAFile = deletedDocumentFiles.map((file) => file.requestId);
  const documentRequestsReopened = await resetSubmittedRequestsWithoutFiles(
    tx,
    documentRequestIdsWritten,
    requestIdsThatLostAFile,
  );

  // The profile shell survives: it hangs off the account row other people's records do not point
  // at, but deleting it is not what the enumeration asks for and a missing row is indistinguishable
  // from a never-filled one on the read paths that use it.
  await scrubIn("user_profiles", () =>
    tx
      .update(userProfiles)
      .set({
        displayName: DEIDENTIFIED_DISPLAY_NAME,
        phoneNumber: null,
        avatarUrl: null,
        avatarR2Key: null,
        bannerR2Key: null,
        summary: null,
        location: null,
        resumeR2Key: null,
        resumeFileName: null,
        resumeSizeBytes: null,
        resumeMimeType: null,
        resumeUploadedAt: null,
        resumePublic: false,
        updatedAt: sql`now()`,
      })
      .where(eq(userProfiles.userId, accountId))
      .returning({ id: userProfiles.userId }),
  );

  // Only the registrations held alone: an internal note on a shared registration belongs to the
  // entry, and the teammates still hold that entry.
  await scrubIn("competition_registrations", () =>
    soloRegistrationIds.length === 0
      ? Promise.resolve([])
      : tx
          .update(competitionRegistrations)
          .set({ internalNotes: null, updatedAt: sql`now()` })
          .where(inArray(competitionRegistrations.id, soloRegistrationIds))
          .returning({ id: competitionRegistrations.id }),
  );

  // `result_label` is kept: it is the placement other people's records report, and the row exists
  // because the entry counted, not because the person wrote anything on it.
  // The same scope as the note above, and for the same reason: a shared registration's result note
  // is about the entry, which survives the target.
  await scrubIn("competition_results", () =>
    soloRegistrationIds.length === 0
      ? Promise.resolve([])
      : tx
          .update(competitionResults)
          .set({ resultNotes: null, updatedAt: sql`now()` })
          .where(inArray(competitionResults.registrationId, soloRegistrationIds))
          .returning({ id: competitionResults.id }),
  );

  // By uploader, not by registration. Every row the target uploaded goes, wherever it was filed;
  // every row a teammate uploaded stays, including one under the target's own registration.
  await scrubIn("competition_submissions", () =>
    tx
      .update(competitionSubmissions)
      .set({
        fileKey: DEIDENTIFIED_TEXT,
        fileName: DEIDENTIFIED_TEXT,
        updatedAt: sql`now()`,
      })
      .where(eq(competitionSubmissions.submittedById, accountId))
      .returning({ id: competitionSubmissions.id }),
  );

  // By writer, not by uploader: the description the target wrote goes, on any member's upload, and
  // a teammate's description on the target's own upload stays. A description with no recorded
  // writer is taken as its uploader's, so it goes from the target's own uploads and stays on a
  // teammate's.
  await scrubIn("competition_submission_descriptions", () =>
    tx
      .update(competitionSubmissions)
      .set({ description: null, descriptionById: null, updatedAt: sql`now()` })
      .where(
        or(
          eq(competitionSubmissions.descriptionById, accountId),
          and(
            eq(competitionSubmissions.submittedById, accountId),
            isNull(competitionSubmissions.descriptionById),
          ),
        ),
      )
      .returning({ id: competitionSubmissions.id }),
  );

  // `title` and `instructions` are the organiser's words to whoever holds the registration, so
  // they stay; only the reviewer's note about this person is theirs. A note on a team request is
  // about the team's document and the teammates still hold it, so only each-member requests are
  // scrubbed, and only the ones locked above.
  await scrubIn("competition_document_requests", () =>
    registrationIds.length === 0 || documentRequestIdsWritten.length === 0
      ? Promise.resolve([])
      : tx
          .update(competitionDocumentRequests)
          .set({ reviewNote: null, updatedAt: sql`now()` })
          .where(
            and(
              inArray(competitionDocumentRequests.registrationId, registrationIds),
              eq(competitionDocumentRequests.scope, "each_member"),
              inArray(competitionDocumentRequests.id, documentRequestIdsWritten),
            ),
          )
          .returning({ id: competitionDocumentRequests.id }),
  );

  await scrubIn("competition_reviews", () =>
    tx
      .update(competitionReviews)
      .set({ body: null, updatedAt: sql`now()` })
      .where(eq(competitionReviews.authorUserId, accountId))
      .returning({ id: competitionReviews.id }),
  );

  // Only the reporter's own words. `handling_note` and `guideline_item` are staff's, and the reason
  // and the status stay so the report still reads for staff.
  await scrubIn("competition_reports", () =>
    tx
      .update(competitionReports)
      .set({ note: DEIDENTIFIED_TEXT })
      .where(
        and(eq(competitionReports.reporterUserId, accountId), isNotNull(competitionReports.note)),
      )
      .returning({ id: competitionReports.id }),
  );

  // The log of a host's removal outlives the account (B36). Only the name copied from the account is
  // the person's own; the host, the reason and the times stay.
  await scrubIn("competition_participant_removals", () =>
    tx
      .update(competitionParticipantRemovals)
      .set({ removedUserName: DEIDENTIFIED_DISPLAY_NAME })
      .where(eq(competitionParticipantRemovals.removedUserId, accountId))
      .returning({ id: competitionParticipantRemovals.id }),
  );

  await scrubIn("repost_claims", () => clearClaimDocumentKeysOf(tx, accountId));

  await scrubIn("repost_claims_refused", () => refuseOpenClaimsOf(tx, accountId, actor.userId));

  // The contact person rows of every hosted competition that show one of the sign-up numbers read
  // above, whichever institution runs it: every sign-up of an elevated account, the approved ones
  // of any other. The elevated reach is wider on purpose (DEC-0274). A contact with another number
  // stays.
  // Nobody is told, so the audit row names every competition and institution it touched.
  let clearedOrganizerContacts: { competitionId: string; institutionId: string }[] = [];
  await deleteFrom("competition_contacts", async () => {
    const deleted = await deleteHostedContactsWithNumbers(tx, ownContactDigits);
    clearedOrganizerContacts = deleted.clearedCompetitions;
    return deleted.contactIds;
  });

  // Revoked, not deleted: the membership row is what tells a reader the institution once had this
  // owner, and deleting it is what the `preflight-owners` predicate exists to prevent elsewhere.
  await scrubIn("institution_memberships", () =>
    tx
      .update(institutionMemberships)
      .set({ status: "revoked", updatedAt: sql`now()` })
      .where(eq(institutionMemberships.userId, accountId))
      .returning({ id: institutionMemberships.id }),
  );

  if (soleOwnedInstitutionIds.length > 0) {
    await deleteFrom("competition_address_redirects", () =>
      deleteRedirectsFromWorkspacesBeingRenamed(tx, soleOwnedInstitutionIds),
    );

    await scrubIn("institutions", () =>
      tx
        .update(institutions)
        .set({
          displayName: DEIDENTIFIED_INSTITUTION_NAME,
          slug: sql`'deleted-' || ${institutions.id}`,
          description: null,
          rejectionReason: null,
          logoR2Key: null,
          bannerR2Key: null,
          about: null,
          contactName: null,
          contactEmail: null,
          contactPhone: null,
          websiteUrl: null,
          tickDomain: null,
          suspendedAt: sql`now()`,
          suspensionReason: DEIDENTIFIED_INSTITUTION_SUSPENSION_REASON,
          updatedAt: sql`now()`,
        })
        .where(inArray(institutions.id, soleOwnedInstitutionIds))
        .returning({ id: institutions.id }),
    );

    let takenDownRepostIds: string[] = [];
    await scrubIn("competitions_reposts_taken_down", async () => {
      const takenDown = await takeDownRepostsOfSuspendedWorkspaces(
        tx,
        soleOwnedInstitutionIds,
        actor.userId,
      );
      takenDownRepostIds = takenDown.map((row) => row.id);
      return takenDown;
    });

    await deleteFrom("competition_contacts", () => deleteContactsOfReposts(tx, takenDownRepostIds));

    await deleteFrom("competition_contacts", () =>
      deleteContactsOfHostedCompetitions(tx, soleOwnedInstitutionIds),
    );

    await scrubIn("repost_takedown_requests", () =>
      closeOpenTakedownRequestsOfReposts(tx, takenDownRepostIds, actor.userId),
    );

    await scrubIn("repost_claims_refused_on_taken_down_reposts", () =>
      refuseOpenClaimsOnReposts(tx, takenDownRepostIds, actor.userId),
    );

    await deleteFrom("institution_social_links", () =>
      tx
        .delete(institutionSocialLinks)
        .where(inArray(institutionSocialLinks.institutionId, soleOwnedInstitutionIds))
        .returning({ id: institutionSocialLinks.id }),
    );

    // Deleted rather than scrubbed: `institution_payment_instructions_payable_chk` requires a QRIS
    // key or a complete bank triple, so a scrubbed row cannot exist. An institution with no
    // instructions has no row, which is a state every reader already handles.
    await deleteFrom("institution_payment_instructions", () =>
      tx
        .delete(institutionPaymentInstructions)
        .where(inArray(institutionPaymentInstructions.institutionId, soleOwnedInstitutionIds))
        .returning({ id: institutionPaymentInstructions.id }),
    );

    await scrubIn("institution_verification_documents", () =>
      tx
        .update(institutionVerificationDocuments)
        .set({
          documentType: DEIDENTIFIED_TEXT,
          r2Key: DEIDENTIFIED_TEXT,
          originalFileName: DEIDENTIFIED_TEXT,
          contentType: DEIDENTIFIED_TEXT,
        })
        .where(
          inArray(
            institutionVerificationDocuments.submissionId,
            tx
              .select({ id: institutionVerificationSubmissions.id })
              .from(institutionVerificationSubmissions)
              .where(
                inArray(institutionVerificationSubmissions.institutionId, soleOwnedInstitutionIds),
              ),
          ),
        )
        .returning({ id: institutionVerificationDocuments.id }),
    );

    // The submission wrapper survives the documents it carries: it is a row in the institution's own
    // verification history, and the history is kept. What it holds of the person is the name they
    // asked to trade under, the Instagram link they gave and the reviewer's prose about them. The
    // link is replaced only where one is stored, because institution_verification_submissions_instagram_chk
    // requires it on an Instagram request and forbids it on any other.
    await scrubIn("institution_verification_submissions", () =>
      tx
        .update(institutionVerificationSubmissions)
        .set({
          proposedDisplayName: null,
          reviewerNotes: null,
          instagramUrl: sql`CASE WHEN ${institutionVerificationSubmissions.instagramUrl} IS NULL THEN NULL ELSE ${DEIDENTIFIED_TEXT} END`,
        })
        .where(inArray(institutionVerificationSubmissions.institutionId, soleOwnedInstitutionIds))
        .returning({ id: institutionVerificationSubmissions.id }),
    );
  } else {
    rowsDeleted.competition_address_redirects = 0;
    rowsScrubbed.institutions = 0;
    rowsScrubbed.competitions_reposts_taken_down = 0;
    rowsScrubbed.repost_takedown_requests = 0;
    rowsScrubbed.repost_claims_refused_on_taken_down_reposts = 0;
    rowsDeleted.institution_social_links = 0;
    rowsDeleted.institution_payment_instructions = 0;
    rowsScrubbed.institution_verification_documents = 0;
    rowsScrubbed.institution_verification_submissions = 0;
  }

  const soleOwnedCompetitionIds = await readCompetitionIdsOf(tx, soleOwnedInstitutionIds);

  await recordOperatorAuditEntry(tx, actor, {
    targetUserId: accountId,
    eventType: ACCOUNT_DEIDENTIFIED_EVENT,
    reason: input.reason.trim(),
    metadata: {
      rowsDeleted,
      rowsScrubbed,
      soleOwnedInstitutionIds,
      clearedOrganizerContacts,
      documentRequestsReopened,
    },
  });

  return {
    rowsDeleted,
    rowsScrubbed,
    soleOwnedInstitutionIds,
    soleOwnedCompetitionIds,
    registrations: facts.registrations,
    submissionKeys,
    documentKeys,
    documentRequestsWritten,
    retainedKeys,
  };
};

// ---------------------------------------------------------------------------------------------
// Stage driver.

// The document-request files a de-identification deletes, by two arms:
//   uploader  the target uploaded the file, wherever the request sits: on a registration the target
//             holds, or on a team request that sits on another member's registration
//   legacy    the file records no uploader and its key lies under the key prefix of a registration
//             the target holds
// A file records no uploader when it was uploaded before uploaders were recorded, or when its
// uploader's account was hard-deleted. One uploaded before uploaders were recorded was finalized
// under the key prefix of its uploader's registration, so that prefix names its uploader even after
// a team request moved to another registration. `starts_with` and never LIKE, because an underscore
// is a LIKE wildcard. A file a teammate uploaded to a request on the target's registration is in
// neither arm.
const documentFilesTheTargetReaches = (
  accountId: string,
  registrations: readonly TargetRegistration[],
): SQL => {
  const uploaderArm = eq(competitionDocumentRequestFiles.uploadedByUserId, accountId);
  if (registrations.length === 0) return uploaderArm;

  const keyPrefixTemplate = prefixUpTo(R2_PREFIX_REGISTRATION_DOCUMENTS, "{registrationId}/");
  const keyPrefixMatches = registrations.map(
    (registration) =>
      sql`starts_with(${competitionDocumentRequestFiles.r2Key}, ${fillRegistrationPrefix(keyPrefixTemplate, registration)})`,
  );
  const legacyArm = sql`(${isNull(competitionDocumentRequestFiles.uploadedByUserId)} and (${sql.join(keyPrefixMatches, sql` or `)}))`;

  return sql`(${uploaderArm} or ${legacyArm})`;
};

// The files above whose objects are deleted by key: every one except a file on a request of a
// registration the target holds alone, whose objects the storage stage lists by prefix.
const documentFilesDeletedByKey = (
  tx: OperatorActorTransaction,
  accountId: string,
  registrations: readonly TargetRegistration[],
  soloRegistrationIds: readonly string[],
): SQL => {
  const reached = documentFilesTheTargetReaches(accountId, registrations);
  if (soloRegistrationIds.length === 0) return reached;

  const soloRequestIds = tx
    .select({ id: competitionDocumentRequests.id })
    .from(competitionDocumentRequests)
    .where(inArray(competitionDocumentRequests.registrationId, [...soloRegistrationIds]));
  return sql`(${reached} and ${notInArray(competitionDocumentRequestFiles.requestId, soloRequestIds)})`;
};

// The ids of every document request a de-identification of this account writes: the requests
// holding a file the reach above deletes (the reset can only touch these) and the each-member
// requests on the target's registrations (the review-note scrub). Sorted, so the lock is taken in
// one order.
export const selectDocumentRequestIdsDeidentificationWrites = async (
  tx: OperatorActorTransaction,
  accountId: string,
  registrations: readonly TargetRegistration[],
): Promise<string[]> => {
  const registrationIds = registrations.map((registration) => registration.registrationId);
  const holdingReachedFile = await tx
    .selectDistinct({ id: competitionDocumentRequestFiles.requestId })
    .from(competitionDocumentRequestFiles)
    .where(documentFilesTheTargetReaches(accountId, registrations));
  const eachMemberOnTargetRegistrations =
    registrationIds.length === 0
      ? []
      : await tx
          .select({ id: competitionDocumentRequests.id })
          .from(competitionDocumentRequests)
          .where(
            and(
              inArray(competitionDocumentRequests.registrationId, registrationIds),
              eq(competitionDocumentRequests.scope, "each_member"),
            ),
          );

  const ids = new Set(
    [...holdingReachedFile, ...eachMemberOnTargetRegistrations].map((row) => row.id),
  );
  return [...ids].sort();
};

const readDocumentRequestKeyPrefixParts = async (
  tx: OperatorActorTransaction,
  requestIds: readonly string[],
): Promise<WriteOutcome["documentRequestsWritten"]> => {
  if (requestIds.length === 0) return [];

  return tx
    .select({
      requestId: competitionDocumentRequests.id,
      registrationId: competitionDocumentRequests.registrationId,
      competitionId: competitionRegistrations.competitionId,
    })
    .from(competitionDocumentRequests)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionDocumentRequests.registrationId),
    )
    .where(inArray(competitionDocumentRequests.id, [...requestIds]));
};

// Takes the rows of the given requests for update, ordered by id, so a member's finalize or delete
// (which locks one request row) and this transaction never wait on each other in a cycle.
const lockDocumentRequestsInIdOrder = async (
  tx: OperatorActorTransaction,
  requestIds: readonly string[],
): Promise<void> => {
  if (requestIds.length === 0) return;

  await tx
    .select({ id: competitionDocumentRequests.id })
    .from(competitionDocumentRequests)
    .where(inArray(competitionDocumentRequests.id, [...requestIds]))
    .orderBy(asc(competitionDocumentRequests.id))
    .for("update");
};

// A locked request that lost a file and now holds none returns from awaiting a verdict to awaiting
// an upload. Only requests in the locked set are written.
const resetSubmittedRequestsWithoutFiles = async (
  tx: OperatorActorTransaction,
  lockedRequestIds: readonly string[],
  requestIdsThatLostAFile: readonly string[],
): Promise<number> => {
  const candidateIds = [...new Set(requestIdsThatLostAFile)].filter((id) =>
    lockedRequestIds.includes(id),
  );
  if (candidateIds.length === 0) return 0;

  const reopened = await tx
    .update(competitionDocumentRequests)
    .set({ status: "requested", submittedAt: null, updatedAt: sql`now()` })
    .where(
      and(
        inArray(competitionDocumentRequests.id, candidateIds),
        eq(competitionDocumentRequests.status, "submitted"),
        notExists(
          tx
            .select({ id: competitionDocumentRequestFiles.id })
            .from(competitionDocumentRequestFiles)
            .where(eq(competitionDocumentRequestFiles.requestId, competitionDocumentRequests.id)),
        ),
      ),
    )
    .returning({ id: competitionDocumentRequests.id });
  return reopened.length;
};

/**
 * Run the writes, either committing them or discarding them.
 *
 * `.catch` rather than a try/catch around the transaction so the sentinel is recognised without
 * also swallowing the caller's own refusals: a `DeidentificationError` from the re-run preconditions
 * is not the sentinel and must reach the caller unchanged.
 */
const performWrites = async (
  db: Database,
  actorUserId: string,
  accountId: string,
  input: DeidentifyAccountInput,
  rehearsal: boolean,
  rehearsedSoleOwnedInstitutionIds: readonly string[] | null,
): Promise<WriteOutcome> => {
  let rollbackThrown = false;

  const outcome = await db
    .transaction(async (tx) => {
      const written = await runDeidentificationWrites(
        tx,
        actorUserId,
        accountId,
        input,
        rehearsedSoleOwnedInstitutionIds,
      );

      if (rehearsal) {
        rollbackThrown = true;

        throw new RehearsalRollback(written);
      }

      return written;
    })
    .catch((error: unknown) => {
      if (error instanceof RehearsalRollback) {
        return error.written;
      }

      throw error;
    });

  // A rehearsal that reached this line committed. That is the one outcome the rehearsal exists to
  // make impossible, so it is a hard failure rather than a silent real deletion.
  if (rehearsal && !rollbackThrown) {
    throw new Error("the rehearsal transaction committed: the rollback sentinel was not thrown");
  }

  return outcome;
};

const constraintNameOf = (error: unknown): string | null => {
  const driverError = findPostgresDriverError(error);

  return driverError?.constraint_name ?? driverError?.constraint ?? null;
};

// Postgres aborts a transaction that loses a lock conflict, and both classes of abort are transient:
// `40P01` is a deadlock detected and `40001` a serialization failure. Neither is a fault in this
// service and neither leaves anything written — the abort IS the rollback — so the operator is told
// to run it again rather than that the deletion failed.
const TRANSIENT_TRANSACTION_SQLSTATES: readonly string[] = ["40P01", "40001"];

const isTransientTransactionAbort = (error: unknown): boolean => {
  const state = pgErrorCode(error);

  return state !== undefined && TRANSIENT_TRANSACTION_SQLSTATES.includes(state);
};

/**
 * De-identify one account.
 *
 * Read the module header for why the three stages are ordered the way they are; this function is
 * that order and nothing else.
 */
export const deidentifyAccount = async (
  actorUserId: string,
  accountId: string,
  input: DeidentifyAccountInput,
  db: Database = getDb(),
): Promise<DeidentifyAccountResult> => {
  // Before anything: without storage there is no way to delete the person's files, and an account
  // de-identified with its files still in the bucket is the outcome this action exists to prevent.
  if (!isR2Available()) {
    throw new DeidentificationError(
      "deidentify_storage_unavailable",
      503,
      "Penyimpanan berkas tidak tersedia. Coba lagi nanti.",
    );
  }

  // Read for its refusals and nothing else. The facts it resolves are not carried forward: the
  // storage stage lists the prefixes the REHEARSAL resolved, because an account can gain a
  // registration between this read and that one (LAUNCH-D104).
  await db.transaction(async (tx) => {
    assertReasonPresent(input);

    const actor = await resolvePlatformOpsActor(tx, actorUserId);

    if (actor.userId === accountId) {
      throw new OperatorActorError(
        "operator_actor_is_target",
        403,
        "Anda tidak dapat menghapus akun Anda sendiri.",
      );
    }

    // No R2 listing here. `deactivated` on its own is the whole of the signal: the commit is the
    // last of the three stages, so anything that failed before it left the row active and a rerun
    // completes the work. Reading storage to tell a finished account from an interrupted one would
    // buy a resumed path this action has no other half of — `deleteTargetObjects` runs before the
    // commit, never after it.
    await assertTargetIsEligible(tx, accountId, input);
  });

  let rehearsal: WriteOutcome;

  try {
    rehearsal = await performWrites(db, actorUserId, accountId, input, true, null);
  } catch (error) {
    // A refusal this service already knows how to name is the answer, even from inside the
    // rehearsal: the re-run preconditions run in the same statement order here as they do in the
    // real transaction, so a target that became ineligible between the two stages is ineligible,
    // not unprocessable. Only a fault the service cannot classify is the rehearsal's own.
    if (error instanceof DeidentificationError || error instanceof OperatorActorError) {
      throw error;
    }

    if (isTransientTransactionAbort(error)) {
      throw new DeidentificationError("deidentify_retry", 503, DEIDENTIFY_RETRY_MESSAGE);
    }

    logger.error("deidentify_rehearsal_failed", {
      code: pgErrorCode(error),
      constraint: constraintNameOf(error),
    });

    throw new DeidentificationError(
      "deidentify_rehearsal_failed",
      500,
      "Penghapusan tidak dapat diproses. Tidak ada data yang diubah. Laporkan ke tim teknis.",
    );
  }

  // From the rehearsal, never from the pre-read. The pre-read answers "may this be the target" and
  // is a stage earlier than the writes; what the bucket is listed for is what the writes resolved,
  // and the gap between the two is where a registration can be created (LAUNCH-D104).
  const prefixes = deidentificationObjectPrefixes({
    userId: accountId,
    registrations: rehearsal.registrations,
    soleOwnedInstitutionIds: rehearsal.soleOwnedInstitutionIds,
  });

  const retainedKeys = new Set(rehearsal.retainedKeys);

  let objectsDeleted: number;

  try {
    objectsDeleted = await deleteTargetObjects(
      prefixes,
      [...rehearsal.submissionKeys, ...rehearsal.documentKeys],
      retainedKeys,
    );
  } catch (error) {
    const deleted = error instanceof StorageDeletionFailure ? error.objectsDeleted : 0;

    throw new DeidentificationError(
      "deidentify_storage_failed",
      502,
      `Sebagian berkas gagal dihapus (${deleted} berkas sudah terhapus). Jalankan lagi untuk menyelesaikan.`,
    );
  }

  // Uploads sent and never confirmed on the requests this run writes, past the sweep's age limit. A younger object may be a teammate's upload still being confirmed, so it stays. A file row the commit removes still names its object here, so only objects no row names go.
  for (const request of rehearsal.documentRequestsWritten) {
    await sweepOrphanedRequestObjects(
      request.competitionId,
      request.registrationId,
      request.requestId,
      { respectAge: true },
      db,
    );
  }

  // PAST THIS LINE THE OBJECTS ARE GONE AND THE ROWS ARE NOT. Every refusal `performWrites` can
  // raise is a fact about the target and is the answer; anything else is a fault, and reporting it
  // as a rehearsal failure would tell the operator no data was changed when the files are deleted.
  let outcome: WriteOutcome;

  try {
    outcome = await performWrites(
      db,
      actorUserId,
      accountId,
      input,
      false,
      rehearsal.soleOwnedInstitutionIds,
    );
  } catch (error) {
    if (error instanceof DeidentificationError || error instanceof OperatorActorError) {
      throw error;
    }

    logger.error("deidentify_commit_failed", {
      accountId,
      code: pgErrorCode(error),
    });

    if (isTransientTransactionAbort(error)) {
      throw retryAfterFilesWereDeleted();
    }

    throw new DeidentificationError(
      "deidentify_commit_failed",
      500,
      DEIDENTIFY_COMMIT_FAILED_MESSAGE,
    );
  }

  // A file recorded after the rehearsal is named only by what the commit read.
  const rehearsedKeys = new Set([...rehearsal.submissionKeys, ...rehearsal.documentKeys]);
  const lateKeys = [...outcome.submissionKeys, ...outcome.documentKeys].filter(
    (key) => !rehearsedKeys.has(key) && !retainedKeys.has(key),
  );
  objectsDeleted += await deleteFilesRecordedDuringDeletion(lateKeys);

  logger.info(ACCOUNT_DEIDENTIFIED_EVENT, {
    accountId,
    actorUserId,
    objectsDeleted,
    soleOwnedInstitutionIds: outcome.soleOwnedInstitutionIds,
  });

  enqueueSearchSyncForCompetitions(outcome.soleOwnedCompetitionIds);

  return { objectsDeleted, soleOwnedInstitutionIds: outcome.soleOwnedInstitutionIds };
};
