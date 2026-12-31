import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/hosted-cabang-service");

import { and, eq, sql } from "drizzle-orm";
import { logger } from "@/lib/logger";
import {
  CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
  COMPETITION_CHANGED_DURING_EDIT_REASON,
  DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON,
  MINIMUM_LOWER_BEFORE_CLOSE_REASON,
  PUBLISH_LOCK_REASONS,
} from "@/lib/competitions/publish-locks";
import { isMinimumLowered, isMinimumOpenToLowering } from "@/lib/competitions/cabang-minimum-rule";
import { GROUP_LINKS_FIELD, type GroupLink } from "@/lib/competitions/group-links";
import { hasPaidCabang } from "@/lib/competitions/paid-competition";
import { categoryFieldKey } from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_CATEGORIES } from "@/lib/reposts/repost-limits";
import { enqueueCompetitionSearchSync } from "@/server/async/enqueue";
import { finishAfterResponse } from "@/server/async/finish-after-response";
import { recordCabangEditNotices } from "@/server/competitions/cabang-edit-notice-batch";
import {
  assertCompetitionAccess,
  assertCompetitionIsHosted,
  assertCompetitionNotFrozen,
  assertPublicFieldsUnchangedByRemovedHost,
  assertPublishedHostedHasContact,
  competitionFrozenError,
  competitionNotHostedError,
  hasActiveRegistrationsForCompetition,
  PUBLIC_COMPETITION_COLUMNS,
  type CompetitionRow,
} from "@/server/competitions/competition-access";
import {
  assertCompetitionTimelineChronological,
  CompetitionError,
  IMMUTABLE_AFTER_PUBLISH,
  validateMinimumParticipation,
  validateRegistrationEndInFuture,
} from "@/server/competitions/competition-core";
import { requireInstitutionCanCharge } from "@/server/competitions/competition-fee-service";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import {
  readSeenEditedAt,
  saveUnlessColleagueChangedPart,
  type CompetitionPartSave,
} from "@/server/competitions/competition-part-edits";
import {
  loadCompetitionPricing,
  loadEditClassificationSnapshot,
  queueFeeRuleNoticesAfterLombaChange,
  toClassifiable,
  type CompetitionPricing,
} from "@/server/competitions/competition-service";
import {
  classifyCompetitionEdit,
  type ClassifiableCompetition,
} from "@/server/competitions/edit-classification";
import {
  CATEGORY_NOT_FOUND_MESSAGE,
  findMissingHostedCabangFields,
  latestHostedResultAnnouncement,
  readHostedCategories,
  type HostedCabangRequest,
  type HostedCategoryInput,
} from "@/server/competitions/hosted-cabang-fields";
import {
  deleteHostedCategory,
  insertHostedCategory,
  isHostedCategoryReferenced,
  listCancelledOrConfirmedCabangIds,
  loadHostedCategories,
  replaceGroupLinksOfCabang,
  updateHostedCategoryInPlace,
  type StoredHostedCategory,
} from "@/server/competitions/hosted-cabang-store";
import { getDb, type Database } from "@/server/db/client";
import { competitions } from "@/server/db/schema";
import { assertNoPendingHostCheck } from "@/server/host-trust/host-check-drafts";
import type { DateAndTime } from "@/server/reposts/repost-body-readers";
import { closeInstantOf, latestCategoryClose } from "@/server/reposts/repost-category-fields";
import { moveOpenTeamInvitationsOfCabangToClose } from "@/server/teams/team-invitation-expiry";

export type HostedCategoryResponse = {
  id: string;
  position: number;
  title: string;
  registrationEnd: DateAndTime | null;
  submissionDeadline: DateAndTime | null;
  audience: HostedCategoryInput["audience"];
  mode: HostedCategoryInput["mode"];
  minTeamSize: number | null;
  maxTeamSize: number | null;
  feeState: HostedCategoryInput["feeState"];
  feeWaves: HostedCategoryInput["feeWaves"];
  topics: HostedCategoryInput["topics"];
  description: string | null;
  minimumParticipantEntries: number | null;
  groupLinks: GroupLink[];
  resultAnnouncement: DateAndTime | null;
};

export type HostedCategoriesForEditor = {
  categories: HostedCategoryResponse[];
  locked: boolean;
  minimumLowerableCategoryIds: string[];
};

type KeptCabang = { index: number; stored: StoredHostedCategory; requested: HostedCabangRequest };
type AddedCabang = { index: number; requested: HostedCabangRequest };
// The index of a dropped cabang is its place in the stored list, which is the order a read returns.
type DroppedCabang = { index: number; stored: StoredHostedCategory };
type SavePlan = { kept: KeptCabang[]; added: AddedCabang[]; dropped: DroppedCabang[] };

type SaveContext = {
  tx: Database;
  actorUserId: string;
  competition: CompetitionRow;
  now: Date;
};

const COMPETITION_FIELD_TO_CABANG_FIELD = new Map([
  ["registrationEndAt", "registrationEnd"],
  ["resultAnnouncementAt", "resultAnnouncement"],
  ["eventEndAt", "submissionDeadline"],
]);

const cabangKeyOf = (index: number, competitionField: string): string =>
  categoryFieldKey(
    index,
    COMPETITION_FIELD_TO_CABANG_FIELD.get(competitionField) ?? competitionField,
  );

const categoryNotFoundError = (index: number): CompetitionError =>
  new CompetitionError("competition_category_not_found", 404, CATEGORY_NOT_FOUND_MESSAGE, {
    fields: [categoryFieldKey(index, "id")],
  });

const changedDuringEditError = (): CompetitionError =>
  new CompetitionError(
    "competition_changed_during_edit",
    409,
    COMPETITION_CHANGED_DURING_EDIT_REASON,
  );

const instantOf = (value: DateAndTime | null): Date | null =>
  value === null ? null : closeInstantOf(value);

const timeOf = (value: Date | null): number | null => (value === null ? null : value.getTime());

const sameInstant = (left: DateAndTime | null, right: DateAndTime | null): boolean =>
  timeOf(instantOf(left)) === timeOf(instantOf(right));

const sameList = (left: readonly unknown[], right: readonly unknown[]): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

const groupLinkValuesOf = (links: readonly GroupLink[]): unknown[] =>
  links.map((link) => [link.url, link.description]);

const wavesOf = (category: HostedCategoryInput): unknown[] =>
  category.feeWaves.map((wave) => [wave.amount, wave.endsOn]);

const sameFee = (left: HostedCategoryInput, right: HostedCategoryInput): boolean =>
  left.feeState === right.feeState && sameList(wavesOf(left), wavesOf(right));

const toCategoryResponse = (category: StoredHostedCategory): HostedCategoryResponse => ({
  id: category.id,
  position: category.position,
  title: category.title,
  registrationEnd: category.registrationEnd,
  submissionDeadline: category.submissionDeadline,
  audience: category.audience,
  mode: category.mode,
  minTeamSize: category.minTeamSize,
  maxTeamSize: category.maxTeamSize,
  feeState: category.feeState,
  feeWaves: category.feeWaves,
  topics: category.topics,
  description: category.description,
  minimumParticipantEntries: category.minimumParticipantEntries,
  groupLinks: category.groupLinks,
  resultAnnouncement: category.resultAnnouncement,
});

const lowerableMinimumCategoryIds = (
  categories: readonly StoredHostedCategory[],
  cancelledOrConfirmedIds: ReadonlySet<string>,
  at: Date,
): string[] =>
  categories
    .filter((category) =>
      isMinimumOpenToLowering(
        {
          closeAt: instantOf(category.registrationEnd),
          isCancelledOrConfirmed: cancelledOrConfirmedIds.has(category.id),
        },
        at,
      ),
    )
    .map((category) => category.id);

/**
 * Owner and staff read of the cabang list. The list is locked once the competition is not a draft.
 * The ids of the cabang whose minimum can still be lowered are listed for a published competition.
 */
export const getHostedCategoriesForEditor = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<HostedCategoriesForEditor> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  const categories = await loadHostedCategories(db, competition.id);
  const minimumLowerableCategoryIds =
    competition.status === "published"
      ? lowerableMinimumCategoryIds(
          categories,
          await listCancelledOrConfirmedCabangIds(db, competition.id),
          new Date(),
        )
      : [];
  return {
    categories: categories.map(toCategoryResponse),
    locked: competition.status !== "draft",
    minimumLowerableCategoryIds,
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const duplicateCabangIdError = (index: number): CompetitionError =>
  new CompetitionError("competition_invalid_value", 400, "Cabang yang sama dikirim dua kali.", {
    fields: [categoryFieldKey(index, "id")],
  });

const buildSavePlan = (
  stored: readonly StoredHostedCategory[],
  requested: readonly HostedCabangRequest[],
): SavePlan => {
  const storedById = new Map(stored.map((category) => [category.id, category]));
  const kept: KeptCabang[] = [];
  const added: AddedCabang[] = [];
  const seenIds = new Set<string>();
  requested.forEach((category, index) => {
    if (category.id === null) {
      added.push({ index, requested: category });
      return;
    }
    if (seenIds.has(category.id)) throw duplicateCabangIdError(index);
    seenIds.add(category.id);
    const storedCategory = storedById.get(category.id);
    if (storedCategory === undefined) throw categoryNotFoundError(index);
    kept.push({ index, stored: storedCategory, requested: category });
  });
  const keptIds = new Set(kept.map((entry) => entry.stored.id));
  const dropped = stored.flatMap((category, index) =>
    keptIds.has(category.id) ? [] : [{ index, stored: category }],
  );
  return { kept, added, dropped };
};

// The competition row is updated under the judged status, so a publish that commits between the
// read and this write matches nothing, and the row lock holds every later writer until commit. The
// row that comes back is the one every later check reads.
export const holdCompetitionRow = async (
  tx: Database,
  competitionId: string,
  judgedStatus: CompetitionRow["status"],
): Promise<CompetitionRow> => {
  const [row] = await tx
    .update(competitions)
    .set({ updatedAt: sql`now()` })
    .where(and(eq(competitions.id, competitionId), eq(competitions.status, judgedStatus)))
    .returning(PUBLIC_COMPETITION_COLUMNS);
  if (!row) throw changedDuringEditError();
  return row;
};

const assertPublishedListAndFeesUnchanged = (plan: SavePlan): void => {
  if (plan.added.length > 0 || plan.dropped.length > 0) {
    throw new CompetitionError(
      "competition_categories_locked_after_publish",
      409,
      "Daftar cabang terkunci setelah lomba tayang. Cabang tidak bisa ditambah atau dihapus.",
      { fields: ["categories"] },
    );
  }
  const feeChanged = plan.kept.filter((entry) => !sameFee(entry.stored, entry.requested));
  if (feeChanged.length === 0) return;
  throw new CompetitionError(
    "competition_fee_locked_after_publish",
    409,
    PUBLISH_LOCK_REASONS.feeAmount,
    { fields: feeChanged.map((entry) => categoryFieldKey(entry.index, "feeWaves")) },
  );
};

const assertDroppedCabangUnreferenced = async (
  tx: Database,
  competitionId: string,
  dropped: readonly DroppedCabang[],
): Promise<void> => {
  for (const entry of dropped) {
    const referenced = await isHostedCategoryReferenced(tx, competitionId, entry.stored.id);
    if (!referenced) continue;
    throw new CompetitionError(
      "competition_category_referenced",
      409,
      "Cabang ini sudah punya pendaftar, tim, atau persetujuan biaya, jadi tidak bisa dihapus.",
      { fields: [`categories.${entry.index}`] },
    );
  }
};

// The request keys of every cabang whose price list this save writes: a kept cabang whose fee state
// or ordered waves differ, an added stated cabang and a dropped stated cabang.
const keysOfChangedWaves = (plan: SavePlan): string[] => {
  const kept = plan.kept
    .filter((entry) => !sameFee(entry.stored, entry.requested))
    .map((entry) => categoryFieldKey(entry.index, "feeWaves"));
  const added = plan.added
    .filter((entry) => entry.requested.feeState === "stated")
    .map((entry) => categoryFieldKey(entry.index, "feeWaves"));
  const dropped = plan.dropped
    .filter((entry) => entry.stored.feeState === "stated")
    .map((entry) => categoryFieldKey(entry.index, "feeWaves"));
  return [...kept, ...added, ...dropped];
};

const assertWaveWriteAllowedOnDraft = async (
  context: SaveContext,
  plan: SavePlan,
  requested: readonly HostedCategoryInput[],
  changedWaveKeys: readonly string[],
): Promise<void> => {
  const { tx, competition, now } = context;

  const holdsRegistration = await hasActiveRegistrationsForCompetition(competition.id, tx);
  if (holdsRegistration) {
    throw new CompetitionError(
      "competition_fee_blocked_active_registrations",
      409,
      DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON,
      { fields: [...changedWaveKeys] },
    );
  }

  const chargesAfterSave = requested.some((category) => category.feeState === "stated");
  if (chargesAfterSave) await requireInstitutionCanCharge(competition.institutionId, tx, now);
};

// A refusal of the competition's own date rules names competition fields, so it is re-keyed to the
// cabang the request carried.
const withCabangFields = (error: unknown, index: number): unknown => {
  if (!(error instanceof CompetitionError) || error.details?.fields === undefined) return error;
  return new CompetitionError(error.code, error.httpStatus, error.message, {
    ...error.details,
    fields: error.details.fields.map((field) => cabangKeyOf(index, field)),
  });
};

// An Indonesian editor shows this server message as it is, so the competition rule's English message
// must not leave a cabang save.
const CLOSE_NOT_AFTER_TODAY_MESSAGE = "Tanggal tutup pendaftaran harus setelah hari ini.";

const assertCloseIsAfterToday = (close: Date | null): void => {
  try {
    validateRegistrationEndInFuture(close);
  } catch (error) {
    if (!(error instanceof CompetitionError)) throw error;
    throw new CompetitionError(error.code, error.httpStatus, CLOSE_NOT_AFTER_TODAY_MESSAGE, {
      ...error.details,
      reason: "close_not_after_today",
    });
  }
};

const assertSubmissionDeadlineInsideEvent = (
  category: HostedCategoryInput,
  competition: CompetitionRow,
  index: number,
): void => {
  const deadline = instantOf(category.submissionDeadline);
  if (deadline === null) return;
  const startsBeforeEvent =
    competition.eventStartAt !== null && deadline.getTime() <= competition.eventStartAt.getTime();
  const endsAfterEvent =
    competition.eventEndAt !== null && deadline.getTime() > competition.eventEndAt.getTime();
  if (!startsBeforeEvent && !endsAfterEvent) return;
  throw new CompetitionError(
    "competition_invalid_value",
    400,
    "Batas pengumpulan karya harus setelah lomba dimulai dan paling lambat saat lomba berakhir.",
    { fields: [categoryFieldKey(index, "submissionDeadline")], reason: "submission_outside_event" },
  );
};

const assertCabangDatesAndMinimum = (
  category: HostedCategoryInput,
  stored: StoredHostedCategory | null,
  competition: CompetitionRow,
  index: number,
): void => {
  assertSubmissionDeadlineInsideEvent(category, competition, index);
  const close = instantOf(category.registrationEnd);
  const closeChanged =
    stored === null || !sameInstant(stored.registrationEnd, category.registrationEnd);
  try {
    if (closeChanged) assertCloseIsAfterToday(close);
    assertCompetitionTimelineChronological({
      registrationStartAt: competition.registrationStartAt,
      registrationEndAt: close,
      eventStartAt: competition.eventStartAt,
      eventEndAt: competition.eventEndAt,
      resultAnnouncementAt: instantOf(category.resultAnnouncement),
    });
    validateMinimumParticipation({
      minimumParticipantEntries: category.minimumParticipantEntries,
      registrationEndAt: close,
      eventStartAt: competition.eventStartAt,
    });
  } catch (error) {
    throw withCabangFields(error, index);
  }
};

// The names a removed host is held to on a published save. Of them, title and description reach the
// edit notice here, and the group links reach it through groupLinkAddressesChanged.
const changedPublicFieldNames = (
  stored: StoredHostedCategory,
  requested: HostedCabangRequest,
): string[] => {
  const changed: string[] = [];
  if (stored.title !== requested.title) changed.push("title");
  if (stored.description !== requested.description) changed.push("description");
  if (!sameInstant(stored.registrationEnd, requested.registrationEnd)) {
    changed.push("registrationEndAt");
  }
  // The submission deadline is judged as the event end, as classifyPublishedCabangEdit judges it.
  if (!sameInstant(stored.submissionDeadline, requested.submissionDeadline)) {
    changed.push("eventEndAt");
  }
  if (!sameInstant(stored.resultAnnouncement, requested.resultAnnouncement)) {
    changed.push("resultAnnouncementAt");
  }
  if (stored.minTeamSize !== requested.minTeamSize) changed.push("minTeamSize");
  if (stored.maxTeamSize !== requested.maxTeamSize) changed.push("maxTeamSize");
  if (stored.minimumParticipantEntries !== requested.minimumParticipantEntries) {
    changed.push("minimumParticipantEntries");
  }
  if (!sameList(stored.topics, requested.topics)) changed.push("topics");
  if (!sameList(stored.audience, requested.audience)) changed.push("audience");
  if (
    requested.groupLinks !== null &&
    !sameList(groupLinkValuesOf(stored.groupLinks), groupLinkValuesOf(requested.groupLinks))
  ) {
    changed.push(GROUP_LINKS_FIELD);
  }
  return changed;
};

// The cabang minimum has its own rule, assertMinimumOnlyLoweredBeforeClose.
const CABANG_IMMUTABLE_AFTER_PUBLISH = IMMUTABLE_AFTER_PUBLISH.filter(
  (field) => field !== "minimumParticipantEntries",
);

const assertImmutableFieldsUnchanged = (
  stored: StoredHostedCategory,
  requested: HostedCategoryInput,
  index: number,
): void => {
  const storedValues: Record<string, unknown> = { ...stored };
  const requestedValues: Record<string, unknown> = { ...requested };
  const changed = CABANG_IMMUTABLE_AFTER_PUBLISH.filter(
    (field) => storedValues[field] !== requestedValues[field],
  );
  if (changed.length === 0) return;
  throw new CompetitionError(
    "competition_field_immutable",
    422,
    `Cannot modify immutable field(s) on a published competition: ${changed.join(", ")}`,
    { fields: changed.map((field) => categoryFieldKey(index, field)) },
  );
};

const classifiableOfCabang = (
  base: ClassifiableCompetition,
  category: HostedCategoryInput,
): ClassifiableCompetition => ({
  ...base,
  mode: category.mode,
  minTeamSize: category.minTeamSize,
  maxTeamSize: category.maxTeamSize,
  registrationEndAt: instantOf(category.registrationEnd),
  eventEndAt: instantOf(category.submissionDeadline),
  resultAnnouncementAt: instantOf(category.resultAnnouncement),
});

// Judges one cabang edit with the classifier a competition edit uses. The submission deadline stands
// in for the event end, so it follows the event end rule. The snapshot is read with the
// participation lock held, so a proof committed while this save waited for the lock is seen.
const classifyPublishedCabangEdit = async (
  context: SaveContext,
  pricing: CompetitionPricing,
  entry: KeptCabang,
) => {
  const { tx, competition } = context;
  const snapshot = await loadEditClassificationSnapshot(
    competition.id,
    competition.dateCheckRequiredAt,
    tx,
    entry.stored.id,
  );
  const base = toClassifiable(competition, pricing);
  return classifyCompetitionEdit(
    classifiableOfCabang(base, entry.stored),
    classifiableOfCabang(base, entry.requested),
    snapshot,
  );
};

const assertEditNotBlocked = (
  classification: { blocked: string[]; waitsForTransferReview: string[] },
  index: number,
): void => {
  const { blocked, waitsForTransferReview } = classification;
  if (blocked.length > 0) {
    const fields = blocked.map((field) => cabangKeyOf(index, field));
    throw new CompetitionError(
      "competition_post_publish_blocked",
      422,
      `Cannot apply edit: ${blocked.join(", ")} cannot move this way after publish`,
      { fields, blockedFields: fields },
    );
  }
  if (waitsForTransferReview.length === 0) return;
  throw new CompetitionError(
    "competition_close_waits_for_transfer_review",
    409,
    CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
    { fields: waitsForTransferReview.map((field) => cabangKeyOf(index, field)) },
  );
};

// A field this save empties on a published cabang. A field that was already missing in storage is
// not refused, so a legacy cabang still takes unrelated edits.
const failuresOfNewlyMissingFields = (plan: SavePlan) => {
  const requested = plan.kept.map((entry) => entry.requested);
  const stored = plan.kept.map((entry) => entry.stored);
  const alreadyMissing = new Set(findMissingHostedCabangFields(stored).map((item) => item.field));
  return findMissingHostedCabangFields(requested).filter((item) => !alreadyMissing.has(item.field));
};

const assertNoRequiredFieldCleared = (
  allFailures: ReturnType<typeof failuresOfNewlyMissingFields>,
  keptPosition: number,
  index: number,
): void => {
  const prefix = `categories.${keptPosition}.`;
  const failures = allFailures
    .filter((failure) => failure.field.startsWith(prefix))
    .map((failure) => ({
      ...failure,
      field: failure.field.replace(prefix, `categories.${index}.`),
      message: failure.message.replace(prefix, `categories.${index}.`),
    }));
  if (failures.length === 0) return;
  throw new CompetitionError(
    "competition_publish_validation_failed",
    422,
    `Cannot clear required field(s) on a published competition: ${failures
      .map((failure) => failure.field)
      .join(", ")}`,
    { fields: failures.map((failure) => failure.field), failures },
  );
};

// A cancelled or confirmed cabang was judged against its close, and the database holds its cancel
// and its confirmation at or after that close, so that close no longer moves.
const assertCancelledOrConfirmedCabangKeepsClose = (
  entry: KeptCabang,
  cancelledOrConfirmedIds: ReadonlySet<string>,
): void => {
  if (!cancelledOrConfirmedIds.has(entry.stored.id)) return;
  if (sameInstant(entry.stored.registrationEnd, entry.requested.registrationEnd)) return;
  throw new CompetitionError(
    "competition_category_close_locked",
    409,
    "Tutup pendaftaran cabang ini tidak bisa diubah karena cabang sudah dibatalkan atau terkonfirmasi.",
    { fields: [categoryFieldKey(entry.index, "registrationEnd")] },
  );
};

// A minimum only goes down, and only while its cabang is open for registration. The clock is read
// here, after the participation lock, so a close that passed while the save waited is seen.
const assertMinimumOnlyLoweredBeforeClose = (
  entry: KeptCabang,
  cancelledOrConfirmedIds: ReadonlySet<string>,
): void => {
  const { stored, requested, index } = entry;
  if (stored.minimumParticipantEntries === requested.minimumParticipantEntries) return;
  const isOpen = isMinimumOpenToLowering(
    {
      closeAt: instantOf(stored.registrationEnd),
      isCancelledOrConfirmed: cancelledOrConfirmedIds.has(stored.id),
    },
    new Date(),
  );
  const isLowered = isMinimumLowered(
    stored.minimumParticipantEntries,
    requested.minimumParticipantEntries,
  );
  if (isOpen && isLowered) return;
  throw new CompetitionError(
    "competition_field_immutable",
    422,
    MINIMUM_LOWER_BEFORE_CLOSE_REASON,
    {
      fields: [categoryFieldKey(index, "minimumParticipantEntries")],
      reason: "minimum_only_lowered_before_close",
    },
  );
};

type CabangNotice = { categoryId: string; changedFields: string[] };

// The notice follows the set of addresses: a new order or a new description sends nothing.
const groupLinkAddressesChanged = (entry: KeptCabang): boolean => {
  if (entry.requested.groupLinks === null) return false;
  const storedUrls = new Set(entry.stored.groupLinks.map((link) => link.url));
  const requestedUrls = new Set(entry.requested.groupLinks.map((link) => link.url));
  if (storedUrls.size !== requestedUrls.size) return true;
  return [...requestedUrls].some((url) => !storedUrls.has(url));
};

// A cabang is judged with the competition's own title and description on both sides, so its own
// title and description edits are added here from the comparison that already names them.
const noticeFieldsOfCabang = (entry: KeptCabang, classifierNames: readonly string[]): string[] => {
  const names = [...classifierNames];
  const ownNames = changedPublicFieldNames(entry.stored, entry.requested);
  for (const name of ["title", "description"]) {
    if (ownNames.includes(name) && !names.includes(name)) names.push(name);
  }
  if (
    entry.stored.minimumParticipantEntries !== entry.requested.minimumParticipantEntries &&
    !names.includes("minimumParticipantEntries")
  ) {
    names.push("minimumParticipantEntries");
  }
  if (groupLinkAddressesChanged(entry) && !names.includes(GROUP_LINKS_FIELD)) {
    names.push(GROUP_LINKS_FIELD);
  }
  return names;
};

const judgePublishedEdits = async (
  context: SaveContext,
  plan: SavePlan,
): Promise<CabangNotice[]> => {
  const pricing = await loadCompetitionPricing(context.competition.id, context.tx);
  const cancelledOrConfirmedIds = await listCancelledOrConfirmedCabangIds(
    context.tx,
    context.competition.id,
  );
  const newlyMissing = failuresOfNewlyMissingFields(plan);
  const notices: CabangNotice[] = [];
  for (const [keptPosition, entry] of plan.kept.entries()) {
    const { stored, requested, index } = entry;
    const changedNames = changedPublicFieldNames(stored, requested);
    await assertPublicFieldsUnchangedByRemovedHost(context.actorUserId, changedNames, context.tx);
    assertImmutableFieldsUnchanged(stored, requested, index);
    assertMinimumOnlyLoweredBeforeClose(entry, cancelledOrConfirmedIds);
    assertCancelledOrConfirmedCabangKeepsClose(entry, cancelledOrConfirmedIds);
    const classification = await classifyPublishedCabangEdit(context, pricing, entry);
    assertEditNotBlocked(classification, index);
    assertNoRequiredFieldCleared(newlyMissing, keptPosition, index);
    const changedFields = noticeFieldsOfCabang(entry, classification.notify);
    if (changedFields.length > 0) notices.push({ categoryId: stored.id, changedFields });
  }
  return notices;
};

const lowestFreePosition = (taken: ReadonlySet<number>): number => {
  for (let position = 0; position < MAX_REPOST_CATEGORIES; position += 1) {
    if (!taken.has(position)) return position;
  }
  throw new Error("No free cabang position");
};

// A cabang sent without its link list keeps the links it has.
const writeRequestedGroupLinks = async (
  tx: Database,
  categoryId: string,
  requested: HostedCabangRequest,
): Promise<void> => {
  if (requested.groupLinks === null) return;
  await replaceGroupLinksOfCabang(tx, categoryId, requested.groupLinks);
};

const writeCabangChanges = async (
  tx: Database,
  competitionId: string,
  plan: SavePlan,
  isDraft: boolean,
): Promise<void> => {
  if (isDraft) {
    for (const entry of plan.dropped) {
      await deleteHostedCategory(tx, competitionId, entry.stored.id);
    }
  }
  for (const entry of plan.kept) {
    const rewriteWaves = isDraft && !sameFee(entry.stored, entry.requested);
    await updateHostedCategoryInPlace(
      tx,
      competitionId,
      entry.stored.id,
      entry.requested,
      entry.stored.position,
      rewriteWaves,
    );
    await writeRequestedGroupLinks(tx, entry.stored.id, entry.requested);
  }
  const takenPositions = new Set(plan.kept.map((entry) => entry.stored.position));
  for (const entry of plan.added) {
    const position = lowestFreePosition(takenPositions);
    takenPositions.add(position);
    const categoryId = await insertHostedCategory(tx, competitionId, entry.requested, position);
    await writeRequestedGroupLinks(tx, categoryId, entry.requested);
  }
};

// The competition's close and result date are the latest of its cabang, read back from what was
// written. competitions.registration_end_has_time stays NULL on a hosted competition.
const syncCompetitionWithLatestCabang = async (context: SaveContext): Promise<void> => {
  const { tx, competition } = context;
  const saved = await loadHostedCategories(tx, competition.id);
  const latestClose = latestCategoryClose(saved)?.at ?? null;
  const [row] = await tx
    .update(competitions)
    .set({
      registrationEndAt: latestClose,
      resultAnnouncementAt: latestHostedResultAnnouncement(saved),
      updatedAt: sql`now()`,
    })
    .where(and(eq(competitions.id, competition.id), eq(competitions.status, competition.status)))
    .returning({ id: competitions.id });
  if (!row) throw changedDuringEditError();
};

const moveOpenTeamInvitationsOfMovedCabang = async (
  tx: Database,
  competitionId: string,
  plan: SavePlan,
  now: Date,
): Promise<void> => {
  for (const entry of plan.kept) {
    const requestedClose = instantOf(entry.requested.registrationEnd);
    if (requestedClose === null) continue;
    const storedClose = instantOf(entry.stored.registrationEnd);
    if (timeOf(requestedClose) === timeOf(storedClose)) continue;
    await moveOpenTeamInvitationsOfCabangToClose(
      tx,
      competitionId,
      entry.stored.id,
      requestedClose,
      now,
    );
  }
};

const movesACabangClose = (plan: SavePlan): boolean =>
  plan.kept.some(
    (entry) => !sameInstant(entry.stored.registrationEnd, entry.requested.registrationEnd),
  );

const saveInTransaction = async (
  context: SaveContext,
  requested: readonly HostedCabangRequest[],
): Promise<SavePlan> => {
  const { tx, competition } = context;
  const isDraft = competition.status === "draft";
  const stored = await loadHostedCategories(tx, competition.id);
  const plan = buildSavePlan(stored, requested);

  const notices: CabangNotice[] = [];
  if (isDraft) {
    await assertDroppedCabangUnreferenced(tx, competition.id, plan.dropped);
  } else {
    assertPublishedListAndFeesUnchanged(plan);
    notices.push(...(await judgePublishedEdits(context, plan)));
  }

  const changedWaveKeys = keysOfChangedWaves(plan);
  if (isDraft && changedWaveKeys.length > 0) {
    await assertWaveWriteAllowedOnDraft(context, plan, requested, changedWaveKeys);
  }

  for (const entry of plan.kept) {
    assertCabangDatesAndMinimum(entry.requested, entry.stored, competition, entry.index);
  }
  for (const entry of plan.added) {
    assertCabangDatesAndMinimum(entry.requested, null, competition, entry.index);
  }

  await writeCabangChanges(tx, competition.id, plan, isDraft);
  await syncCompetitionWithLatestCabang(context);
  await moveOpenTeamInvitationsOfMovedCabang(tx, competition.id, plan, context.now);
  for (const notice of notices) {
    await recordCabangEditNotices(
      tx,
      {
        competitionId: competition.id,
        categoryId: notice.categoryId,
        changedFields: notice.changedFields,
      },
      context.now,
    );
  }

  return plan;
};

const requestSearchSyncOfEditedCabang = (competitionId: string): void => {
  finishAfterResponse(
    enqueueCompetitionSearchSync({ competitionId, action: "upsert" }).catch((error) => {
      logger.error("competition.search-sync.enqueue-failed", {
        competitionId,
        action: "upsert",
        error: error instanceof Error ? error.message : String(error),
      });
    }),
  );
};

const OUTDATED_EDITOR_LINK_KEY = "groupLink";

const OUTDATED_EDITOR_MESSAGE =
  "Halaman editor ini memakai versi lama. Muat ulang halaman, lalu simpan lagi.";

// An editor page loaded before the group links became a list still sends the single link key, and
// a save from it would drop what the organiser typed there, so it is refused before anything is
// written.
const assertNoCabangFromOutdatedEditor = (rawCategories: readonly unknown[]): void => {
  const index = rawCategories.findIndex((raw) => isRecord(raw) && OUTDATED_EDITOR_LINK_KEY in raw);
  if (index === -1) return;
  throw new CompetitionError("competition_invalid_value", 400, OUTDATED_EDITOR_MESSAGE, {
    fields: [categoryFieldKey(index, "groupLinks")],
  });
};

/**
 * Saves the whole cabang list of a hosted competition. Each cabang is updated in place by its id.
 * A draft adds and drops cabang, a published competition keeps its list and its price lists and
 * edits each cabang by today's competition rules. The competition's close and result date follow the
 * latest cabang, written in the same transaction. A published save that moves a cabang close of a
 * paid competition queues the scheduled notices of the coming fee rules after it commits.
 */
export const setHostedCategoriesForEditor = async (
  actorUserId: string,
  competitionId: string,
  payload: unknown,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<HostedCategoriesForEditor> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  assertCompetitionIsHosted(competition, competitionNotHostedError);
  if (!isRecord(payload)) {
    throw new CompetitionError(
      "competition_invalid_payload",
      400,
      "Request body must be a JSON object",
    );
  }
  const publishedCabang =
    competition.status === "published" ? await loadHostedCategories(db, competition.id) : undefined;
  const requested = readHostedCategories(payload.categories, publishedCabang);
  assertNoCabangFromOutdatedEditor(payload.categories as unknown[]);

  if (competition.status !== "draft" && competition.status !== "published") {
    throw new CompetitionError(
      "competition_not_draft",
      409,
      `Cannot edit fields on a ${competition.status} competition.`,
    );
  }

  const partSave: CompetitionPartSave = {
    competitionId: competition.id,
    part: "cabang",
    scopeId: competition.id,
    actorUserId,
    seenEditedAt: readSeenEditedAt(payload),
  };

  const saved = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competition.id);
    return saveUnlessColleagueChangedPart(tx, partSave, async () => {
      await assertNoPendingHostCheck(tx, competition.id);
      await assertCompetitionNotFrozen(tx, competition.id, competitionFrozenError);
      await assertPublishedHostedHasContact(tx, competition);
      const heldCompetition = await holdCompetitionRow(tx, competition.id, competition.status);
      const context: SaveContext = {
        tx,
        actorUserId,
        competition: heldCompetition,
        now,
      };
      const categoriesBefore = await loadHostedCategories(tx, competition.id);
      const plan = await saveInTransaction(context, requested);
      const categoriesAfter = await loadHostedCategories(tx, competition.id);
      return {
        result: { status: heldCompetition.status, movedAClose: movesACabangClose(plan) },
        changedThePart: JSON.stringify(categoriesBefore) !== JSON.stringify(categoriesAfter),
      };
    });
  });

  if (saved.status === "published") requestSearchSyncOfEditedCabang(competition.id);

  if (saved.status === "published" && saved.movedAClose && hasPaidCabang(requested)) {
    await queueFeeRuleNoticesAfterLombaChange(competition.institutionId, competition.id, now, db);
  }

  return getHostedCategoriesForEditor(actorUserId, competition.id, db);
};
