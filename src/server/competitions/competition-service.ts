import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { AccessError } from "@/server/auth/access-core";
import { getDb, type Database } from "@/server/db/client";
import { deleteObjectAfterCommit } from "@/server/competitions/competition-image-service";
import {
  competitionContacts,
  competitionImages,
  competitions,
  competitionRegistrations,
  financeFeeDisclosureAcknowledgements,
  institutionMemberships,
  institutions,
  type CompetitionMode,
  type CompetitionStatus,
  type CompetitionTopic,
  type FinanceFeeRuleRecord,
  type InstitutionMembershipRole,
} from "@/server/db/schema";
import { logger } from "@/lib/logger";
import { repostFirstTopicSql } from "@/server/reposts/repost-public-sql";
import { assertServerOnly } from "@/server/runtime/assert-server-only";
import {
  enqueueCompetitionCancelled,
  enqueueCompetitionEventStartMoved,
  enqueueCompetitionSearchSync,
  enqueueFeeRuleNoticeAfterLombaChange,
} from "@/server/async/enqueue";
import { finishAfterResponse } from "@/server/async/finish-after-response";
import { listScheduledRulesAwaitingConsent } from "@/server/finance/organiser-fee-consent";
import { recordCompetitionWideEditNotices } from "@/server/competitions/cabang-edit-notice-batch";
import {
  CompetitionError,
  findMissingPublishFields,
  IMMUTABLE_AFTER_PUBLISH,
  isAllowedStatusTransition,
  MAX_SLUG_LENGTH,
  normalizeCompetitionSlug,
  PATCH_FIELDS,
  PUBLIC_FIELDS_HELD_AFTER_TRUST_REMOVAL,
  resolveTeamSizesForMode,
  TEAM_MODE_MIN_SIZE,
  assertCompetitionTimelineChronological,
  validateCancellationPolicy,
  validateMinimumParticipation,
  validateRegistrationEndInFuture,
  type CompetitionCreateInput,
  type CompetitionPatchInput,
  type PublishValidationFailure,
} from "@/server/competitions/competition-core";
import { insertCompetitionTopics } from "@/server/competitions/competition-topics-service";
import {
  classifyCompetitionEdit,
  isPhysicalLocation,
  type ClassifiableCompetition,
  type EditClassificationSnapshot,
} from "@/server/competitions/edit-classification";
import { INSTITUTION_CANCELLATION_REASON } from "@/server/competitions/competition-lifecycle";
import { hasCompetitionStarted } from "@/lib/competitions/competition-withdrawal";
import { isParticipantCancellationClosedByRegistrationClose } from "@/lib/competitions/competition-participation";
import { isCompetitionAddressTaken } from "@/server/competitions/competition-address";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import { lockAccountRowsAgainstDeletion } from "@/server/accounts/account-deletion-lock";
import {
  assertColleagueEditSeen,
  assertNothingEditedSince,
  saveUnlessColleagueChangedPart,
  type CompetitionPartSave,
  type PartWrite,
} from "@/server/competitions/competition-part-edits";
import {
  assertNoPendingHostCheck,
  type CompetitionRowLockStrength,
} from "@/server/host-trust/host-check-drafts";
import { disbandEveryTeamOfCompetition } from "@/server/teams/team-service";
import { moveOpenDocumentDueDatesToNewEventStart } from "@/server/registration-documents/registration-document-service";
import { markCompetitionRegistrationsPublicationClosed } from "@/server/registrations/registration-service";
import {
  assertPublishTrustSatisfied,
  assertCompetitionAccess,
  assertCompetitionHasOrganizerContact,
  assertCompetitionIsHosted,
  assertCompetitionNotFrozenForOrganizer,
  assertCompetitionRead,
  assertInstitutionNameChecked,
  assertInstitutionNotSuspended,
  assertInstitutionNotSuspendedHoldingRow,
  assertInstitutionVerified,
  assertPublicFieldsUnchangedByRemovedHost,
  assertPublishedHostedHasContact,
  assertUnpublishNotByRemovedHost,
  competitionNotHostedError,
  hasActiveRegistrationsForCompetition,
  MEMBER_ROLES,
  PUBLIC_COMPETITION_COLUMNS,
  withoutPosterIdOfRepost,
  type CompetitionRow,
  type CompetitionRowForResponse,
} from "@/server/competitions/competition-access";
import {
  CATEGORY_OWNED_FIELD_MESSAGE,
  findHostedCabangDateFailures,
  findMissingHostedCabangFields,
  HOSTED_CITY_MISSING_MESSAGE,
  validateHostedPublishChecklist,
  type HostedCategoryInput,
} from "@/server/competitions/hosted-cabang-fields";
import {
  insertHostedCategory,
  listPaidHostedWaves,
  loadHostedCategories,
  type StoredHostedCategory,
} from "@/server/competitions/hosted-cabang-store";
import {
  assertCarriedConsentEqualsStored,
  assertShownFeeTermsEqualStored,
  type CarriedFeeConsent,
  type PaidPublishOptions,
  type StoredFeeWave,
} from "@/server/competitions/paid-consent-terms";
import { closeInstantOf } from "@/server/reposts/repost-category-fields";
import { dateAndTimeOf } from "@/server/reposts/repost-category-store";
import { hasPaidCabang } from "@/lib/competitions/paid-competition";
import type { AppLanguage } from "@/lib/language/app-languages";
import { requireFeeRuleInForce } from "@/server/finance/fee-rule-service";
import {
  CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
  COMPETITION_CHANGED_DURING_EDIT_REASON,
} from "@/lib/competitions/publish-locks";
import {
  hasActiveFreeRegistrations,
  hasCategoryTransferAwaitingReview,
  hasCompetitionPaymentInFlight,
  hasCompetitionTransferAwaitingReview,
} from "@/server/finance/paid-registration";

assertServerOnly("server/competitions/competition-service");

type DbOrTx = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

const PAGE_SIZE = 20;
export const MAX_SLUG_ATTEMPTS = 20;
const FALLBACK_SLUG_BASE = "kompetisi";

export const isCompetitionSlugUniqueViolation = (error: unknown): boolean => {
  const driverError = findPostgresDriverError(error);
  if (driverError?.code !== "23505") return false;
  if (
    driverError.constraint === "competitions_institution_id_slug_unique_idx" ||
    driverError.constraint_name === "competitions_institution_id_slug_unique_idx"
  ) {
    return true;
  }
  // postgres-js does not always populate `constraint` / `constraint_name` for unique-index
  // violations (vs unique-constraint violations). Fall back to scanning the detail message,
  // which for a (institution_id, slug) unique-index breach reads:
  //   "Key (institution_id, slug)=(...) already exists."
  const detail = driverError.detail?.toLowerCase() ?? "";
  return detail.includes("(institution_id, slug)") || detail.includes("(slug)");
};

const slugHeldByAnotherCompetitionError = (): CompetitionError =>
  new CompetitionError(
    "competition_slug_taken",
    409,
    "slug is already used by another competition in this institution",
    { fields: ["slug"] },
  );

// An old address that points at a moved competition has no unique index behind it, so the slug of
// an edit is read against it here.
const assertSlugChangeNotHeldByRedirect = async (
  competition: { institutionId: string; slug: string },
  patch: CompetitionPatchInput,
  db: Database,
): Promise<void> => {
  const newSlug = patch.slug;
  if (newSlug === undefined || newSlug === competition.slug) return;
  if (await isCompetitionAddressTaken(db, competition.institutionId, newSlug)) {
    throw slugHeldByAnotherCompetitionError();
  }
};

export const buildSlugCandidate = (base: string, attempt: number): string => {
  if (attempt === 0) return base;
  const suffix = `-${attempt + 1}`;
  const safeBase =
    base.length > 0
      ? base.slice(0, Math.max(3, MAX_SLUG_LENGTH - suffix.length))
      : FALLBACK_SLUG_BASE;
  return `${safeBase.replace(/-+$/g, "")}${suffix}`;
};

// Null when the title is too short to name an address.
export const slugBaseNamedByTitle = (title: string): string | null => {
  const normalized = normalizeCompetitionSlug(title);
  return normalized.length >= 3 ? normalized : null;
};

export const deriveSlugBaseFromTitle = (title: string): string =>
  slugBaseNamedByTitle(title) ?? FALLBACK_SLUG_BASE;

// Resolves an institution by slug, then verifies that the given competition belongs to it.
// Used by the institution-scoped publish/unpublish/archive routes to defend against URL
// tampering (e.g. caller forges /institutions/A/competitions/B-owned-id/publish). On any
// mismatch — institution slug unknown, competition missing/soft-deleted, or competition owned
// by a different institution — returns 404 to avoid leaking cross-tenant existence.
//
// This helper does NOT enforce actor membership or role. The caller must still authorize through
// assertCompetitionAccess at the level its action needs: member to publish and to unpublish.
export const assertCompetitionInInstitution = async (
  institutionSlug: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<void> => {
  const [row] = await db
    .select({ institutionId: competitions.institutionId })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(competitions.id, competitionId),
        isNull(competitions.deletedAt),
        eq(institutions.slug, institutionSlug),
      ),
    )
    .limit(1);
  if (!row) {
    throw new CompetitionError("competition_not_found", 404, "Competition not found");
  }
};

// Resolves a competition by institution slug + competition slug (both scoped together).
// This is the page-level slug lookup for institution-side routes. Institution-scoped:
// the same competition slug under two different institutions resolves independently with no
// cross-tenant leak. Returns the competitionId for downstream service calls, or throws 404.
// Resolves the competition's id, title and first topic from the institution-scoped slug pair.
// Pages that put the competition's name and topic tile in their heading need them, and getting
// them together avoids a second round trip.
export const getCompetitionIdentityByInstitutionAndSlug = async (
  institutionSlug: string,
  competitionSlug: string,
  db: Database = getDb(),
): Promise<{
  id: string;
  title: string;
  status: CompetitionRow["status"];
  registrationEndAt: Date | null;
  eventStartAt: Date | null;
  eventEndAt: Date | null;
  frozenAt: Date | null;
  primaryTopic: CompetitionTopic | null;
}> => {
  const [row] = await db
    .select({
      id: competitions.id,
      title: competitions.title,
      status: competitions.status,
      registrationEndAt: competitions.registrationEndAt,
      eventStartAt: competitions.eventStartAt,
      eventEndAt: competitions.eventEndAt,
      frozenAt: competitions.frozenAt,
      primaryTopic: repostFirstTopicSql,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(institutions.slug, institutionSlug),
        eq(competitions.slug, competitionSlug),
        isNull(competitions.deletedAt),
      ),
    )
    .limit(1);

  if (!row) {
    throw new CompetitionError("competition_not_found", 404, "Competition not found");
  }

  return row;
};

export const getCompetitionIdByInstitutionAndSlug = async (
  institutionSlug: string,
  competitionSlug: string,
  db: Database = getDb(),
): Promise<string> =>
  (await getCompetitionIdentityByInstitutionAndSlug(institutionSlug, competitionSlug, db)).id;

// Verifies the actor has an active membership (admin or staff) in the institution
// and resolves the institution row. Used by the create path which receives institutionSlug
// from the request body. Reused mutating helpers for the existing-competition routes use
// assertCompetitionAccess instead.
const requireInstitutionMembershipBySlug = async (
  actorUserId: string,
  institutionSlug: string,
  db: Database,
): Promise<{ institutionId: string }> => {
  const [row] = await db
    .select({ id: institutions.id })
    .from(institutions)
    .innerJoin(
      institutionMemberships,
      and(
        eq(institutionMemberships.institutionId, institutions.id),
        eq(institutionMemberships.userId, actorUserId),
        eq(institutionMemberships.status, "active"),
        inArray(institutionMemberships.membershipRole, MEMBER_ROLES), // institution_member excluded (DEC-0043)
      ),
    )
    .where(eq(institutions.slug, institutionSlug))
    .limit(1);

  if (!row) {
    throw new AccessError("forbidden", 403, "Institution owner/staff access required");
  }
  return { institutionId: row.id };
};

const wholeMinute = (instant: Date | null | undefined): Date | null => {
  if (!instant) return null;
  const cut = new Date(instant);
  cut.setSeconds(0, 0);
  return cut;
};

type FirstCabangFeeState = "free" | null;

// The cabang a new hosted draft starts with: the competition's own title, close, end, mode, team
// sizes, topics, minimum and result date. A fee state of null states no fee.
const buildFirstCabang = (
  input: CompetitionCreateInput,
  mode: CompetitionMode,
  teamSizes: { minTeamSize: number; maxTeamSize: number },
  registrationEndAt: Date | null,
  resultAnnouncementAt: Date | null,
  feeState: FirstCabangFeeState,
): HostedCategoryInput => {
  const takesTeams = mode === "team" || mode === "both";
  return {
    id: null,
    title: input.title,
    registrationEnd: dateAndTimeOf(registrationEndAt, true),
    submissionDeadline: dateAndTimeOf(input.eventEndAt ?? null, true),
    audience: [],
    mode,
    minTeamSize: takesTeams ? teamSizes.minTeamSize : null,
    maxTeamSize: takesTeams ? teamSizes.maxTeamSize : null,
    feeState,
    feeBasis: null,
    feeWaves: [],
    prizeTotalAmount: null,
    prizeFirstAmount: null,
    topics: input.topics,
    description: null,
    minimumParticipantEntries: input.minimumParticipantEntries ?? null,
    resultAnnouncement: dateAndTimeOf(resultAnnouncementAt, true),
  };
};

export const createCompetitionDraft = async (
  actorUserId: string,
  input: CompetitionCreateInput,
  db: Database = getDb(),
  { firstCabangFeeState = "free" }: { firstCabangFeeState?: FirstCabangFeeState } = {},
): Promise<CompetitionRow> => {
  const { institutionId } = await requireInstitutionMembershipBySlug(
    actorUserId,
    input.institutionSlug,
    db,
  );

  // A suspended institution cannot author new competition drafts.
  await assertInstitutionNotSuspended(institutionId, db);

  const baseSlug = input.slug ?? deriveSlugBaseFromTitle(input.title);

  // Mode defaults to individual when unspecified; team sizes are then
  // normalized to that mode so a freshly created draft never persists null/inconsistent sizes
  // (e.g. an individual competition must store 1/1, not null/null).
  const effectiveMode = input.mode ?? "individual";

  const { minTeamSize, maxTeamSize } = resolveTeamSizesForMode(
    effectiveMode,
    input.minTeamSize ?? null,
    input.maxTeamSize ?? null,
  );

  // Effective cancellation policy; reject allow=true with no cutoff before any DB write
  // (mirrors competitions_cancellation_policy_chk).
  const allowCancellation = input.allowCancellation ?? false;
  const cancellationCutoffDays = input.cancellationCutoffDays ?? null;
  validateCancellationPolicy(allowCancellation, cancellationCutoffDays);
  validateMinimumParticipation({
    minimumParticipantEntries: input.minimumParticipantEntries ?? null,
    registrationEndAt: input.registrationEndAt ?? null,
    eventStartAt: input.eventStartAt ?? null,
  });
  assertCompetitionTimelineChronological({
    registrationStartAt: input.registrationStartAt,
    registrationEndAt: input.registrationEndAt,
    eventStartAt: input.eventStartAt,
    eventEndAt: input.eventEndAt,
    resultAnnouncementAt: input.resultAnnouncementAt,
  });

  // The first cabang holds these to the minute, so the competition holds the same instants.
  const registrationEndAt = wholeMinute(input.registrationEndAt);
  const resultAnnouncementAt = wholeMinute(input.resultAnnouncementAt);

  for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
    const candidate = buildSlugCandidate(baseSlug, attempt);
    if (await isCompetitionAddressTaken(db, institutionId, candidate)) {
      if (input.slug) throw slugHeldByAnotherCompetitionError();
      continue;
    }
    try {
      return await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(competitions)
          .values({
            institutionId,
            createdByUserId: actorUserId,
            slug: candidate,
            title: input.title,
            description: input.description,
            guidebookUrl: input.guidebookUrl ?? null,
            status: "draft",
            mode: effectiveMode,
            minTeamSize,
            maxTeamSize,
            registrationStartAt: input.registrationStartAt ?? null,
            registrationEndAt,
            eventStartAt: input.eventStartAt ?? null,
            eventEndAt: input.eventEndAt ?? null,
            resultAnnouncementAt,
            minimumParticipantEntries: input.minimumParticipantEntries ?? null,
            allowCancellation,
            cancellationCutoffDays,
          })
          .returning(PUBLIC_COMPETITION_COLUMNS);
        if (!row) {
          throw new Error("Failed to create competition draft");
        }
        await insertCompetitionTopics(tx, row.id, input.topics);
        const firstCabang = buildFirstCabang(
          input,
          effectiveMode,
          { minTeamSize, maxTeamSize },
          registrationEndAt,
          resultAnnouncementAt,
          firstCabangFeeState,
        );
        await insertHostedCategory(tx, row.id, firstCabang, 0);
        return row;
      });
    } catch (error) {
      if (isCompetitionSlugUniqueViolation(error)) {
        // If the user supplied an explicit slug, surface the conflict instead of auto-suffixing.
        if (input.slug) {
          throw new CompetitionError(
            "competition_slug_taken",
            409,
            "slug is already used by another competition in this institution",
            { fields: ["slug"] },
          );
        }
        continue;
      }
      throw error;
    }
  }

  throw new CompetitionError(
    "competition_slug_taken",
    409,
    "Could not allocate a unique competition slug — please supply one manually",
    { fields: ["slug"] },
  );
};

export type CompetitionListFilters = {
  institutionSlug: string;
  status?: CompetitionStatus;
  page?: number;
};

export const listCompetitionsForMember = async (
  actorUserId: string,
  filters: CompetitionListFilters,
  db: Database = getDb(),
): Promise<{ competitions: CompetitionRowForResponse[]; total: number; page: number }> => {
  const { institutionId } = await requireInstitutionMembershipBySlug(
    actorUserId,
    filters.institutionSlug,
    db,
  );

  const page = Math.max(1, filters.page ?? 1);
  const offset = (page - 1) * PAGE_SIZE;

  // An unnamed repost draft belongs to a form still open, and is no lomba of the list (DEC-0351).
  const where = and(
    eq(competitions.institutionId, institutionId),
    isNull(competitions.deletedAt),
    ne(competitions.title, ""),
    filters.status ? eq(competitions.status, filters.status) : undefined,
  );

  const rows = await db
    .select(PUBLIC_COMPETITION_COLUMNS)
    .from(competitions)
    .where(where)
    .orderBy(desc(competitions.createdAt), asc(competitions.id))
    .limit(PAGE_SIZE)
    .offset(offset);

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(competitions)
    .where(where);

  return { competitions: rows.map(withoutPosterIdOfRepost), total: countRow?.count ?? 0, page };
};

export const getCompetitionForReader = async (
  actorUserId: string,
  actorRole: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<CompetitionRowForResponse> => {
  const { competition } = await assertCompetitionRead(actorUserId, actorRole, competitionId, db);
  if (actorRole === "platform_ops") return competition;
  return withoutPosterIdOfRepost(competition);
};

// True when the patch writes a slug that differs from the stored one. The unique index on
// (institution_id, slug) makes such an UPDATE a key update, which needs FOR UPDATE on the row.
const patchChangesSlug = (patch: CompetitionPatchInput, stored: { slug: string }): boolean =>
  patch.slug !== undefined && patch.slug !== stored.slug;

// A new slug changes a key of the row, which takes the stronger lock from the start.
const lockStrengthOfPatch = (
  patch: CompetitionPatchInput,
  stored: { slug: string },
): CompetitionRowLockStrength => (patchChangesSlug(patch, stored) ? "key_update" : "no_key_update");

// An online or unset location has no city, whatever the body sent. Otherwise the sent city wins
// over the stored one.
const resolveCityAfterPatch = (
  competition: CompetitionRow,
  patch: CompetitionPatchInput,
): string | null => {
  const location = patch.location !== undefined ? patch.location : competition.location;
  if (!isPhysicalLocation(location)) return null;
  return patch.locationCity !== undefined ? patch.locationCity : competition.locationCity;
};

// Maps the simple (non-normalized) patch columns onto an update record. Shared by the draft and
// published edit paths. Team-size normalization is layered on top by the draft path only.
const applySimplePatchColumns = (
  updates: Record<string, unknown>,
  competition: CompetitionRow,
  patch: CompetitionPatchInput,
): void => {
  const city = resolveCityAfterPatch(competition, patch);
  if (city !== competition.locationCity) updates.locationCity = city;
  if (patch.guidebookUrl !== undefined) updates.guidebookUrl = patch.guidebookUrl;
  if (patch.title !== undefined) updates.title = patch.title;
  if (patch.description !== undefined) updates.description = patch.description;
  if (patch.slug !== undefined) updates.slug = patch.slug;
  if (patch.mode !== undefined) updates.mode = patch.mode;
  if (patch.location !== undefined) updates.location = patch.location;
  if (patch.minTeamSize !== undefined) updates.minTeamSize = patch.minTeamSize;
  if (patch.maxTeamSize !== undefined) updates.maxTeamSize = patch.maxTeamSize;
  if (patch.registrationStartAt !== undefined)
    updates.registrationStartAt = patch.registrationStartAt;
  if (patch.registrationEndAt !== undefined) updates.registrationEndAt = patch.registrationEndAt;
  if (patch.eventStartAt !== undefined) updates.eventStartAt = patch.eventStartAt;
  if (patch.eventEndAt !== undefined) updates.eventEndAt = patch.eventEndAt;
  if (patch.resultAnnouncementAt !== undefined)
    updates.resultAnnouncementAt = patch.resultAnnouncementAt;
  if (patch.minimumParticipantEntries !== undefined)
    updates.minimumParticipantEntries = patch.minimumParticipantEntries;
  if (patch.allowCancellation !== undefined) updates.allowCancellation = patch.allowCancellation;
  if (patch.cancellationCutoffDays !== undefined)
    updates.cancellationCutoffDays = patch.cancellationCutoffDays;
};

/**
 * A competition's pricing, read separately because PUBLIC_COMPETITION_COLUMNS omits it.
 *
 * Both the charging gate and the edit classifier need these three columns, and neither may read
 * them off a projection that excludes them: a money gate whose input is structurally absent reads
 * as free no matter what the row says.
 */
export type CompetitionPricing = {
  feeAmount: number | null;
  feeCurrency: string | null;
  paymentWindowDays: number;
};

export const loadCompetitionPricing = async (
  competitionId: string,
  db: Database,
): Promise<CompetitionPricing> => {
  const [row] = await db
    .select({
      feeAmount: competitions.feeAmount,
      feeCurrency: competitions.feeCurrency,
      paymentWindowDays: competitions.paymentWindowDays,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);

  if (!row) {
    throw new CompetitionError("competition_not_found", 404, "Competition not found");
  }

  return row;
};

export const toClassifiable = (
  row: CompetitionRow,
  pricing: CompetitionPricing,
): ClassifiableCompetition => ({
  title: row.title,
  slug: row.slug,
  description: row.description,
  mode: row.mode,
  location: row.location,
  locationCity: row.locationCity,
  minTeamSize: row.minTeamSize,
  maxTeamSize: row.maxTeamSize,
  registrationStartAt: row.registrationStartAt,
  registrationEndAt: row.registrationEndAt,
  eventStartAt: row.eventStartAt,
  eventEndAt: row.eventEndAt,
  resultAnnouncementAt: row.resultAnnouncementAt,
  allowCancellation: row.allowCancellation,
  cancellationCutoffDays: row.cancellationCutoffDays,
  feeAmount: pricing.feeAmount,
  feeCurrency: pricing.feeCurrency,
  paymentWindowDays: pricing.paymentWindowDays,
});

const mergeForClassification = (
  row: CompetitionRow,
  patch: CompetitionPatchInput,
  pricing: CompetitionPricing,
): ClassifiableCompetition => {
  const merged = toClassifiable(row, pricing);
  if (patch.title !== undefined) merged.title = patch.title;
  if (patch.slug !== undefined) merged.slug = patch.slug;
  if (patch.description !== undefined) merged.description = patch.description;
  if (patch.mode !== undefined) merged.mode = patch.mode;
  if (patch.location !== undefined) merged.location = patch.location;
  merged.locationCity = resolveCityAfterPatch(row, patch);
  if (patch.minTeamSize !== undefined) merged.minTeamSize = patch.minTeamSize;
  if (patch.maxTeamSize !== undefined) merged.maxTeamSize = patch.maxTeamSize;
  if (patch.registrationStartAt !== undefined)
    merged.registrationStartAt = patch.registrationStartAt;
  if (patch.registrationEndAt !== undefined) merged.registrationEndAt = patch.registrationEndAt;
  if (patch.eventStartAt !== undefined) merged.eventStartAt = patch.eventStartAt;
  if (patch.eventEndAt !== undefined) merged.eventEndAt = patch.eventEndAt;
  if (patch.resultAnnouncementAt !== undefined)
    merged.resultAnnouncementAt = patch.resultAnnouncementAt;
  if (patch.allowCancellation !== undefined) merged.allowCancellation = patch.allowCancellation;
  if (patch.cancellationCutoffDays !== undefined)
    merged.cancellationCutoffDays = patch.cancellationCutoffDays;
  return merged;
};

// Loads the snapshot handed to the edit classifier. The classifier reads only
// hasTransferAwaitingReview and dateCheckRequiredAt from it. Team sizes are the per-team count of
// non-cancelled team-typed rows (each member holds one row). The date check comes from the
// competition row the caller already holds, whose compare-and-set write refuses a stale one.
export const loadEditClassificationSnapshot = async (
  competitionId: string,
  dateCheckRequiredAt: Date | null,
  db: Database,
  categoryId?: string,
): Promise<EditClassificationSnapshot> => {
  const registrationScope =
    categoryId === undefined
      ? eq(competitionRegistrations.competitionId, competitionId)
      : and(
          eq(competitionRegistrations.competitionId, competitionId),
          eq(competitionRegistrations.categoryId, categoryId),
        );
  const rows = await db
    .select({
      registrationType: competitionRegistrations.registrationType,
      teamId: competitionRegistrations.teamId,
    })
    .from(competitionRegistrations)
    .where(and(registrationScope, ne(competitionRegistrations.status, "cancelled")));

  const teamCounts = new Map<string, number>();
  let hasActiveIndividual = false;
  let hasActiveTeam = false;
  for (const row of rows) {
    if (row.registrationType === "team" && row.teamId) {
      hasActiveTeam = true;
      teamCounts.set(row.teamId, (teamCounts.get(row.teamId) ?? 0) + 1);
    } else {
      hasActiveIndividual = true;
    }
  }

  const hasTransferAwaitingReview =
    categoryId === undefined
      ? await hasCompetitionTransferAwaitingReview(competitionId, db)
      : await hasCategoryTransferAwaitingReview(competitionId, categoryId, db);

  return {
    nonCancelledCount: rows.length,
    hasActiveIndividual,
    hasActiveTeam,
    activeTeamSizes: [...teamCounts.values()],
    hasActiveFree: await hasActiveFreeRegistrations(competitionId, db),
    hasTransferAwaitingReview,
    dateCheckRequiredAt,
  };
};

const closeWaitsForTransferReviewError = (fields: string[]): CompetitionError =>
  new CompetitionError(
    "competition_close_waits_for_transfer_review",
    409,
    CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
    { fields },
  );

// A proof sent after the outer classification read its snapshot is committed under this same lock,
// so reading again once the lock is held sees it.
const assertNoTransferAwaitingReviewUnderLock = async (
  tx: Database,
  competitionId: string,
): Promise<void> => {
  const transferAwaitingReview = await hasCompetitionTransferAwaitingReview(competitionId, tx);
  if (!transferAwaitingReview) return;
  throw closeWaitsForTransferReviewError(["registrationEndAt"]);
};

const immutableCompetitionValuesEqual = (left: unknown, right: unknown): boolean => {
  if (left instanceof Date && right instanceof Date) {
    return left.getTime() === right.getTime();
  }
  return left === right;
};

const validateChangedRegistrationEnd = (
  registrationEndAt: Date | null | undefined,
  storedRegistrationEndAt: Date | null,
): void => {
  if (immutableCompetitionValuesEqual(registrationEndAt, storedRegistrationEndAt)) return;
  validateRegistrationEndInFuture(registrationEndAt);
};

const closeMovedByPatch = (
  patch: CompetitionPatchInput,
  competition: CompetitionRow,
): Date | null => {
  if (!(patch.registrationEndAt instanceof Date)) return null;
  if (immutableCompetitionValuesEqual(patch.registrationEndAt, competition.registrationEndAt)) {
    return null;
  }
  return patch.registrationEndAt;
};

const eventStartMovedByPatch = (
  patch: CompetitionPatchInput,
  competition: CompetitionRow,
): Date | null => {
  if (!(patch.eventStartAt instanceof Date)) return null;
  if (immutableCompetitionValuesEqual(patch.eventStartAt, competition.eventStartAt)) return null;
  return patch.eventStartAt;
};

// The fields of the list whose patched value differs from the stored one. A field sent with its
// stored value changes nothing, so a form that resends it is not refused.
const fieldsChangedByPatch = (
  fieldNames: readonly string[],
  competition: CompetitionRow,
  patch: CompetitionPatchInput,
): string[] => {
  const row = competition as unknown as Record<string, unknown>;
  const patchRecord = patch as Record<string, unknown>;
  return fieldNames.filter(
    (field) =>
      field in patchRecord && !immutableCompetitionValuesEqual(patchRecord[field], row[field]),
  );
};

// Writes a published edit only onto the row it was judged against. Every writer of a competition
// sets updatedAt, so a row another request changed since this one read it matches nothing. The
// judged value came through a JavaScript Date, which keeps milliseconds, so the stored value is cut
// to milliseconds before the comparison.
const writePublishedCompetitionUpdates = (
  writer: DbOrTx,
  competitionId: string,
  judgedUpdatedAt: Date,
  updates: Record<string, unknown>,
) =>
  writer
    .update(competitions)
    .set(updates)
    .where(
      and(
        eq(competitions.id, competitionId),
        sql`date_trunc('milliseconds', ${competitions.updatedAt}) = ${judgedUpdatedAt.toISOString()}`,
      ),
    )
    .returning(PUBLIC_COMPETITION_COLUMNS);

// Writes a draft edit only while the competition is still a draft, so a publish that commits first
// leaves the edit matching nothing.
const writeDraftCompetitionUpdates = (
  writer: DbOrTx,
  competitionId: string,
  updates: Record<string, unknown>,
) =>
  writer
    .update(competitions)
    .set(updates)
    .where(and(eq(competitions.id, competitionId), eq(competitions.status, "draft")))
    .returning(PUBLIC_COMPETITION_COLUMNS);

// The team sizes a patch leaves the competition with, normalized to its mode, or null when the
// patch touches neither the mode nor a size. Catches what the patch parse cannot see, such as a
// team minimum patched alone on a team-mode row, and refuses a team minimum below the floor rather
// than raising it.
const resolvePatchedTeamSizes = (
  patch: CompetitionPatchInput,
  competition: CompetitionRow,
): { minTeamSize: number; maxTeamSize: number } | null => {
  const effectiveMode = patch.mode !== undefined ? patch.mode : competition.mode;
  const patchTouchesSizeOrMode =
    patch.mode !== undefined || patch.minTeamSize !== undefined || patch.maxTeamSize !== undefined;
  if (!effectiveMode || !patchTouchesSizeOrMode) return null;
  const effectiveMin =
    patch.minTeamSize !== undefined ? patch.minTeamSize : competition.minTeamSize;
  const effectiveMax =
    patch.maxTeamSize !== undefined ? patch.maxTeamSize : competition.maxTeamSize;
  if (effectiveMode === "team" && effectiveMin !== null && effectiveMin < TEAM_MODE_MIN_SIZE) {
    throw new CompetitionError(
      "competition_invalid_value",
      400,
      `team mode requires minTeamSize >= ${TEAM_MODE_MIN_SIZE}`,
      { fields: ["minTeamSize"] },
    );
  }
  return resolveTeamSizesForMode(effectiveMode, effectiveMin, effectiveMax);
};

// A published competition keeps every cabang inside its event. The cabang are read after the
// competition row this edit is judged against, and the write's compare-and-set on updatedAt
// refuses the edit when a cabang save committed in between.
const assertPublishedCabangDatesFitEvent = async (
  competition: CompetitionRow,
  patch: CompetitionPatchInput,
  db: Database,
): Promise<void> => {
  const movedDateFields = fieldsChangedByPatch(
    ["registrationStartAt", "eventStartAt", "eventEndAt"],
    competition,
    patch,
  );
  if (movedDateFields.length === 0) return;

  const categories = await loadHostedCategories(db, competition.id);
  const failures = findHostedCabangDateFailures(
    {
      registrationStartAt:
        patch.registrationStartAt !== undefined
          ? patch.registrationStartAt
          : competition.registrationStartAt,
      eventStartAt:
        patch.eventStartAt !== undefined ? patch.eventStartAt : competition.eventStartAt,
      eventEndAt: patch.eventEndAt !== undefined ? patch.eventEndAt : competition.eventEndAt,
    },
    categories,
  );
  const [firstFailure] = failures;
  if (!firstFailure) return;

  throw new CompetitionError("competition_invalid_value", 400, firstFailure.message, {
    fields: failures.map((failure) => failure.field),
    failures,
  });
};

// True when a value the save writes differs from the stored one, so a form that resends the stored
// values does not make its sender the part's last editor.
const updatesChangeCompetition = (
  competition: CompetitionRow,
  updates: Record<string, unknown>,
): boolean => {
  const row = competition as unknown as Record<string, unknown>;
  return Object.entries(updates).some(
    ([field, value]) =>
      field !== "updatedAt" && !immutableCompetitionValuesEqual(value, row[field]),
  );
};

const toMainFieldsWrite = (
  competition: CompetitionRow,
  updates: Record<string, unknown>,
  written: CompetitionRow | undefined,
): PartWrite<CompetitionRow | undefined> => ({
  result: written,
  changedThePart: written !== undefined && updatesChangeCompetition(competition, updates),
});

const assertPublishedCompetitionKeepsItsCity = (merged: ClassifiableCompetition): void => {
  if (!isPhysicalLocation(merged.location) || merged.locationCity !== null) return;
  throw new CompetitionError("competition_city_missing", 422, HOSTED_CITY_MISSING_MESSAGE, {
    fields: ["locationCity"],
  });
};

const assertPublicFieldsKeptByRemovedHost = async (
  actorUserId: string,
  competition: CompetitionRow,
  patch: CompetitionPatchInput,
  db: Database,
): Promise<void> => {
  if (competition.status !== "published") return;
  const changedPublicFields = fieldsChangedByPatch(
    PUBLIC_FIELDS_HELD_AFTER_TRUST_REMOVAL,
    competition,
    patch,
  );
  await assertPublicFieldsUnchangedByRemovedHost(actorUserId, changedPublicFields, db);
};

// Post-publish edit path. Three layers:
//   outer (locked): IMMUTABLE_AFTER_PUBLISH fields can never change → 422.
//   inner (classifier): each remaining change is refused or announced, by its field and direction.
//   cabang: a moved registration start or event date keeps every cabang's dates in order → 400.
// blocked → refuse; waitsForTransferReview → refuse until the transfer is decided;
// notify → persist + fan out competition.edited.
const updatePublishedCompetition = async (
  competition: CompetitionRow,
  patch: CompetitionPatchInput,
  partSave: CompetitionPartSave,
  db: Database,
): Promise<CompetitionRow> => {
  const immutableChanged = fieldsChangedByPatch(IMMUTABLE_AFTER_PUBLISH, competition, patch);
  if (immutableChanged.length > 0) {
    throw new CompetitionError(
      "competition_field_immutable",
      422,
      `Cannot modify immutable field(s) on a published competition: ${immutableChanged.join(", ")}`,
      { fields: immutableChanged },
    );
  }

  validateChangedRegistrationEnd(patch.registrationEndAt, competition.registrationEndAt);
  const pricing = await loadCompetitionPricing(competition.id, db);
  const movedClose = closeMovedByPatch(patch, competition);
  const movedEventStart = eventStartMovedByPatch(patch, competition);
  const merged = mergeForClassification(competition, patch, pricing);
  const teamSizes = resolvePatchedTeamSizes(patch, competition);
  if (teamSizes !== null) {
    merged.minTeamSize = teamSizes.minTeamSize;
    merged.maxTeamSize = teamSizes.maxTeamSize;
  }
  validateCancellationPolicy(merged.allowCancellation, merged.cancellationCutoffDays);
  validateMinimumParticipation({
    minimumParticipantEntries: competition.minimumParticipantEntries,
    registrationEndAt:
      patch.registrationEndAt !== undefined
        ? patch.registrationEndAt
        : competition.registrationEndAt,
    eventStartAt: patch.eventStartAt !== undefined ? patch.eventStartAt : competition.eventStartAt,
  });
  assertCompetitionTimelineChronological({
    registrationStartAt:
      patch.registrationStartAt !== undefined
        ? patch.registrationStartAt
        : competition.registrationStartAt,
    registrationEndAt:
      patch.registrationEndAt !== undefined
        ? patch.registrationEndAt
        : competition.registrationEndAt,
    eventStartAt: patch.eventStartAt !== undefined ? patch.eventStartAt : competition.eventStartAt,
    eventEndAt: patch.eventEndAt !== undefined ? patch.eventEndAt : competition.eventEndAt,
    resultAnnouncementAt:
      patch.resultAnnouncementAt !== undefined
        ? patch.resultAnnouncementAt
        : competition.resultAnnouncementAt,
  });

  // A published competition may not be edited into a state it could not have been published in.
  // Clearing eventEndAt is the case that matters most: the competition's whole post-event
  // lifecycle — when results become due, and when its documents are purged — is measured from
  // that date, so losing it would take the competition outside both windows entirely.
  const missingRequired = findMissingPublishFields({
    ...merged,
    minimumParticipantEntries: competition.minimumParticipantEntries,
  }).filter((failure) => {
    // Competitions published before the result announcement became mandatory are grandfathered
    // for unrelated edits. New publishes cannot omit it, and an existing value still cannot be
    // cleared after publication.
    if (failure.field === "resultAnnouncementAt") {
      return competition.resultAnnouncementAt !== null;
    }
    return true;
  });
  if (missingRequired.length > 0) {
    throw new CompetitionError(
      "competition_publish_validation_failed",
      422,
      `Cannot clear required field(s) on a published competition: ${missingRequired
        .map((failure) => failure.field)
        .join(", ")}`,
      { fields: missingRequired.map((failure) => failure.field), failures: missingRequired },
    );
  }

  assertPublishedCompetitionKeepsItsCity(merged);

  const snapshot = await loadEditClassificationSnapshot(
    competition.id,
    competition.dateCheckRequiredAt,
    db,
  );
  const classification = classifyCompetitionEdit(
    toClassifiable(competition, pricing),
    merged,
    snapshot,
  );

  if (classification.blocked.length > 0) {
    throw new CompetitionError(
      "competition_post_publish_blocked",
      422,
      `Cannot apply edit: ${classification.blocked.join(", ")} cannot move this way after publish`,
      { fields: classification.blocked, blockedFields: classification.blocked },
    );
  }

  if (classification.waitsForTransferReview.length > 0) {
    throw closeWaitsForTransferReviewError(classification.waitsForTransferReview);
  }

  await assertPublishedCabangDatesFitEvent(competition, patch, db);

  // A moved event start has its own immediate notice, so the batched one leaves it out.
  const genericNoticeFields = classification.notify.filter((field) => field !== "eventStartAt");

  const updates: Record<string, unknown> = { updatedAt: sql`now()` };
  applySimplePatchColumns(updates, competition, patch);
  if (teamSizes !== null) {
    updates.minTeamSize = teamSizes.minTeamSize;
    updates.maxTeamSize = teamSizes.maxTeamSize;
  }

  if (Object.keys(updates).length === 1) {
    return competition;
  }

  await assertSlugChangeNotHeldByRedirect(competition, patch, db);

  const partSaveOptionsFor = (tx: Database) => ({
    lockStrength: lockStrengthOfPatch(patch, competition),
    assertPublicFieldsKept: (current: CompetitionRow) =>
      assertPublicFieldsKeptByRemovedHost(partSave.actorUserId, current, patch, tx),
  });

  let updated: CompetitionRow;
  try {
    // The lock orders a moved event start with the registrations that ask for the list documents
    // due at that start.
    const persisted =
      movedClose === null && movedEventStart === null
        ? await db.transaction(async (tx) => {
            const writeMainFields = async () => {
              await assertPublishedHostedHasContact(tx, competition);
              const [row] = await writePublishedCompetitionUpdates(
                tx,
                competition.id,
                competition.updatedAt,
                updates,
              );
              if (row !== undefined && genericNoticeFields.length > 0) {
                await recordCompetitionWideEditNotices(tx, competition.id, genericNoticeFields);
              }
              return toMainFieldsWrite(competition, updates, row);
            };
            return saveUnlessColleagueChangedPart(
              tx,
              partSave,
              writeMainFields,
              partSaveOptionsFor(tx),
            );
          })
        : await db.transaction(async (tx) => {
            await acquireCompetitionParticipationLock(tx, competition.id);
            const writeMainFields = async () => {
              await assertPublishedHostedHasContact(tx, competition);
              if (movedClose !== null)
                await assertNoTransferAwaitingReviewUnderLock(tx, competition.id);
              const [row] = await writePublishedCompetitionUpdates(
                tx,
                competition.id,
                competition.updatedAt,
                updates,
              );
              if (row === undefined) return toMainFieldsWrite(competition, updates, row);
              if (movedEventStart !== null && competition.eventStartAt !== null) {
                await moveOpenDocumentDueDatesToNewEventStart(
                  tx,
                  competition.id,
                  competition.eventStartAt,
                  movedEventStart,
                );
              }
              if (genericNoticeFields.length > 0) {
                await recordCompetitionWideEditNotices(tx, competition.id, genericNoticeFields);
              }
              return toMainFieldsWrite(competition, updates, row);
            };
            return saveUnlessColleagueChangedPart(
              tx,
              partSave,
              writeMainFields,
              partSaveOptionsFor(tx),
            );
          });
    if (!persisted) {
      throw new CompetitionError(
        "competition_changed_during_edit",
        409,
        COMPETITION_CHANGED_DURING_EDIT_REASON,
      );
    }
    updated = persisted;
  } catch (error) {
    if (isCompetitionSlugUniqueViolation(error)) {
      throw new CompetitionError(
        "competition_slug_taken",
        409,
        "slug is already used by another competition in this institution",
        { fields: ["slug"] },
      );
    }
    throw error;
  }

  if (movedEventStart !== null) {
    finishAfterResponse(
      enqueueCompetitionEventStartMoved({
        competitionId: competition.id,
        newEventStartAtIso: movedEventStart.toISOString(),
      }).catch((error) => {
        logger.warn("competition.event_start_moved.enqueue-failed", {
          competitionId: competition.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }),
    );
  }

  return updated;
};

// The competition's registration close and result date follow its latest cabang, and the rest below
// are set per cabang, so a patch that changes one of them would leave the competition and its cabang
// apart. A field resent with its stored value changes nothing and passes.
const CABANG_OWNED_COMPETITION_FIELDS: readonly string[] = [
  "registrationEndAt",
  "resultAnnouncementAt",
  "mode",
  "minTeamSize",
  "maxTeamSize",
  "minimumParticipantEntries",
];

const assertPatchLeavesCabangOwnedFieldsAlone = (
  competition: CompetitionRow,
  patch: CompetitionPatchInput,
): void => {
  const changed = fieldsChangedByPatch(CABANG_OWNED_COMPETITION_FIELDS, competition, patch);
  if (changed.length === 0) return;
  throw new CompetitionError(
    "competition_field_owned_by_category",
    409,
    CATEGORY_OWNED_FIELD_MESSAGE,
    { fields: changed },
  );
};

export type CompetitionSaveInput = CompetitionPatchInput & {
  // Left out by a page that asks nothing: see CompetitionPartSave.
  seenEditedAt?: string | null;
};

export const updateCompetitionDraft = async (
  actorUserId: string,
  competitionId: string,
  input: CompetitionSaveInput,
  db: Database = getDb(),
): Promise<CompetitionRow> => {
  const { seenEditedAt, ...patch } = input;
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  const partSave: CompetitionPartSave = {
    competitionId,
    part: "main_fields",
    scopeId: competitionId,
    actorUserId,
    seenEditedAt,
  };
  // The checks below run before the write transaction, so the colleague is asked about here first.
  await assertColleagueEditSeen(db, partSave);
  assertCompetitionIsHosted(competition, competitionNotHostedError);
  assertPatchLeavesCabangOwnedFieldsAlone(competition, patch);

  // Published competitions are edited in place through the classifier, which judges each change by
  // its field and direction.
  if (competition.status === "published") {
    assertCompetitionNotFrozenForOrganizer(competition);
    await assertPublicFieldsKeptByRemovedHost(actorUserId, competition, patch, db);
    return updatePublishedCompetition(competition, patch, partSave, db);
  }

  // Archived (and any non-draft, non-published) competitions remain non-editable. Defensive
  // immutable-field check first so callers distinguish "never editable" from "terminal state".
  if (competition.status !== "draft") {
    const immutableChanged = fieldsChangedByPatch(IMMUTABLE_AFTER_PUBLISH, competition, patch);
    if (immutableChanged.length > 0) {
      throw new CompetitionError(
        "competition_field_immutable",
        422,
        `Cannot modify immutable field(s) on a ${competition.status} competition: ${immutableChanged.join(", ")}`,
        { fields: immutableChanged },
      );
    }

    const lockedFields = Object.keys(patch).filter((k) => PATCH_FIELDS.includes(k));
    throw new CompetitionError(
      "competition_not_draft",
      409,
      `Cannot edit fields on a ${competition.status} competition.`,
      { fields: lockedFields },
    );
  }

  validateRegistrationEndInFuture(patch.registrationEndAt);

  const updates: Record<string, unknown> = { updatedAt: sql`now()` };
  applySimplePatchColumns(updates, competition, patch);

  // Validate the effective cancellation policy across patch + existing row.
  const effectiveAllowCancellation =
    patch.allowCancellation !== undefined ? patch.allowCancellation : competition.allowCancellation;
  const effectiveCutoffDays =
    patch.cancellationCutoffDays !== undefined
      ? patch.cancellationCutoffDays
      : competition.cancellationCutoffDays;
  validateCancellationPolicy(effectiveAllowCancellation, effectiveCutoffDays);
  validateMinimumParticipation({
    minimumParticipantEntries:
      patch.minimumParticipantEntries !== undefined
        ? patch.minimumParticipantEntries
        : competition.minimumParticipantEntries,
    registrationEndAt:
      patch.registrationEndAt !== undefined
        ? patch.registrationEndAt
        : competition.registrationEndAt,
    eventStartAt: patch.eventStartAt !== undefined ? patch.eventStartAt : competition.eventStartAt,
  });
  assertCompetitionTimelineChronological({
    registrationStartAt:
      patch.registrationStartAt !== undefined
        ? patch.registrationStartAt
        : competition.registrationStartAt,
    registrationEndAt:
      patch.registrationEndAt !== undefined
        ? patch.registrationEndAt
        : competition.registrationEndAt,
    eventStartAt: patch.eventStartAt !== undefined ? patch.eventStartAt : competition.eventStartAt,
    eventEndAt: patch.eventEndAt !== undefined ? patch.eventEndAt : competition.eventEndAt,
    resultAnnouncementAt:
      patch.resultAnnouncementAt !== undefined
        ? patch.resultAnnouncementAt
        : competition.resultAnnouncementAt,
  });

  const teamSizes = resolvePatchedTeamSizes(patch, competition);
  if (teamSizes !== null) {
    updates.minTeamSize = teamSizes.minTeamSize;
    updates.maxTeamSize = teamSizes.maxTeamSize;
  }

  // Nothing besides the timestamp — no-op fast path.
  if (Object.keys(updates).length === 1) {
    return competition;
  }

  await assertSlugChangeNotHeldByRedirect(competition, patch, db);

  const movedClose = closeMovedByPatch(patch, competition);
  const lockStrength = lockStrengthOfPatch(patch, competition);
  try {
    const row = await db.transaction(async (tx) => {
      if (movedClose !== null) await acquireCompetitionParticipationLock(tx, competitionId);
      return saveUnlessColleagueChangedPart(
        tx,
        partSave,
        async (lockedCompetition) => {
          await assertNoPendingHostCheck(tx, competitionId, lockStrength);
          const [written] = await writeDraftCompetitionUpdates(tx, competitionId, updates);
          return toMainFieldsWrite(lockedCompetition, updates, written);
        },
        { lockStrength },
      );
    });
    if (!row) {
      throw new CompetitionError(
        "competition_changed_during_edit",
        409,
        COMPETITION_CHANGED_DURING_EDIT_REASON,
      );
    }
    return row;
  } catch (error) {
    if (isCompetitionSlugUniqueViolation(error)) {
      throw new CompetitionError(
        "competition_slug_taken",
        409,
        "slug is already used by another competition in this institution",
        { fields: ["slug"] },
      );
    }
    throw error;
  }
};

// Soft-delete a draft. A published competition is not deletable via DELETE — it must be
// unpublished back to draft first, which cancels its registrations explicitly rather than
// stranding them.
export const softDeleteCompetitionDraft = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<void> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  assertCompetitionIsHosted(competition, competitionNotHostedError);

  if (competition.status !== "draft") {
    throw new CompetitionError(
      "competition_delete_not_allowed",
      409,
      `Only draft competitions can be deleted. Current status: ${competition.status}.`,
    );
  }

  // The row write comes first because it takes the row lock a host poster write also takes, so a
  // poster attached at the same moment is either removed here or refused as for a deleted draft. It
  // matches only a live draft, so a draft published since the read above keeps its contacts and
  // posters.
  const removedImages = await db.transaction(async (tx) => {
    const deleted = await tx
      .update(competitions)
      .set({ deletedAt: new Date(), updatedAt: sql`now()` })
      .where(
        and(
          eq(competitions.id, competitionId),
          eq(competitions.status, "draft"),
          isNull(competitions.deletedAt),
        ),
      )
      .returning({ id: competitions.id });
    if (deleted.length === 0) {
      throw new CompetitionError(
        "competition_delete_not_allowed",
        409,
        "Only draft competitions can be deleted. The competition changed since it was read.",
      );
    }
    await tx
      .delete(competitionContacts)
      .where(eq(competitionContacts.competitionId, competitionId));
    return tx
      .delete(competitionImages)
      .where(eq(competitionImages.competitionId, competitionId))
      .returning({ r2Key: competitionImages.r2Key });
  });
  await Promise.all(
    removedImages.map((image) => deleteObjectAfterCommit(competitionId, image.r2Key)),
  );
};

export type StatusTransitionResult = { competition: CompetitionRowForResponse };

export type PublishOptions = PaidPublishOptions & {
  // The latest edit of the content the publishing page showed, null when it had none. Left out by
  // a caller that shows no content, and such a publish is asked nothing.
  seenLastEditedAt?: string | null;
};

const publishValidationFailedError = (failures: PublishValidationFailure[]): CompetitionError =>
  new CompetitionError(
    "competition_publish_validation_failed",
    422,
    `Cannot publish: ${failures.length} validation issue(s) — see details.failures`,
    {
      fields: failures.map((f) => f.field),
      failures,
    },
  );

// The tick half of the paid publish consent. A carried consent counts only when every row was
// given by the account that publishes now.
const feeConsentIsGiven = (actorUserId: string, options: PaidPublishOptions): boolean => {
  if (options.carriedConsent === undefined) return options.feeDisclosureAcknowledged === true;
  if (options.carriedConsent.length === 0) return false;
  return options.carriedConsent.every((row) => row.consentedByUserId === actorUserId);
};

// A paid publish binds the institution to the platform fee, so the account that presses it gives
// the consent (DEC-0337).
const assertFeeConsentForPaidPublish = (actorUserId: string, options: PaidPublishOptions): void => {
  if (!feeConsentIsGiven(actorUserId, options)) {
    throw new CompetitionError(
      "competition_fee_disclosure_required",
      422,
      "Setujui rincian biaya layanan Lombakita sebelum mengaktifkan pendaftaran berbayar",
      { fields: ["feeDisclosureAcknowledged"] },
    );
  }
};

// Runs inside the publish transaction, after the status write took the competitions row.
const assertCabangStillPublishable = (
  reloaded: StoredHostedCategory[],
  loadedBeforeWrite: StoredHostedCategory[],
): void => {
  const stillMissing = findMissingHostedCabangFields(reloaded);
  if (stillMissing.length > 0) throw publishValidationFailedError(stillMissing);

  if (hasPaidCabang(reloaded) && !hasPaidCabang(loadedBeforeWrite)) {
    throw new CompetitionError(
      "competition_changed_during_edit",
      409,
      COMPETITION_CHANGED_DURING_EDIT_REASON,
    );
  }
};

const recordFeeAcknowledgementsOfPaidCabang = async (
  tx: Database,
  competition: CompetitionRow,
  actorUserId: string,
  actorRole: InstitutionMembershipRole,
  rule: FinanceFeeRuleRecord,
  waves: readonly StoredFeeWave[],
  language: AppLanguage | null,
): Promise<void> => {
  for (const wave of waves) {
    await tx.insert(financeFeeDisclosureAcknowledgements).values({
      competitionId: competition.id,
      categoryId: wave.categoryId,
      wavePosition: wave.wavePosition,
      institutionId: competition.institutionId,
      acknowledgedByUserId: actorUserId,
      acknowledgedByRole: actorRole,
      acknowledgedLanguage: language,
      feeRuleId: rule.id,
      feeBasisPoints: rule.basisPoints,
      feeFlatAmount: rule.flatAmount,
      feeAmount: wave.amount,
      feeCurrency: "IDR",
    });
  }
};

const recordFeeAcknowledgementsFromCarriedConsent = async (
  tx: Database,
  competition: CompetitionRow,
  carriedConsent: readonly CarriedFeeConsent[],
): Promise<void> => {
  for (const row of carriedConsent) {
    await tx.insert(financeFeeDisclosureAcknowledgements).values({
      competitionId: competition.id,
      categoryId: row.categoryId,
      wavePosition: row.wavePosition,
      institutionId: competition.institutionId,
      acknowledgedByUserId: row.consentedByUserId,
      acknowledgedByRole: row.consentedByRole,
      acknowledgedLanguage: row.consentedLanguage,
      acknowledgedAt: row.consentedAt,
      feeRuleId: row.feeRuleId,
      feeBasisPoints: row.feeBasisPoints,
      feeFlatAmount: row.feeFlatAmount,
      feeAmount: row.feeAmount,
      feeCurrency: "IDR",
    });
  }
};

// Runs inside the publish transaction after the status write, so the waves and the rule read here
// are the ones the payers are priced at. A difference from what the account that pressed saw or
// agreed to throws and the status write rolls back.
const settleFeeConsentOfPublish = async (
  tx: Database,
  competition: CompetitionRow,
  actorUserId: string,
  actorRole: InstitutionMembershipRole,
  options: PaidPublishOptions,
  now: Date,
): Promise<void> => {
  const rule = await requireFeeRuleInForce(competition.institutionId, now, tx);
  const waves = await listPaidHostedWaves(tx, competition.id);
  if (options.carriedConsent !== undefined) {
    assertCarriedConsentEqualsStored(options.carriedConsent, rule, waves);
    await recordFeeAcknowledgementsFromCarriedConsent(tx, competition, options.carriedConsent);
    return;
  }
  assertShownFeeTermsEqualStored(options.shownFeeTerms, rule, waves);
  const language = options.shownFeeTerms?.language ?? null;
  await recordFeeAcknowledgementsOfPaidCabang(
    tx,
    competition,
    actorUserId,
    actorRole,
    rule,
    waves,
    language,
  );
};

// An account deletion can remove the contact persons after the gate above read them. FOR KEY SHARE
// conflicts with that delete, so a publish and a delete of the last contact queue and the publish
// sees the empty list (Rule 25). It runs after the status write, so the publish takes the competitions
// row before the contact rows, the order the contacts save takes them in. A refusal rolls the status
// write back.
const assertContactPersonsHeldForPublish = async (
  tx: Database,
  competitionId: string,
): Promise<void> => {
  const held = await tx
    .select({ id: competitionContacts.id })
    .from(competitionContacts)
    .where(eq(competitionContacts.competitionId, competitionId))
    .for("key share");
  if (held.length > 0) return;
  throw new CompetitionError(
    "competition_organizer_contact_missing",
    422,
    "Publishing requires an organizer contact",
  );
};

/**
 * A paid publish, or a published save that moves a cabang close, can make the institution one
 * that a scheduled fee rule asks, after the rule's own notices went out. The notice job checks
 * again whether the institution is asked and tells it only once, so a notice queued here for an
 * institution that was told sends nothing. A failure is logged and never fails the publish or
 * the save, which has committed.
 */
export const queueFeeRuleNoticesAfterLombaChange = async (
  institutionId: string,
  competitionId: string,
  now: Date,
  db: Database,
): Promise<void> => {
  try {
    const rules = await listScheduledRulesAwaitingConsent(institutionId, now, db);
    for (const rule of rules) {
      await enqueueFeeRuleNoticeAfterLombaChange(
        { feeRuleId: rule.id, institutionId, kind: "scheduled" },
        { competitionId, changedAt: now },
      );
    }
  } catch (error) {
    logger.error("fee_rule.notice_enqueue_failed", {
      institutionId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

export const transitionCompetitionStatus = async (
  actorUserId: string,
  competitionId: string,
  targetStatus: CompetitionStatus,
  db: Database = getDb(),
  options: PublishOptions = {},
  now: Date = new Date(),
): Promise<StatusTransitionResult> => {
  // Owners and institution_staff publish free and paid drafts. A paid draft takes the consent of
  // the account that presses, which the fee disclosure acknowledgement records (DEC-0337).
  const { competition, membershipRole } = await assertCompetitionAccess(
    actorUserId,
    competitionId,
    "member",
    db,
  );

  // Same-status transitions are rejected as invalid: ALLOWED_TRANSITIONS does not contain any
  // from===to edge (e.g. published → published).
  if (!isAllowedStatusTransition(competition.status, targetStatus)) {
    throw new CompetitionError(
      "competition_invalid_transition",
      422,
      `Cannot transition competition from '${competition.status}' to '${targetStatus}'`,
    );
  }

  // DEC-0132, DEC-0271: published → draft stays a defined move, but this primitive writes only the
  // status. DEC-0271 states that no path takes a competition with a proof pending or verified back
  // to draft.
  // Unpublishing also cancels the registrations and refuses while money is in flight, and only
  // unpublishCompetition does both.
  if (competition.status === "published" && targetStatus === "draft") {
    throw new CompetitionError(
      "competition_invalid_transition",
      422,
      "Unpublishing goes through unpublishCompetition, which refuses while a transfer proof is pending review or verified",
    );
  }

  // Publish guards: the institution must not be suspended, the publish-validation checklist must
  // pass, and the actor must be trusted, checked last. Validation runs against the merged DB row
  // (not caller payload) so partial PATCHes that left the row internally inconsistent are caught
  // here. This is the second gate referenced in DEC-0028.
  let categoriesBeforeWrite: StoredHostedCategory[] = [];
  if (competition.status === "draft" && targetStatus === "published") {
    await assertInstitutionNotSuspended(competition.institutionId, db);
    categoriesBeforeWrite = await loadHostedCategories(db, competitionId);
    const result = validateHostedPublishChecklist(
      {
        title: competition.title,
        description: competition.description,
        location: competition.location,
        locationCity: competition.locationCity,
        registrationStartAt: competition.registrationStartAt,
        registrationEndAt: competition.registrationEndAt,
        eventStartAt: competition.eventStartAt,
        eventEndAt: competition.eventEndAt,
        resultAnnouncementAt: competition.resultAnnouncementAt,
        minimumParticipantEntries: competition.minimumParticipantEntries,
      },
      categoriesBeforeWrite,
      now,
    );
    if (!result.passed) throw publishValidationFailedError(result.failures);

    await assertCompetitionHasOrganizerContact(competitionId, db);

    // THE CHARGING GATE AT PUBLISH (DEC-0158). A PAID competition cannot go live for an
    // institution that is not verified; a FREE one publishes normally, which is the whole point of
    // the distinction: verification gates the right to charge, never the right to publish.
    // A hosted competition is paid when any cabang holds a wave.
    if (hasPaidCabang(categoriesBeforeWrite)) {
      await assertInstitutionVerified(competition.institutionId, db);
      await assertInstitutionNameChecked(competition.institutionId, db);
      assertFeeConsentForPaidPublish(actorUserId, options);
    }

    // Last, so an untrusted host's press opens a host check only for a draft that passes every
    // other check.
    await assertPublishTrustSatisfied(actorUserId, competition.institutionId, db);
  }

  // This function writes only draft → published. Unpublish (published → draft) is
  // unpublishCompetition, which cancels every active registration inside one transaction.

  const updates: Record<string, unknown> = {
    status: targetStatus,
    updatedAt: sql`now()`,
  };
  if (targetStatus === "published") updates.publishedAt = new Date();
  // publishedAt records the first-publication timestamp as historical metadata, useful for audit
  // and discovery signals. unpublishCompetition preserves it (DEC-0030).

  // A staff member can clear the location between the checks above and this write.
  const listingFieldsStillSet =
    targetStatus === "published" ? isNotNull(competitions.location) : undefined;

  // The status write holds the competitions row for the rest of the transaction, so the cabang read
  // after it cannot change under the publish. A cabang saved between the checks above and the write
  // is judged here, and the fee acknowledgements land with the status or not at all.
  const row = await db.transaction(async (tx) => {
    // A suspension holds this lock while it freezes, so a publish that waited for it reads the
    // suspension here and never adds a competition the freeze has already passed. A draft created
    // after the suspension took its locks waits on the institution row instead. The account row comes
    // before every other row, the order an account deletion takes them in.
    if (targetStatus === "published") {
      await acquireCompetitionParticipationLock(tx, competitionId);
      await lockAccountRowsAgainstDeletion(tx, [actorUserId]);
      await assertInstitutionNotSuspendedHoldingRow(competition.institutionId, tx);
    }

    // CAS guard: WHERE also checks current status equals the snapshot status to prevent
    // concurrent transitions from landing on top of each other.
    const [written] = await tx
      .update(competitions)
      .set(updates)
      .where(
        and(
          eq(competitions.id, competitionId),
          eq(competitions.status, competition.status),
          listingFieldsStillSet,
        ),
      )
      .returning(PUBLIC_COMPETITION_COLUMNS);
    if (!written || targetStatus !== "published") return written;

    await assertNothingEditedSince(tx, competitionId, options.seenLastEditedAt);
    await assertContactPersonsHeldForPublish(tx, competitionId);
    const reloaded = await loadHostedCategories(tx, competitionId);
    assertCabangStillPublishable(reloaded, categoriesBeforeWrite);
    if (hasPaidCabang(reloaded)) {
      await settleFeeConsentOfPublish(tx, competition, actorUserId, membershipRole, options, now);
    }
    return written;
  });

  if (!row) {
    throw new CompetitionError(
      "competition_invalid_transition",
      422,
      "Competition status was modified concurrently — reload and retry the transition",
    );
  }

  logger.info("competition.status.transitioned", {
    competitionId,
    actorUserId,
    from: competition.status,
    to: targetStatus,
  });

  if (targetStatus === "published" && hasPaidCabang(categoriesBeforeWrite)) {
    await queueFeeRuleNoticesAfterLombaChange(competition.institutionId, competitionId, now, db);
  }

  // Enqueue search index sync. publish → upsert; anything else → remove.
  // The enqueue is fire-and-forget: a failure to enqueue (e.g. Redis unavailable) must not
  // fail the transition itself. The sync job handles its own retry via BullMQ backoff.
  const syncAction = targetStatus === "published" ? "upsert" : "remove";
  finishAfterResponse(
    enqueueCompetitionSearchSync({ competitionId, action: syncAction }).catch((err) => {
      logger.error("competition.search-sync.enqueue-failed", {
        competitionId,
        action: syncAction,
        error: err instanceof Error ? err.message : String(err),
      });
    }),
  );

  return { competition: withoutPosterIdOfRepost(row) };
};

export type UnpublishCompetitionResult = {
  competition: CompetitionRowForResponse;
  cancelledCount: number;
};

export const earliestHostedCabangClose = (
  categories: readonly StoredHostedCategory[],
): Date | null => {
  let earliest: Date | null = null;
  for (const category of categories) {
    if (category.registrationEnd === null) continue;
    const close = closeInstantOf(category.registrationEnd);
    if (earliest === null || close.getTime() < earliest.getTime()) earliest = close;
  }
  return earliest;
};

// Unpublish-as-cancellation. Transitions a published competition back to draft, cancels every
// non-cancelled registration, marks every registration as made in a publication that has ended and
// disbands every team, in one transaction (rows are never hard-deleted,
// status='cancelled' is terminal). publishedAt is preserved (DEC-0030). After commit, fans out the
// competition.cancelled dual-channel notice (recipients re-derived at job-run from the institution
// cancellation reason) and removes the competition from the search index. The competition row
// remains queryable to platform_ops; this is not a soft-delete of the competition.
export const unpublishCompetition = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now?: Date,
): Promise<UnpublishCompetitionResult> => {
  const { competition: accessedCompetition } = await assertCompetitionAccess(
    actorUserId,
    competitionId,
    "member",
    db,
  );
  assertCompetitionIsHosted(accessedCompetition, competitionNotHostedError);
  await assertUnpublishNotByRemovedHost(actorUserId, db);

  const result = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competitionId);
    const mutationAt = now ?? new Date();
    const [competition] = await tx
      .select(PUBLIC_COMPETITION_COLUMNS)
      .from(competitions)
      .where(eq(competitions.id, competitionId))
      .limit(1);

    if (!competition) {
      throw new CompetitionError("competition_not_found", 404, "Competition not found");
    }
    if (competition.status !== "published") {
      throw new CompetitionError(
        "competition_invalid_transition",
        422,
        `Cannot unpublish a competition in '${competition.status}' status`,
      );
    }
    if (competition.cancelledAt) {
      throw new CompetitionError(
        "competition_already_cancelled",
        409,
        "A cancelled competition must remain published as a public record",
      );
    }
    assertCompetitionNotFrozenForOrganizer(competition);
    // Withdrawal ends at the first cabang close: from then that cabang's entries are counted, and an
    // unpublish would cancel them.
    const categories = await loadHostedCategories(tx, competitionId);
    const unpublishClosesAt =
      earliestHostedCabangClose(categories) ?? competition.registrationEndAt;
    if (isParticipantCancellationClosedByRegistrationClose(unpublishClosesAt, mutationAt)) {
      throw new CompetitionError(
        "competition_unpublish_blocked_after_registration_close",
        422,
        "Cannot withdraw a competition after its registration close",
        { fields: ["registrationEndAt"] },
      );
    }

    // UNPUBLISH IS BLOCKED WHILE MONEY IS IN FLIGHT (DEC-0132).
    //
    // Placed BEFORE the status CAS and the registration cancellation below, which is the whole
    // point: this function's next act is to cancel every registration on the competition, and a
    // candidate who has already transferred real rupiah to the organiser's bank account would be
    // cancelled with their money gone and no in-app record that they are owed anything.
    //
    // Keyed off PAYMENT IN FLIGHT rather than confirmed-paid, deliberately. The dangerous window is
    // the one where the transfer has happened but the organiser has not verified it yet, and the
    // narrower predicate would let exactly that case through.
    //
    // The message names the way out, resolving each transfer, because an operator's cancellation
    // holds to the same block.
    if (await hasCompetitionPaymentInFlight(competitionId, tx)) {
      throw new CompetitionError(
        "competition_unpublish_blocked_payment_in_flight",
        409,
        "Lomba tidak dapat ditarik selama masih ada bukti transfer yang menunggu verifikasi atau sudah diverifikasi. Verifikasi atau tolak dulu setiap bukti yang menunggu. Lomba dengan transfer yang sudah diverifikasi tidak dapat ditarik.",
      );
    }

    // Once the event has started, withdrawal is refused for as long as anyone is registered: this
    // call cancels every registration and takes the public page down with it, which abandons
    // participants mid-competition. With nobody registered there is nobody to strand.
    if (hasCompetitionStarted(competition.eventStartAt, mutationAt)) {
      const hasRegistrations = await hasActiveRegistrationsForCompetition(competitionId, tx);
      if (hasRegistrations) {
        throw new CompetitionError(
          "competition_unpublish_blocked_after_start",
          422,
          "Cannot unpublish a competition that has started and has active registrations — edit it instead",
          { fields: ["eventStartAt"] },
        );
      }
    }

    // CAS: re-check status='published' in the WHERE so a concurrent transition rolls this back.
    const [statusRow] = await tx
      .update(competitions)
      .set({ status: "draft", updatedAt: mutationAt })
      .where(and(eq(competitions.id, competitionId), eq(competitions.status, "published")))
      .returning(PUBLIC_COMPETITION_COLUMNS);

    if (!statusRow) {
      throw new CompetitionError(
        "competition_invalid_transition",
        422,
        "Competition status was modified concurrently — reload and retry the unpublish",
      );
    }

    // Cancel every non-cancelled registration (individual + team member rows are flat, so a single
    // UPDATE covers both). Already-cancelled rows are left untouched, preserving their own reason.
    const cancelledRows = await tx
      .update(competitionRegistrations)
      .set({
        status: "cancelled",
        cancellationReason: INSTITUTION_CANCELLATION_REASON,
        cancelledAt: mutationAt,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(competitionRegistrations.competitionId, competitionId),
          ne(competitionRegistrations.status, "cancelled"),
        ),
      )
      .returning({ id: competitionRegistrations.id });

    await markCompetitionRegistrationsPublicationClosed(competitionId, mutationAt, tx);
    await disbandEveryTeamOfCompetition(competitionId, mutationAt, tx);

    return {
      competition: statusRow,
      cancelledCount: cancelledRows.length,
      cancellationAt: mutationAt,
    };
  });

  logger.info("competition.unpublished", {
    competitionId,
    actorUserId,
    cancelledRegistrations: result.cancelledCount,
  });

  // Fire-and-forget post-commit dispatch — neither enqueue failure may fail the unpublish.
  finishAfterResponse(
    enqueueCompetitionSearchSync({ competitionId, action: "remove" }).catch((err) => {
      logger.error("competition.search-sync.enqueue-failed", {
        competitionId,
        action: "remove",
        error: err instanceof Error ? err.message : String(err),
      });
    }),
  );
  finishAfterResponse(
    enqueueCompetitionCancelled({ competitionId, epoch: result.cancellationAt.getTime() }).catch(
      (err) => {
        logger.warn("competition.cancelled.enqueue-failed", {
          competitionId,
          error: err instanceof Error ? err.message : String(err),
        });
      },
    ),
  );

  return {
    competition: withoutPosterIdOfRepost(result.competition),
    cancelledCount: result.cancelledCount,
  };
};
