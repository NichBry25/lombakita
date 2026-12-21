import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-staff-service");

import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { getDb, type Database } from "@/server/db/client";
import { competitions, competitionContacts, users } from "@/server/db/schema";
import type { WorkerReviewNotes } from "@/server/instagram-worker/instagram-review-notes";
import { resolvePlatformOpsActor } from "@/server/platform-ops/operator-actor";
import { loadRepostCategories } from "@/server/reposts/repost-category-store";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import type { RepostInput, RepostRow } from "@/server/reposts/repost-fields";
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
  requestSearchSync,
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
        const { saved } = await writeRepostInput(tx, empty, input);
        await writeAuditRow({ tx, actor, repost: saved }, REPOST_AUDIT_EVENTS.created, {
          metadata: { fields: Object.keys(input) },
        });
        return saved;
      }),
    ),
  );
};

/** Saves fields of a draft or a published repost, and the whole cabang list when the request has one. */
export const updateRepost = (
  actorUserId: string,
  competitionId: string,
  input: RepostInput,
  db: Database = getDb(),
): Promise<RepostRow> =>
  runStaffRepostMutation(actorUserId, competitionId, db, async (context) => {
    assertRepostNotTakenDown(context.repost);
    const { saved, auditMetadata } = await writeRepostInput(context.tx, context.repost, input);
    await writeAuditRow(context, REPOST_AUDIT_EVENTS.updated, { metadata: auditMetadata });
    if (saved.status === "published") requestSearchSync(saved.id, "upsert");
    return saved;
  });

/** Publishes a complete draft under the link check of the write steps. */
export const publishStaffRepost = (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<RepostRow> =>
  runStaffRepostMutation(actorUserId, competitionId, db, async (context) => {
    const published = await publishRepostDraft(context.tx, context.repost, now);
    await writeAuditRow(context, REPOST_AUDIT_EVENTS.published);
    requestSearchSync(published.id, "upsert");
    return published;
  });

const parseTakedownReason = (reason: unknown): string => {
  const text = typeof reason === "string" ? reason.trim() : "";
  if (text === "") throw invalidRepostValue("reason", "Alasan penurunan wajib diisi.");
  if (text.length > MAX_TAKEDOWN_REASON_LENGTH) {
    throw invalidRepostValue("reason", `Alasan maksimal ${MAX_TAKEDOWN_REASON_LENGTH} karakter.`);
  }
  return text;
};

/**
 * Takes a published repost down as staff and deletes the contacts it listed. The links are freed
 * unless the organiser's own request is open, as planStaffTakedown decides.
 * An open request stays open for staff to decide.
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
    requestSearchSync(taken.id, "remove");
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

/** Deletes a draft. A published repost is taken down and never deleted. */
export const deleteStaffRepostDraft = (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<void> =>
  runStaffRepostMutation(actorUserId, competitionId, db, async (context) => {
    const { tx, repost } = context;
    if (repost.status !== "draft") {
      throw new RepostError("repost_not_draft", 409, "Hanya draf yang bisa dihapus.");
    }

    await tx
      .update(competitions)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(competitions.id, repost.id), eq(competitions.status, "draft")));
    await tx.delete(competitionContacts).where(eq(competitionContacts.competitionId, repost.id));
    await writeAuditRow(context, REPOST_AUDIT_EVENTS.draftDeleted);
  });

export type StaffRepostListItem = {
  id: string;
  title: string;
  status: RepostRow["status"];
  registrationEndAt: Date | null;
  takenDownAt: Date | null;
  claimedAt: Date | null;
  updatedAt: Date;
};

/** The staff reposts of the house workspace, drafts first and the newest change first. */
export const listStaffReposts = (db: Database = getDb()): Promise<StaffRepostListItem[]> =>
  db
    .select({
      id: competitions.id,
      title: competitions.title,
      status: competitions.status,
      registrationEndAt: competitions.registrationEndAt,
      takenDownAt: competitions.takenDownAt,
      claimedAt: competitions.claimedAt,
      updatedAt: competitions.updatedAt,
    })
    .from(competitions)
    .where(
      and(
        eq(competitions.channel, "staff_repost"),
        isNull(competitions.deletedAt),
        // An unnamed draft belongs to a form still open, and is no draft staff kept.
        ne(competitions.title, ""),
      ),
    )
    .orderBy(sql`${competitions.status} = 'draft' DESC`, desc(competitions.updatedAt));

/** One staff repost with the parts the form edits. Another channel reads as not found. */
export const getStaffRepostDetail = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<RepostEditDetail> => {
  const repost = await loadRepost(db, competitionId);
  if (repost.channel !== "staff_repost") {
    throw new RepostError("repost_not_found", 404, "Repost tidak ditemukan.");
  }
  return {
    repost,
    categories: await loadRepostCategories(db, competitionId),
    contacts: await loadRepostContacts(db, competitionId),
    images: await listCompetitionImages(competitionId, db),
  };
};
