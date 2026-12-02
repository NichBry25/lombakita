import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-staff-service");

import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { logger } from "@/lib/logger";
import { enqueueCompetitionSearchSync } from "@/server/async/enqueue";
import {
  buildSlugCandidate,
  deriveSlugBaseFromTitle,
  isCompetitionSlugUniqueViolation,
  MAX_SLUG_ATTEMPTS,
} from "@/server/competitions/competition-service";
import { getDb, type Database } from "@/server/db/client";
import { competitions, repostContacts } from "@/server/db/schema";
import { resolvePlatformOpsActor } from "@/server/platform-ops/operator-actor";
import {
  findMissingCategoryFields,
  latestCategoryClose,
  type RepostCategoryInput,
} from "@/server/reposts/repost-category-fields";
import {
  loadRepostCategories,
  replaceRepostCategories,
} from "@/server/reposts/repost-category-store";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import {
  buildRepostPatch,
  findMissingLombaFields,
  findMissingPublishFields,
  type RepostContactInput,
  type RepostInput,
  type RepostPatch,
  type RepostRow,
} from "@/server/reposts/repost-fields";
import { listRepostImages, type RepostImageView } from "@/server/reposts/repost-image-service";
import { assertRepostLinksFree } from "@/server/reposts/repost-link-guard";
import {
  assertRepostNotTakenDown,
  REPOST_AUDIT_EVENTS,
  runStaffRepostMutation,
  withDatabaseRefusalsMapped,
  writeAuditRow,
  type TransactionClient,
} from "@/server/reposts/repost-staff-mutation";
import { loadHouseWorkspaceId, loadRepost } from "@/server/reposts/repost-store";

export { REPOST_AUDIT_EVENTS };

const MAX_TAKEDOWN_REASON_LENGTH = 1000;

const errorMessageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

// Fire-and-forget after the commit, as the other competition writers do: a failed enqueue is
// logged and never undoes a write that has already committed.
const requestSearchSync = (competitionId: string, action: "upsert" | "remove"): void => {
  enqueueCompetitionSearchSync({ competitionId, action }).catch((error) => {
    logger.error("competition.search-sync.enqueue-failed", {
      competitionId,
      action,
      error: errorMessageOf(error),
    });
  });
};

// The driver error arrives wrapped, with the database's own error as its cause.
const isSlugCollision = (error: unknown): boolean =>
  isCompetitionSlugUniqueViolation(error) ||
  (error instanceof Error && isCompetitionSlugUniqueViolation(error.cause));

// Only the keys this save writes are checked: an untouched link was checked when it was saved.
const assertWrittenLinksFree = async (
  tx: TransactionClient,
  competitionId: string,
  patch: RepostPatch,
): Promise<void> => {
  const writtenKeys: (string | null)[] = [];
  if ("originalPostUrlKey" in patch) writtenKeys.push(patch.originalPostUrlKey ?? null);
  if ("registrationUrlKey" in patch) writtenKeys.push(patch.registrationUrlKey ?? null);
  await assertRepostLinksFree(tx, competitionId, writtenKeys, "drafts_and_listings");
};

const loadRepostContacts = async (
  db: Pick<Database, "select">,
  competitionId: string,
): Promise<RepostContactInput[]> =>
  db
    .select({
      name: repostContacts.name,
      phone: repostContacts.phone,
      roleLabel: repostContacts.roleLabel,
    })
    .from(repostContacts)
    .where(eq(repostContacts.competitionId, competitionId))
    .orderBy(asc(repostContacts.sortOrder));

const replaceContacts = async (
  tx: TransactionClient,
  competitionId: string,
  contacts: readonly RepostContactInput[],
): Promise<void> => {
  await tx.delete(repostContacts).where(eq(repostContacts.competitionId, competitionId));
  if (contacts.length === 0) return;
  await tx.insert(repostContacts).values(
    contacts.map((contact, sortOrder) => ({
      competitionId,
      name: contact.name,
      phone: contact.phone,
      roleLabel: contact.roleLabel,
      sortOrder,
    })),
  );
};

const publishedIncompleteError = (fields: string[]): RepostError =>
  new RepostError("repost_publish_incomplete", 400, "Repost yang tayang harus tetap lengkap.", {
    fields,
  });

// Read before the write, because the table's own check would answer a half-empty published row with
// a raw constraint error. The stored cabang are complete already, so they are read again only when
// the save carries a new list.
const assertPublishedRepostStaysComplete = (
  repost: RepostRow,
  patch: RepostPatch,
  input: RepostInput,
): void => {
  if (repost.status !== "published") return;
  const missing = findMissingLombaFields({ ...repost, ...patch } as RepostRow);
  if (input.categories !== undefined) missing.push(...findMissingCategoryFields(input.categories));
  if (missing.length > 0) throw publishedIncompleteError(missing);
};

// The Lomba close is the latest cabang close and is written in the same transaction as the cabang,
// so no committed state holds a close that differs from it.
const writeLombaCloseFrom = async (
  tx: TransactionClient,
  competitionId: string,
  categories: readonly RepostCategoryInput[],
): Promise<RepostRow> => {
  const close = latestCategoryClose(categories);
  const [saved] = await tx
    .update(competitions)
    .set({
      registrationEndAt: close?.at ?? null,
      registrationEndHasTime: close?.hasTime ?? null,
    })
    .where(eq(competitions.id, competitionId))
    .returning();
  if (!saved) throw new RepostError("repost_not_found", 404, "Repost tidak ditemukan.");
  return saved;
};

const isSameValue = (before: unknown, after: unknown): boolean => {
  if (before instanceof Date && after instanceof Date) return before.getTime() === after.getTime();
  return before === after;
};

const changedLombaFields = (repost: RepostRow, patch: RepostPatch): string[] =>
  Object.entries(patch)
    .filter(([field]) => field !== "updatedAt")
    .filter(([field, value]) => !isSameValue(repost[field as keyof RepostRow], value))
    .map(([field]) => field);

type SaveResult = { saved: RepostRow; auditMetadata: Record<string, unknown> };

const writeRepostInput = async (
  tx: TransactionClient,
  repost: RepostRow,
  input: RepostInput,
): Promise<SaveResult> => {
  const patch = buildRepostPatch(repost, input);
  assertPublishedRepostStaysComplete(repost, patch, input);
  await assertWrittenLinksFree(tx, repost.id, patch);

  const changedFields = changedLombaFields(repost, patch);
  const [updated] = await tx
    .update(competitions)
    .set(patch)
    .where(eq(competitions.id, repost.id))
    .returning();
  if (!updated) throw new RepostError("repost_not_found", 404, "Repost tidak ditemukan.");
  let saved = updated;
  const auditMetadata: Record<string, unknown> = {};

  if (input.contacts !== undefined) {
    const storedContacts = await loadRepostContacts(tx, repost.id);
    if (JSON.stringify(storedContacts) !== JSON.stringify(input.contacts)) {
      changedFields.push("contacts");
    }
    await replaceContacts(tx, repost.id, input.contacts);
  }
  if (input.categories !== undefined) {
    const stored = await loadRepostCategories(tx, repost.id);
    await replaceRepostCategories(tx, repost.id, input.categories);
    saved = await writeLombaCloseFrom(tx, repost.id, input.categories);
    if (JSON.stringify(stored) !== JSON.stringify(input.categories)) {
      auditMetadata.cabang = { before: stored.length, after: input.categories.length };
    }
  }

  auditMetadata.fields = changedFields;
  return { saved, auditMetadata };
};

const insertEmptyStaffDraft = async (
  tx: TransactionClient,
  actorUserId: string,
  slug: string,
  title: string,
  now: Date,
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
    })
    .returning();
  if (!row) throw new Error("Failed to create the repost draft");
  return row;
};

/** Creates a staff repost draft in the house workspace and saves the given fields on it. */
export const createStaffRepostDraft = async (
  actorUserId: string,
  input: RepostInput,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<RepostRow> => {
  const baseSlug = deriveSlugBaseFromTitle(input.title ?? "");

  for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
    const slug = buildSlugCandidate(baseSlug, attempt);
    try {
      return await withDatabaseRefusalsMapped(() =>
        db.transaction(async (tx) => {
          const actor = await resolvePlatformOpsActor(tx, actorUserId);
          const empty = await insertEmptyStaffDraft(tx, actorUserId, slug, input.title ?? "", now);
          const { saved } = await writeRepostInput(tx, empty, input);
          await writeAuditRow({ tx, actor, repost: saved }, REPOST_AUDIT_EVENTS.created, {
            metadata: { fields: Object.keys(input) },
          });
          return saved;
        }),
      );
    } catch (error) {
      if (isSlugCollision(error)) continue;
      throw error;
    }
  }

  throw invalidRepostValue("title", "Judul ini sudah dipakai. Ubah judul lalu coba lagi.");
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

const assertRegistrationStillOpen = (repost: RepostRow, now: Date): void => {
  if (repost.registrationEndAt !== null && repost.registrationEndAt.getTime() <= now.getTime()) {
    throw new RepostError(
      "repost_registration_closed",
      400,
      "Pendaftaran lomba ini sudah ditutup.",
      {
        fields: ["categories"],
      },
    );
  }
};

const assertPublishable = async (
  tx: TransactionClient,
  repost: RepostRow,
  now: Date,
): Promise<void> => {
  if (repost.status !== "draft") {
    throw new RepostError("repost_not_draft", 409, "Hanya draf yang bisa ditayangkan.");
  }
  const categories = await loadRepostCategories(tx, repost.id);
  const missing = findMissingPublishFields(repost, categories);
  if (missing.length > 0) {
    throw new RepostError("repost_publish_incomplete", 400, "Lengkapi isian yang wajib diisi.", {
      fields: missing,
    });
  }
  assertRegistrationStillOpen(repost, now);
};

/**
 * Publishes a complete draft. The link check takes the locks of both keys and looks at the live
 * listings, so two drafts that reach the same link through different columns publish one at a time.
 */
export const publishStaffRepost = (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<RepostRow> =>
  runStaffRepostMutation(actorUserId, competitionId, db, async (context) => {
    const { tx, repost } = context;
    await assertPublishable(tx, repost, now);
    await assertRepostLinksFree(
      tx,
      repost.id,
      [repost.originalPostUrlKey, repost.registrationUrlKey],
      "listings_only",
    );

    const [published] = await tx
      .update(competitions)
      .set({ status: "published", publishedAt: now, updatedAt: now })
      .where(and(eq(competitions.id, repost.id), eq(competitions.status, "draft")))
      .returning();
    if (!published)
      throw new RepostError("repost_not_draft", 409, "Hanya draf yang bisa ditayangkan.");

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

/** Takes a published repost down as staff and deletes the contacts it listed. */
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

    const [taken] = await tx
      .update(competitions)
      .set({
        takenDownAt: now,
        takenDownKind: "staff",
        takenDownReason: reason,
        takenDownByUserId: actor.userId,
        updatedAt: now,
      })
      .where(and(eq(competitions.id, repost.id), isNull(competitions.takenDownAt)))
      .returning();
    if (!taken)
      throw new RepostError("repost_already_taken_down", 409, "Repost ini sudah diturunkan.");

    await tx.delete(repostContacts).where(eq(repostContacts.competitionId, repost.id));
    await writeAuditRow(context, REPOST_AUDIT_EVENTS.takenDown, { reason });
    requestSearchSync(taken.id, "remove");
    return taken;
  });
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
    await tx.delete(repostContacts).where(eq(repostContacts.competitionId, repost.id));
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
    .where(and(eq(competitions.channel, "staff_repost"), isNull(competitions.deletedAt)))
    .orderBy(sql`${competitions.status} = 'draft' DESC`, desc(competitions.updatedAt));

export type StaffRepostDetail = {
  repost: RepostRow;
  categories: RepostCategoryInput[];
  contacts: RepostContactInput[];
  images: RepostImageView[];
};

/** One staff repost with the parts the form edits. Another channel reads as not found. */
export const getStaffRepostDetail = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<StaffRepostDetail> => {
  const repost = await loadRepost(db, competitionId);
  if (repost.channel !== "staff_repost") {
    throw new RepostError("repost_not_found", 404, "Repost tidak ditemukan.");
  }
  return {
    repost,
    categories: await loadRepostCategories(db, competitionId),
    contacts: await loadRepostContacts(db, competitionId),
    images: await listRepostImages(competitionId, db),
  };
};
