import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-staff-service");

import { and, count, desc, eq, isNotNull, isNull, ne, sql, type SQL } from "drizzle-orm";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { getDb, type Database } from "@/server/db/client";
import { competitions, competitionContacts, institutions, users } from "@/server/db/schema";
import type { WorkerReviewNotes } from "@/server/instagram-worker/instagram-review-notes";
import { resolvePlatformOpsActor } from "@/server/platform-ops/operator-actor";
import { closeInstantOf, type RepostCabangInput } from "@/server/reposts/repost-category-fields";
import {
  loadRepostCategories,
  removeRegistrationContacts,
} from "@/server/reposts/repost-category-store";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { invalidRepostValue, outdatedPageError, RepostError } from "@/server/reposts/repost-error";
import { countContactRemovals } from "@/server/reposts/repost-manual-mutation";
import {
  deleteGuidebookObjectsAfterCommit,
  listGuidebookFilesOfRepost,
  removeEveryGuidebookFile,
} from "@/server/reposts/repost-guidebook-store";
import { loadRepostGuidebooks } from "@/server/reposts/repost-guidebook-list";
import { loadRepostStages } from "@/server/reposts/repost-stages";
import {
  findMissingPublishFields,
  type RepostInput,
  type RepostRow,
} from "@/server/reposts/repost-fields";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import { listCompetitionImages } from "@/server/competitions/competition-image-service";
import {
  assertRepostNotTakenDown,
  REPOST_AUDIT_EVENTS,
  runStaffRepostMutation,
  withDatabaseRefusalsMapped,
  writeAuditRow,
  type TransactionClient,
} from "@/server/reposts/repost-staff-mutation";
import { loadHouseWorkspaceId, loadRepost } from "@/server/reposts/repost-store";
import { planStaffTakedown } from "@/server/reposts/repost-takedown-kind";
import {
  createDraftWithFreeSlug,
  loadRepostContacts,
  publishRepostDraft,
  writeRepostInput,
  type RepostEditDetail,
} from "@/server/reposts/repost-write-steps";

export { REPOST_AUDIT_EVENTS };

const MAX_TAKEDOWN_REASON_LENGTH = 1000;

// What only a draft of the Instagram worker carries. It is written in the draft's own insert, so no
// committed draft of the worker is ever without its marker.
export type WorkerDraftColumns = {
  repostOrigin: "instagram_worker";
  possibleDuplicateOfId: string | null;
  workerReviewNotes: WorkerReviewNotes;
  organizerInstagramHandle: string | null;
};

const MISSING_IMAGES_KEY = "images";

const hasClosedBy = (cabang: RepostCabangInput, now: Date): boolean =>
  cabang.registrationEnd !== null &&
  closeInstantOf(cabang.registrationEnd).getTime() <= now.getTime();

// The publish check, a key of its own for each past close, and "images" until the worker attaches
// one.
const missingFieldsOfWorkerDraft = async (
  tx: TransactionClient,
  saved: RepostRow,
  now: Date,
): Promise<string[]> => {
  const cabang = await loadRepostCategories(tx, saved.id);
  const missing = findMissingPublishFields(saved, cabang);
  const pastCloses = cabang.flatMap((category, position) =>
    hasClosedBy(category, now) ? [`categories.${position}.registrationEndPast`] : [],
  );
  return [...missing, ...pastCloses, MISSING_IMAGES_KEY];
};

const writeWorkerMissingFields = async (
  tx: TransactionClient,
  saved: RepostRow,
  now: Date,
): Promise<RepostRow> => {
  const workerMissingFields = await missingFieldsOfWorkerDraft(tx, saved, now);
  const [updated] = await tx
    .update(competitions)
    .set({ workerMissingFields })
    .where(eq(competitions.id, saved.id))
    .returning();
  if (!updated) throw new Error("Failed to record the missing fields of the worker draft");
  return updated;
};

const insertEmptyStaffDraft = async (
  tx: TransactionClient,
  actorUserId: string,
  slug: string,
  title: string,
  now: Date,
  workerColumns: WorkerDraftColumns | null,
): Promise<RepostRow> => {
  const [row] = await tx
    .insert(competitions)
    .values({
      institutionId: await loadHouseWorkspaceId(tx),
      createdByUserId: actorUserId,
      channel: "staff_repost",
      status: "draft",
      slug,
      title,
      sourceTakenOn: formatWibDateStamp(now),
      ...(workerColumns ?? {}),
    })
    .returning();
  if (!row) throw new Error("Failed to create the repost draft");
  return row;
};

/**
 * Creates a staff repost draft in the house workspace and saves the given fields on it.
 * The Instagram worker passes its own columns, which every other caller leaves out.
 */
export const createStaffRepostDraft = async (
  actorUserId: string,
  input: RepostInput,
  db: Database = getDb(),
  now: Date = new Date(),
  workerColumns: WorkerDraftColumns | null = null,
): Promise<RepostRow> => {
  const houseWorkspaceId = await loadHouseWorkspaceId(db);
  return createDraftWithFreeSlug(input.title ?? "", houseWorkspaceId, db, (slug) =>
    withDatabaseRefusalsMapped(() =>
      db.transaction(async (tx) => {
        const actor = await resolvePlatformOpsActor(tx, actorUserId);
        const empty = await insertEmptyStaffDraft(
          tx,
          actorUserId,
          slug,
          input.title ?? "",
          now,
          workerColumns,
        );
        const { saved } = await writeRepostInput(tx, empty, input, { isStaffWrite: true });
        const draft =
          workerColumns === null ? saved : await writeWorkerMissingFields(tx, saved, now);
        await writeAuditRow({ tx, actor, repost: draft }, REPOST_AUDIT_EVENTS.created, {
          metadata: { fields: Object.keys(input) },
        });
        return draft;
      }),
    ),
  );
};

/**
 * Removes "images" from the missing fields of a draft the Instagram worker made, once an image is
 * attached, and clears the column when nothing else is missing. Returns the list after the update.
 */
export const clearWorkerMissingImages = (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<string[] | null> =>
  runStaffRepostMutation(actorUserId, competitionId, db, async (context) => {
    const stored: unknown = context.repost.workerMissingFields;
    const current = Array.isArray(stored) ? stored.filter((key) => typeof key === "string") : [];
    const remaining = current.filter((key) => key !== MISSING_IMAGES_KEY);
    const workerMissingFields = remaining.length === 0 ? null : remaining;
    await context.tx
      .update(competitions)
      .set({ workerMissingFields })
      .where(
        and(eq(competitions.id, competitionId), eq(competitions.repostOrigin, "instagram_worker")),
      );
    await writeAuditRow(context, REPOST_AUDIT_EVENTS.updated, {
      metadata: { fields: ["workerMissingFields"] },
    });
    return workerMissingFields;
  });

// A page built before a contact was removed still holds what was removed, and saving it would put
// that back.
const assertPageBuiltAfterContactRemovals = async (
  tx: TransactionClient,
  competitionId: string,
  removalsOfPage: number,
): Promise<void> => {
  const removals = await countContactRemovals(tx, competitionId);
  if (removals !== removalsOfPage) throw outdatedPageError();
};

/**
 * Saves fields of a draft or a published repost, and the whole cabang list when the request has one.
 * A guidebook file the new list drops is deleted from storage once the save has committed.
 * The save is refused when `removalsOfPage`, the number of finished contact removals the sending
 * page was built with, is no longer that number.
 * The caller asks for the search update after this returns.
 */
export const updateRepost = async (
  actorUserId: string,
  competitionId: string,
  input: RepostInput,
  db: Database = getDb(),
  removalsOfPage = 0,
): Promise<RepostRow> => {
  const outcome = await runStaffRepostMutation(actorUserId, competitionId, db, async (context) => {
    assertRepostNotTakenDown(context.repost);
    await assertPageBuiltAfterContactRemovals(context.tx, competitionId, removalsOfPage);
    const { saved, auditMetadata, removedGuidebookFiles } = await writeRepostInput(
      context.tx,
      context.repost,
      input,
      { isStaffWrite: true },
    );
    await writeAuditRow(context, REPOST_AUDIT_EVENTS.updated, { metadata: auditMetadata });
    return { saved, removedGuidebookFiles };
  });
  await deleteGuidebookObjectsAfterCommit(outcome.removedGuidebookFiles);
  return outcome.saved;
};

/**
 * Publishes a complete draft under the link check of the write steps.
 * The caller asks for the search update after this returns.
 */
export const publishStaffRepost = (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<RepostRow> =>
  runStaffRepostMutation(actorUserId, competitionId, db, async (context) => {
    const published = await publishRepostDraft(context.tx, context.repost, now, {
      isStaffWrite: true,
    });
    await writeAuditRow(context, REPOST_AUDIT_EVENTS.published);
    return published;
  });

const parseTakedownReason = (reason: unknown): string => {
  const text = typeof reason === "string" ? reason.trim() : "";
  const sentences = REPOST_VALUE_WORDS.id;
  if (text === "") {
    throw invalidRepostValue("reason", sentences.fixed.takedown_reason_missing, {
      reason: "takedown_reason_missing",
    });
  }
  if (text.length > MAX_TAKEDOWN_REASON_LENGTH) {
    const limit = MAX_TAKEDOWN_REASON_LENGTH;
    const sentence = sentences.limited.over_character_limit(sentences.fieldNames.reason, limit);
    throw invalidRepostValue("reason", sentence, { reason: "over_character_limit", limit });
  }
  return text;
};

/**
 * Takes a published repost down as staff and deletes the contacts it listed. The links are freed
 * unless the organiser's own request is open, as planStaffTakedown decides.
 * An open request stays open for staff to decide.
 * The caller asks for the search update after this returns.
 */
export const takedownRepostAsStaff = (
  actorUserId: string,
  competitionId: string,
  reasonInput: unknown,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<RepostRow> => {
  const reason = parseTakedownReason(reasonInput);
  return runStaffRepostMutation(actorUserId, competitionId, db, async (context) => {
    const { tx, repost, actor } = context;
    if (repost.status !== "published") {
      throw new RepostError(
        "repost_not_published",
        409,
        "Hanya repost yang tayang bisa diturunkan.",
      );
    }
    assertRepostNotTakenDown(repost);

    const plan = await planStaffTakedown(tx, repost);
    const linkRelease = plan.releaseLinks
      ? { linksReleasedAt: now, linksReleasedByUserId: actor.userId }
      : {};
    const [taken] = await tx
      .update(competitions)
      .set({
        takenDownAt: now,
        takenDownKind: plan.kind,
        takenDownReason: reason,
        takenDownByUserId: actor.userId,
        updatedAt: now,
        ...linkRelease,
      })
      .where(and(eq(competitions.id, repost.id), isNull(competitions.takenDownAt)))
      .returning();
    if (!taken)
      throw new RepostError("repost_already_taken_down", 409, "Repost ini sudah diturunkan.");

    await tx.delete(competitionContacts).where(eq(competitionContacts.competitionId, repost.id));
    await writeAuditRow(context, REPOST_AUDIT_EVENTS.takenDown, {
      reason,
      metadata: { kind: plan.kind, linksReleased: plan.releaseLinks },
    });
    return taken;
  });
};

/** The name of the account that took a repost down, its username when it has no name, else null. */
export const getTakedownActorName = async (
  userId: string,
  db: Database = getDb(),
): Promise<string | null> => {
  const [row] = await db
    .select({ name: users.name, username: users.username })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!row) return null;
  return row.name ?? row.username;
};

/**
 * Deletes a draft, its guidebook files, texts on how to register, price names and person links. A
 * published repost is taken down and never deleted.
 */
export const deleteStaffRepostDraft = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<void> => {
  const removedFiles = await runStaffRepostMutation(
    actorUserId,
    competitionId,
    db,
    async (context) => {
      const { tx, repost } = context;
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
      await writeAuditRow(context, REPOST_AUDIT_EVENTS.draftDeleted);
      return removed;
    },
  );
  await deleteGuidebookObjectsAfterCommit(removedFiles);
};

export type StaffRepostListItem = {
  id: string;
  title: string;
  status: RepostRow["status"];
  registrationEndAt: Date | null;
  takenDownAt: Date | null;
  claimedAt: Date | null;
  updatedAt: Date;
};

export type StaffRepostListRow = StaffRepostListItem & {
  repostOrigin: RepostRow["repostOrigin"];
  workerMissingFields: string[] | null;
};

const staffRepostListConditions = and(
  eq(competitions.channel, "staff_repost"),
  isNull(competitions.deletedAt),
  // An unnamed draft belongs to a form still open, and is no draft staff kept.
  ne(competitions.title, ""),
);

const awaitingReviewConditions = and(
  staffRepostListConditions,
  eq(competitions.repostOrigin, "instagram_worker"),
  eq(competitions.status, "draft"),
  isNull(competitions.workerMissingFields),
);

const incompleteConditions = and(
  staffRepostListConditions,
  eq(competitions.repostOrigin, "instagram_worker"),
  eq(competitions.status, "draft"),
  isNotNull(competitions.workerMissingFields),
);

const missingFieldsOfStored = (stored: unknown): string[] | null => {
  if (!Array.isArray(stored)) return null;
  if (!stored.every((key) => typeof key === "string")) return null;
  return stored;
};

const selectStaffRepostListRows = async (
  db: Database,
  conditions: SQL | undefined,
): Promise<StaffRepostListRow[]> => {
  const rows = await db
    .select({
      id: competitions.id,
      title: competitions.title,
      status: competitions.status,
      registrationEndAt: competitions.registrationEndAt,
      takenDownAt: competitions.takenDownAt,
      claimedAt: competitions.claimedAt,
      updatedAt: competitions.updatedAt,
      repostOrigin: competitions.repostOrigin,
      workerMissingFields: competitions.workerMissingFields,
    })
    .from(competitions)
    .where(conditions)
    .orderBy(sql`${competitions.status} = 'draft' DESC`, desc(competitions.updatedAt));
  return rows.map((row) => ({
    ...row,
    workerMissingFields: missingFieldsOfStored(row.workerMissingFields),
  }));
};

/** The staff reposts of the house workspace, drafts first and the newest change first. */
export const listStaffReposts = (db: Database = getDb()): Promise<StaffRepostListRow[]> =>
  selectStaffRepostListRows(db, staffRepostListConditions);

/** The drafts of the Instagram worker that staff have not published or deleted yet, in the order of the staff list. */
export const listStaffRepostsAwaitingReview = (
  db: Database = getDb(),
): Promise<StaffRepostListRow[]> => selectStaffRepostListRows(db, awaitingReviewConditions);

/** How many drafts listStaffRepostsAwaitingReview lists. */
export const countStaffRepostsAwaitingReview = async (db: Database = getDb()): Promise<number> => {
  const [row] = await db
    .select({ total: count() })
    .from(competitions)
    .where(awaitingReviewConditions);
  return row?.total ?? 0;
};

/** The drafts of the Instagram worker whose reading lacked a field staff need, in the order of the staff list. */
export const listStaffRepostsIncomplete = (db: Database = getDb()): Promise<StaffRepostListRow[]> =>
  selectStaffRepostListRows(db, incompleteConditions);

/** How many drafts listStaffRepostsIncomplete lists. */
export const countStaffRepostsIncomplete = async (db: Database = getDb()): Promise<number> => {
  const [row] = await db.select({ total: count() }).from(competitions).where(incompleteConditions);
  return row?.total ?? 0;
};

export type PossibleDuplicate =
  | { kind: "staff_draft" | "published"; title: string; href: string }
  | { kind: "gone" };

export type WorkerDraftReview = {
  checks: ReadingCheck[];
  notes: string[];
  possibleDuplicate: PossibleDuplicate | null;
};

export type StaffRepostDetail = RepostEditDetail & {
  workerReview: WorkerDraftReview | null;
  finishedContactRemovals: number;
};

// The column is written only by the Instagram worker. Anything else reads as no notes rather than breaking the staff page.
const storedReviewNotesOf = (stored: unknown): WorkerReviewNotes => {
  if (typeof stored !== "object" || stored === null) return { checks: [], notes: [] };
  const { checks, notes } = stored as { checks?: unknown; notes?: unknown };
  return {
    checks: Array.isArray(checks) ? (checks as ReadingCheck[]) : [],
    notes: Array.isArray(notes)
      ? notes.filter((note): note is string => typeof note === "string")
      : [],
  };
};

/**
 * Where staff open the listing a worker draft may repeat: the staff page of a staff repost draft,
 * the public page of a published listing, or gone.
 */
const loadPossibleDuplicate = async (
  db: Database,
  competitionId: string,
): Promise<PossibleDuplicate> => {
  const [row] = await db
    .select({
      title: competitions.title,
      slug: competitions.slug,
      status: competitions.status,
      channel: competitions.channel,
      deletedAt: competitions.deletedAt,
      institutionSlug: institutions.slug,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(eq(competitions.id, competitionId))
    .limit(1);
  if (!row || row.deletedAt !== null) return { kind: "gone" };
  if (row.status === "published") {
    return {
      kind: "published",
      title: row.title,
      href: `/competitions/${row.institutionSlug}/${row.slug}`,
    };
  }
  if (row.status === "draft" && row.channel === "staff_repost") {
    return { kind: "staff_draft", title: row.title, href: `/admin/reposts/${competitionId}` };
  }
  return { kind: "gone" };
};

const loadWorkerReview = async (db: Database, repost: RepostRow): Promise<WorkerDraftReview> => {
  const { checks, notes } = storedReviewNotesOf(repost.workerReviewNotes);
  const possibleDuplicate =
    repost.possibleDuplicateOfId === null
      ? null
      : await loadPossibleDuplicate(db, repost.possibleDuplicateOfId);
  return { checks, notes, possibleDuplicate };
};

/**
 * One staff repost with the parts the form edits. Another channel reads as not found.
 * A repost of the Instagram worker also carries what the worker's reading left for staff.
 */
export const getStaffRepostDetail = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<StaffRepostDetail> => {
  // Counted before the values are read, so a removal that finishes in between refuses the save.
  const finishedContactRemovals = await countContactRemovals(db, competitionId);
  const repost = await loadRepost(db, competitionId);
  if (repost.channel !== "staff_repost") {
    throw new RepostError("repost_not_found", 404, "Repost tidak ditemukan.");
  }
  return {
    repost,
    categories: await loadRepostCategories(db, competitionId),
    contacts: await loadRepostContacts(db, competitionId),
    images: await listCompetitionImages(competitionId, db),
    guidebookFiles: await listGuidebookFilesOfRepost(db, competitionId),
    guidebooks: await loadRepostGuidebooks(db, competitionId),
    stages: await loadRepostStages(db, competitionId),
    workerReview:
      repost.repostOrigin === "instagram_worker" ? await loadWorkerReview(db, repost) : null,
    finishedContactRemovals,
  };
};
