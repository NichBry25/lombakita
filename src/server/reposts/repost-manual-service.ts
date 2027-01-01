import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-manual-service");

import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { eventDatesStageOf } from "@/lib/reposts/repost-field-labels";
import {
  SOURCE_FIELDS_LOCKED_BY_CLAIM,
  SOURCE_FIELDS_LOCKED_BY_CLAIM_MESSAGE,
} from "@/lib/reposts/repost-source-fields";
import { POSTER_TAKEDOWN_REASON } from "@/lib/reposts/repost-takedown-reasons";
import { getDb, type Database } from "@/server/db/client";
import {
  competitions,
  institutionMemberships,
  institutions,
  competitionContacts,
  repostTakedownRequests,
} from "@/server/db/schema";
import { isPublishTrustSatisfied } from "@/server/host-trust/publish-trust";
import type { RepostEditor } from "@/server/reposts/repost-access";
import { viewRepostCabang } from "@/server/reposts/repost-cabang-view";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import {
  loadRepostCategories,
  removeRegistrationContacts,
} from "@/server/reposts/repost-category-store";
import { RepostError, invalidRepostValue, withRefusalReason } from "@/server/reposts/repost-error";
import { buildRepostPatch, type RepostInput, type RepostRow } from "@/server/reposts/repost-fields";
import { loadRepostGuidebooks } from "@/server/reposts/repost-guidebook-list";
import {
  deleteGuidebookObjectsAfterCommit,
  listGuidebookFilesOfRepost,
  removeEveryGuidebookFile,
} from "@/server/reposts/repost-guidebook-store";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { isPersonLink } from "@/server/reposts/repost-person-link";
import { loadRepostStages, type RepostStageInput } from "@/server/reposts/repost-stages";
import { listCompetitionImages } from "@/server/competitions/competition-image-service";
import {
  areSourceFieldsLockedByClaim,
  assertAccountMayActOnReposts,
  fieldLockedError,
  isLockedByContactRemoval,
  MANUAL_REPOST_AUDIT_ACTIONS,
  runManualRepostMutation,
  writeManualAuditRow,
} from "@/server/reposts/repost-manual-mutation";
import {
  assertRepostNotTakenDown,
  withDatabaseRefusalsMapped,
  type TransactionClient,
} from "@/server/reposts/repost-staff-mutation";
import type { StaffRepostListItem } from "@/server/reposts/repost-staff-list-query";
import {
  assertEditorMayEditRepost,
  loadHouseWorkspaceId,
  loadRepost,
} from "@/server/reposts/repost-store";
import { hasOpenWholeListingRequest } from "@/server/reposts/repost-takedown-kind";
import {
  changedLombaFields,
  createDraftWithFreeSlug,
  findFreeDraftAddressIn,
  isSlugCollision,
  loadRepostContacts,
  publishRepostDraft,
  withStoredInstructionsKept,
  writeRepostInput,
  type RepostEditDetail,
} from "@/server/reposts/repost-write-steps";

const ONLY_REMOVES_REPOST = { onlyRemovesRepost: true } as const;

const ORGANIZER_NAME_FIELD = "organizerDisplayName";

const staffOnlyFieldsError = (fields: string[]): RepostError =>
  withRefusalReason(fieldLockedError(fields), { reason: "field_staff_only" });

export type PostAsWorkspace = { institutionId: string; displayName: string };

export type ManualRepostListItem = StaffRepostListItem & {
  isHouseWorkspace: boolean;
  takenDownReason: string | null;
};

export type ManualRepostDetail = RepostEditDetail & {
  workspaceDisplayName: string;
  isHouseWorkspace: boolean;
  sourceFieldsLocked: boolean;
  isWorkspaceSuspended: boolean;
};

const postAsRefusedError = (): RepostError =>
  new RepostError(
    "repost_post_as_refused",
    403,
    "Anda tidak bisa memposting atas nama institusi ini.",
  );

/** The workspaces the poster may post as: active owner or staff, not suspended, and trusted to publish. */
export const listPostAsWorkspaces = async (
  posterUserId: string,
  db: Database = getDb(),
): Promise<PostAsWorkspace[]> => {
  const memberOf = await db
    .select({ institutionId: institutions.id, displayName: institutions.displayName })
    .from(institutionMemberships)
    .innerJoin(institutions, eq(institutions.id, institutionMemberships.institutionId))
    .where(
      and(
        eq(institutionMemberships.userId, posterUserId),
        eq(institutionMemberships.status, "active"),
        inArray(institutionMemberships.membershipRole, ["institution_owner", "institution_staff"]),
        eq(institutions.isHouseWorkspace, false),
        isNull(institutions.suspendedAt),
      ),
    )
    .orderBy(asc(institutions.displayName));

  const trusted: PostAsWorkspace[] = [];
  for (const workspace of memberOf) {
    if (await isPublishTrustSatisfied(posterUserId, workspace.institutionId, db)) {
      trusted.push(workspace);
    }
  }
  return trusted;
};

type DraftTarget = { institutionId: string; lockedOrganizerName: string | null };

const resolveDraftTarget = async (
  posterUserId: string,
  postAsInstitutionId: string | null,
  db: Database,
): Promise<DraftTarget> => {
  if (postAsInstitutionId === null) {
    return { institutionId: await loadHouseWorkspaceId(db), lockedOrganizerName: null };
  }
  const workspaces = await listPostAsWorkspaces(posterUserId, db);
  const chosen = workspaces.find((workspace) => workspace.institutionId === postAsInstitutionId);
  if (!chosen) throw postAsRefusedError();
  return { institutionId: chosen.institutionId, lockedOrganizerName: chosen.displayName };
};

const assertOrganizerNameMatchesWorkspace = (input: RepostInput, workspaceName: string): void => {
  const given = input.organizerDisplayName;
  if (given === undefined || given === null || given === "") return;
  if (given !== workspaceName) throw staffOnlyFieldsError([ORGANIZER_NAME_FIELD]);
};

const insertEmptyManualDraft = async (
  tx: TransactionClient,
  posterUserId: string,
  institutionId: string,
  slug: string,
  title: string,
  now: Date,
): Promise<RepostRow> => {
  const [row] = await tx
    .insert(competitions)
    .values({
      institutionId,
      createdByUserId: posterUserId,
      channel: "manual_repost",
      status: "draft",
      slug,
      title,
      sourceTakenOn: formatWibDateStamp(now),
    })
    .returning();
  if (!row) throw new Error("Failed to create the repost draft");
  return row;
};

/**
 * Creates a manual repost draft and saves the given fields on it. Without a workspace it goes into
 * the house workspace. With one, the organiser name is the workspace's own name.
 */
export const createManualRepostDraft = async (
  poster: RepostEditor,
  input: RepostInput,
  postAsInstitutionId: string | null,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<RepostRow> => {
  await assertAccountMayActOnReposts(poster.userId, db);
  const target = await resolveDraftTarget(poster.userId, postAsInstitutionId, db);
  let savedInput = input;
  if (target.lockedOrganizerName !== null) {
    assertOrganizerNameMatchesWorkspace(input, target.lockedOrganizerName);
    savedInput = { ...input, organizerDisplayName: target.lockedOrganizerName };
  }

  return createDraftWithFreeSlug(input.title ?? "", target.institutionId, db, (slug) =>
    withDatabaseRefusalsMapped(() =>
      db.transaction(async (tx) => {
        const empty = await insertEmptyManualDraft(
          tx,
          poster.userId,
          target.institutionId,
          slug,
          input.title ?? "",
          now,
        );
        const { saved } = await writeRepostInput(tx, empty, savedInput);
        await writeManualAuditRow(
          { tx, poster, repost: saved },
          MANUAL_REPOST_AUDIT_ACTIONS.created,
          { fields: Object.keys(savedInput) },
        );
        return saved;
      }),
    ),
  );
};

const isHouseWorkspaceId = async (db: Pick<Database, "select">, institutionId: string) => {
  const [row] = await db
    .select({ isHouseWorkspace: institutions.isHouseWorkspace })
    .from(institutions)
    .where(eq(institutions.id, institutionId))
    .limit(1);
  return row?.isHouseWorkspace === true;
};

const assertOrganizerNameNotChangedInWorkspace = (
  changedFields: readonly string[],
  isHouseWorkspace: boolean,
): void => {
  if (isHouseWorkspace || !changedFields.includes(ORGANIZER_NAME_FIELD)) return;
  throw staffOnlyFieldsError([ORGANIZER_NAME_FIELD]);
};

const assertSourceFieldsNotChangedUnderClaim = async (
  tx: TransactionClient,
  repost: RepostRow,
  changedFields: readonly string[],
): Promise<void> => {
  const changedSourceFields = changedFields.filter((field) =>
    SOURCE_FIELDS_LOCKED_BY_CLAIM.includes(field),
  );
  if (changedSourceFields.length === 0) return;
  if (!(await areSourceFieldsLockedByClaim(tx, repost))) return;
  throw withRefusalReason(
    fieldLockedError(changedSourceFields, SOURCE_FIELDS_LOCKED_BY_CLAIM_MESSAGE),
    { reason: "field_locked_by_claim" },
  );
};

const sameJson = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

// The values of a cabang that staff alone may change once they removed the poster's own contact,
// each with the name a refusal gives it.
const CABANG_VALUES_LOCKED_BY_CONTACT_REMOVAL = [
  { value: "description", lockedName: "categoryDescriptions" },
  { value: "prizes", lockedName: "categoryPrizes" },
  { value: "registrationInstructions", lockedName: "categoryRegistrationInstructions" },
  { value: "locationCity", lockedName: "categoryPlaces" },
] as const;

type CabangAroundSave = { before: RepostCabangInput[]; after: RepostCabangInput[] };

// The cabang as stored and as the save would leave them, each with every value of its own. A save
// that sends no cabang changes none, so it reads as two empty lists.
const viewCabangAroundSave = async (
  tx: TransactionClient,
  repost: RepostRow,
  input: RepostInput,
): Promise<CabangAroundSave> => {
  if (input.categories === undefined) return { before: [], after: [] };
  const stored = await loadRepostCategories(tx, repost.id);
  const before = viewRepostCabang(repost, stored);
  const sent = withStoredInstructionsKept(input, stored).categories ?? [];
  // The save leaves the values on the cabang it sends, so those are read as sent.
  const rowLeftBySave = { ...repost, cabangFieldsMovedAt: new Date() };
  const after = viewRepostCabang(rowLeftBySave, sent);
  return { before, after };
};

const TEXTS_OF_SEVERAL_LINES: readonly (keyof RepostCabangInput)[] = [
  "description",
  "registrationInstructions",
];

// A stored text may begin or end in spaces or line breaks that the reader of a save cuts off, so the
// ends of a text of several lines are no change.
const comparableCabangValue = (
  cabang: RepostCabangInput,
  value: keyof RepostCabangInput,
): unknown => {
  const held = cabang[value] ?? null;
  if (!TEXTS_OF_SEVERAL_LINES.includes(value) || typeof held !== "string") return held;
  return held.trim();
};

const isCabangValueChanged = (
  { before, after }: CabangAroundSave,
  value: keyof RepostCabangInput,
): boolean => {
  const valuesBefore = before.map((cabang) => comparableCabangValue(cabang, value));
  const valuesAfter = after.map((cabang) => comparableCabangValue(cabang, value));
  return !sameJson(valuesBefore, valuesAfter);
};

const feeWaveNamesOf = (cabang: readonly RepostCabangInput[]): string[][] =>
  cabang.map(({ feeWaves }) => feeWaves.flatMap(({ name }) => (name ? [name] : [])));

// The names of the prices alone, so a price without a name may still be added or changed.
const areFeeWaveNamesChanged = ({ before, after }: CabangAroundSave): boolean =>
  !sameJson(feeWaveNamesOf(before), feeWaveNamesOf(after));

// The poster keeps a chat or profile link a cabang already holds and adds no other.
const addsPersonLink = ({ before, after }: CabangAroundSave): boolean => {
  const heldKeys = new Set(before.map((cabang) => repostLinkKey(cabang.registrationUrl ?? "")));
  return after.some(({ registrationUrl }) => {
    if (!registrationUrl || !isPersonLink(registrationUrl)) return false;
    return !heldKeys.has(repostLinkKey(registrationUrl));
  });
};

const findCabangValuesChangedBySave = (cabang: CabangAroundSave): string[] => {
  const changed = CABANG_VALUES_LOCKED_BY_CONTACT_REMOVAL.filter(({ value }) =>
    isCabangValueChanged(cabang, value),
  );
  const lockedNames: string[] = changed.map(({ lockedName }) => lockedName);
  if (areFeeWaveNamesChanged(cabang)) lockedNames.push("categoryFeeWaveNames");
  if (addsPersonLink(cabang)) lockedNames.push("categoryRegistrationUrls");
  return lockedNames;
};

const isGuidebookChangedBySave = async (
  tx: TransactionClient,
  repost: RepostRow,
  input: RepostInput,
): Promise<boolean> => {
  if (input.guidebooks === undefined) return false;
  const stored = await loadRepostGuidebooks(tx, repost.id);
  return !sameJson(stored, input.guidebooks);
};

const stageTitlesOf = (stages: RepostStageInput[]): string[] => stages.map(({ title }) => title);

// True when the stages keep their titles and order and gain one row at the end, named as the row of
// the event dates, while every stored cabang holds event dates and the save sends them empty. The
// days of the stages are free.
const movesEventDatesToStage = (
  stored: RepostStageInput[],
  sent: RepostStageInput[],
  { before, after }: CabangAroundSave,
): boolean => {
  if (before.length === 0 || after.length === 0) return false;
  if (sent.length !== stored.length + 1) return false;
  const keptRows = sent.slice(0, -1);
  if (!sameJson(stageTitlesOf(stored), stageTitlesOf(keptRows))) return false;
  const addedTitle = sent[sent.length - 1]?.title;
  const everyStoredCabangHoldsIt = before.every(({ eventStartDate, eventEndDate }) => {
    const rowOfDates = eventDatesStageOf(eventStartDate ?? null, eventEndDate ?? null);
    return rowOfDates !== null && rowOfDates.title === addedTitle;
  });
  const sendsDatesEmpty = after.every(
    ({ eventStartDate, eventEndDate }) => !eventStartDate && !eventEndDate,
  );
  return everyStoredCabangHoldsIt && sendsDatesEmpty;
};

// The titles of the stages alone, in their order, so a date may still be moved.
const areStagesChangedBySave = async (
  tx: TransactionClient,
  repost: RepostRow,
  input: RepostInput,
  cabang: CabangAroundSave,
): Promise<boolean> => {
  if (input.stages === undefined) return false;
  const stored = await loadRepostStages(tx, repost.id);
  if (movesEventDatesToStage(stored, input.stages, cabang)) return false;
  return !sameJson(stageTitlesOf(stored), stageTitlesOf(input.stages));
};

// The fields of a save that differ from what is stored among those staff alone may change once they
// removed the poster's own contact. A save that sends back the stored values changes none.
const findFieldsChangedAgainstContactRemoval = async (
  tx: TransactionClient,
  repost: RepostRow,
  input: RepostInput,
): Promise<string[]> => {
  const changed: string[] = [];
  if (input.contacts !== undefined) {
    const storedContacts = await loadRepostContacts(tx, repost.id);
    if (!sameJson(storedContacts, input.contacts)) changed.push("contacts");
  }
  const cabang = await viewCabangAroundSave(tx, repost, input);
  const changedCabangValues = findCabangValuesChangedBySave(cabang);
  const changesGuidebooks = await isGuidebookChangedBySave(tx, repost, input);
  const changedGuidebooks = changesGuidebooks ? ["guidebooks"] : [];
  const changesStages = await areStagesChangedBySave(tx, repost, input, cabang);
  const changedStages = changesStages ? ["stages"] : [];
  return [...changed, ...changedCabangValues, ...changedGuidebooks, ...changedStages];
};

const assertSaveKeepsWhatStaffRemoved = async (
  tx: TransactionClient,
  repost: RepostRow,
  input: RepostInput,
): Promise<void> => {
  if (!(await isLockedByContactRemoval(tx, repost.id))) return;
  const locked = await findFieldsChangedAgainstContactRemoval(tx, repost, input);
  if (locked.length > 0) throw staffOnlyFieldsError(locked);
};

const postAsFixedError = (): RepostError =>
  invalidRepostValue("postAsInstitutionId", REPOST_VALUE_WORDS.id.fixed.post_as_fixed, {
    reason: "post_as_fixed",
  });

const addressJustTakenError = (): RepostError =>
  invalidRepostValue("postAsInstitutionId", REPOST_VALUE_WORDS.id.fixed.address_just_taken, {
    reason: "address_just_taken",
  });

/**
 * Moves a draft to the institution its poster now posts as, or back to the house workspace, under a
 * free address there. A posted-as workspace names the organiser. Only the draft's own poster moves
 * it, and a published repost stays where it was published.
 */
const moveDraftToPostAsTarget = async (
  tx: TransactionClient,
  poster: RepostEditor,
  repost: RepostRow,
  target: DraftTarget,
): Promise<RepostRow> => {
  if (target.institutionId === repost.institutionId) return repost;
  if (repost.status !== "draft") {
    throw postAsFixedError();
  }
  if (repost.createdByUserId !== poster.userId) throw postAsRefusedError();
  const slug = await findFreeDraftAddressIn(tx, repost, target.institutionId);
  let moved: RepostRow | undefined;
  try {
    [moved] = await tx
      .update(competitions)
      .set({
        institutionId: target.institutionId,
        slug,
        organizerDisplayName: target.lockedOrganizerName ?? repost.organizerDisplayName,
      })
      .where(and(eq(competitions.id, repost.id), eq(competitions.status, "draft")))
      .returning();
  } catch (error) {
    // Another draft took the same free address at the same moment.
    if (isSlugCollision(error)) throw addressJustTakenError();
    throw error;
  }
  if (!moved) throw postAsFixedError();
  return moved;
};

// A choice that names where the draft already is moves nothing, so it needs no trust check: a
// poster whose trust there lapsed can still save the draft's other fields.
const choosesCurrentInstitution = async (
  tx: TransactionClient,
  repost: RepostRow,
  postAsInstitutionId: string | null,
): Promise<boolean> =>
  postAsInstitutionId === null
    ? isHouseWorkspaceId(tx, repost.institutionId)
    : postAsInstitutionId === repost.institutionId;

/**
 * Saves fields of a draft or a published repost. The source facts stay as they were while a claim
 * stands. A `postAsInstitutionId` that is not undefined moves a draft first: null is the house
 * workspace, a string the workspace to post as. A guidebook file the new cabang list drops is
 * deleted from storage once the save has committed.
 * The caller asks for the search update after this returns.
 */
export const updateManualRepost = async (
  poster: RepostEditor,
  competitionId: string,
  input: RepostInput,
  db: Database = getDb(),
  postAsInstitutionId?: string | null,
): Promise<RepostRow> => {
  const outcome = await runManualRepostMutation(poster, competitionId, db, async (mutation) => {
    const { tx } = mutation;
    assertRepostNotTakenDown(mutation.repost);
    const staysPut =
      postAsInstitutionId === undefined ||
      (await choosesCurrentInstitution(tx, mutation.repost, postAsInstitutionId));
    const repost = staysPut
      ? mutation.repost
      : await moveDraftToPostAsTarget(
          tx,
          poster,
          mutation.repost,
          await resolveDraftTarget(poster.userId, postAsInstitutionId ?? null, db),
        );
    const changedFields = changedLombaFields(repost, buildRepostPatch(repost, input));
    const isHouseWorkspace = await isHouseWorkspaceId(tx, repost.institutionId);
    assertOrganizerNameNotChangedInWorkspace(changedFields, isHouseWorkspace);
    await assertSourceFieldsNotChangedUnderClaim(tx, repost, changedFields);
    await assertSaveKeepsWhatStaffRemoved(tx, repost, input);

    const { saved, auditMetadata, removedGuidebookFiles } = await writeRepostInput(
      tx,
      repost,
      input,
    );
    if (repost.institutionId !== mutation.repost.institutionId) {
      // Each institution's own log records the move: the one it left and the one it joined.
      auditMetadata.movedFromInstitutionId = mutation.repost.institutionId;
      await writeManualAuditRow(mutation, MANUAL_REPOST_AUDIT_ACTIONS.updated, {
        movedToInstitutionId: repost.institutionId,
      });
    }
    await writeManualAuditRow(
      { ...mutation, repost },
      MANUAL_REPOST_AUDIT_ACTIONS.updated,
      auditMetadata,
    );
    return { saved, removedGuidebookFiles };
  });
  await deleteGuidebookObjectsAfterCommit(outcome.removedGuidebookFiles);
  return outcome.saved;
};

// A draft saved as a workspace stays that workspace's, so its trust is read again at publish: the
// poster's tier or the workspace may have changed since the draft was made.
const assertMayPostAsWorkspaceOfDraft = async (
  poster: RepostEditor,
  repost: RepostRow,
  db: Database,
): Promise<void> => {
  if (await isHouseWorkspaceId(db, repost.institutionId)) return;
  if (await isPublishTrustSatisfied(poster.userId, repost.institutionId, db)) return;
  throw postAsRefusedError();
};

/**
 * Publishes a complete draft. There is no staff check and no daily limit.
 * The caller asks for the search update after this returns.
 */
export const publishManualRepost = (
  poster: RepostEditor,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<RepostRow> =>
  runManualRepostMutation(poster, competitionId, db, async (mutation) => {
    await assertMayPostAsWorkspaceOfDraft(poster, mutation.repost, db);
    const published = await publishRepostDraft(mutation.tx, mutation.repost, now);
    await writeManualAuditRow(mutation, MANUAL_REPOST_AUDIT_ACTIONS.published);
    return published;
  });

// While the organiser's own whole-listing request is open the takedown answers it, so it is written
// as the organiser's and keeps the links held.
const takedownKindFor = async (
  tx: TransactionClient,
  competitionId: string,
): Promise<"organizer_request" | "poster"> => {
  return (await hasOpenWholeListingRequest(tx, competitionId)) ? "organizer_request" : "poster";
};

// The takedown answers every request that waits on the repost, as the staff takedown does.
const closeEveryOpenRequestAnsweredByTakedown = async (
  tx: TransactionClient,
  competitionId: string,
  posterUserId: string,
  now: Date,
): Promise<void> => {
  await tx
    .update(repostTakedownRequests)
    .set({ status: "done", decidedByUserId: posterUserId, decidedAt: now })
    .where(
      and(
        eq(repostTakedownRequests.competitionId, competitionId),
        eq(repostTakedownRequests.status, "open"),
      ),
    );
};

/**
 * Takes a published, unclaimed repost down as its poster and deletes the contacts it listed, its
 * guidebook files, texts on how to register, price names and person links. The caller asks for the
 * search update after this returns.
 */
export const takedownManualRepost = async (
  poster: RepostEditor,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<RepostRow> => {
  const outcome = await runManualRepostMutation(
    poster,
    competitionId,
    db,
    async (mutation) => {
      const { tx, repost } = mutation;
      if (repost.status !== "published") {
        throw new RepostError(
          "repost_not_published",
          409,
          "Hanya repost yang tayang bisa diturunkan.",
        );
      }
      assertRepostNotTakenDown(repost);

      const kind = await takedownKindFor(tx, repost.id);
      const [taken] = await tx
        .update(competitions)
        .set({
          takenDownAt: now,
          takenDownKind: kind,
          takenDownReason: POSTER_TAKEDOWN_REASON,
          takenDownByUserId: poster.userId,
          updatedAt: now,
        })
        .where(
          and(
            eq(competitions.id, repost.id),
            isNull(competitions.takenDownAt),
            isNull(competitions.claimedAt),
          ),
        )
        .returning();
      if (!taken)
        throw new RepostError("repost_already_taken_down", 409, "Repost ini sudah diturunkan.");

      await tx.delete(competitionContacts).where(eq(competitionContacts.competitionId, repost.id));
      const removedFiles = await removeEveryGuidebookFile(tx, [repost.id]);
      await removeRegistrationContacts(tx, [repost.id]);
      await closeEveryOpenRequestAnsweredByTakedown(tx, repost.id, poster.userId, now);
      await writeManualAuditRow(mutation, MANUAL_REPOST_AUDIT_ACTIONS.takenDown, { kind });
      return { taken, removedFiles };
    },
    ONLY_REMOVES_REPOST,
  );
  await deleteGuidebookObjectsAfterCommit(outcome.removedFiles);
  return outcome.taken;
};

/**
 * Deletes a draft, its guidebook files, texts on how to register, price names and person links. A
 * published repost is taken down and never deleted.
 */
export const deleteManualRepostDraft = async (
  poster: RepostEditor,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<void> => {
  const removedFiles = await runManualRepostMutation(
    poster,
    competitionId,
    db,
    async (mutation) => {
      const { tx, repost } = mutation;
      if (repost.status !== "draft") {
        throw new RepostError("repost_not_draft", 409, "Hanya draf yang bisa dihapus.");
      }

      await tx
        .update(competitions)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(eq(competitions.id, repost.id), eq(competitions.status, "draft")));
      await tx.delete(competitionContacts).where(eq(competitionContacts.competitionId, repost.id));
      const removed = await removeEveryGuidebookFile(tx, [repost.id]);
      await removeRegistrationContacts(tx, [repost.id]);
      await writeManualAuditRow(mutation, MANUAL_REPOST_AUDIT_ACTIONS.draftDeleted);
      return removed;
    },
    ONLY_REMOVES_REPOST,
  );
  await deleteGuidebookObjectsAfterCommit(removedFiles);
};

/** What the poster posted and nobody has claimed, drafts first and the newest change first. */
export const listMyManualReposts = (
  posterUserId: string,
  db: Database = getDb(),
): Promise<ManualRepostListItem[]> =>
  db
    .select({
      id: competitions.id,
      title: competitions.title,
      status: competitions.status,
      registrationEndAt: competitions.registrationEndAt,
      takenDownAt: competitions.takenDownAt,
      takenDownReason: competitions.takenDownReason,
      claimedAt: competitions.claimedAt,
      updatedAt: competitions.updatedAt,
      isHouseWorkspace: institutions.isHouseWorkspace,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(competitions.channel, "manual_repost"),
        eq(competitions.createdByUserId, posterUserId),
        isNull(competitions.deletedAt),
        isNull(competitions.claimedAt),
        // An unnamed draft belongs to a form still open, and is no draft the poster kept.
        ne(competitions.title, ""),
      ),
    )
    .orderBy(sql`${competitions.status} = 'draft' DESC`, desc(competitions.updatedAt));

/** One manual repost with the parts the form edits, for a reader who may edit it. */
export const getManualRepostDetail = async (
  poster: RepostEditor,
  competitionId: string,
  db: Database = getDb(),
): Promise<ManualRepostDetail> => {
  const repost = await loadRepost(db, competitionId);
  if (repost.channel !== "manual_repost") {
    throw new RepostError("repost_not_found", 404, "Repost tidak ditemukan.");
  }
  await assertEditorMayEditRepost(db, poster, repost);

  const [workspace] = await db
    .select({
      displayName: institutions.displayName,
      isHouseWorkspace: institutions.isHouseWorkspace,
      suspendedAt: institutions.suspendedAt,
    })
    .from(institutions)
    .where(eq(institutions.id, repost.institutionId))
    .limit(1);
  if (!workspace) throw new Error("The workspace of the repost does not exist");

  return {
    repost,
    categories: await loadRepostCategories(db, competitionId),
    contacts: await loadRepostContacts(db, competitionId),
    images: await listCompetitionImages(competitionId, db),
    guidebookFiles: await listGuidebookFilesOfRepost(db, competitionId),
    guidebooks: await loadRepostGuidebooks(db, competitionId),
    stages: await loadRepostStages(db, competitionId),
    workspaceDisplayName: workspace.displayName,
    isHouseWorkspace: workspace.isHouseWorkspace,
    sourceFieldsLocked: await areSourceFieldsLockedByClaim(db, repost),
    isWorkspaceSuspended: workspace.suspendedAt !== null,
  };
};
