import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-staff-service");

import { and, asc, count, desc, eq, isNull, sql } from "drizzle-orm";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { logger } from "@/lib/logger";
import { enqueueCompetitionSearchSync } from "@/server/async/enqueue";
import {
  buildSlugCandidate,
  deriveSlugBaseFromTitle,
  isCompetitionSlugUniqueViolation,
  MAX_SLUG_ATTEMPTS,
} from "@/server/competitions/competition-service";
import {
  insertCompetitionTopics,
  selectTopicsByCompetition,
} from "@/server/competitions/competition-topics-service";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionPrizes,
  competitionTopics,
  competitions,
  repostContacts,
  type CompetitionTopic,
} from "@/server/db/schema";
import {
  recordOperatorAuditEntry,
  resolvePlatformOpsActor,
  type ResolvedPlatformOpsActor,
} from "@/server/platform-ops/operator-actor";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import {
  buildRepostPatch,
  findMissingPublishFields,
  type RepostInput,
  type RepostPatch,
  type RepostRow,
} from "@/server/reposts/repost-fields";
import {
  assertRepostLinksFree,
  isRepostLinkUniqueViolation,
  repostLinkExistsError,
} from "@/server/reposts/repost-link-guard";
import { repostPosterKeyPrefix } from "@/server/reposts/repost-poster-service";
import {
  assertEditorMayEditRepost,
  loadHouseWorkspaceId,
  loadRepost,
  loadRepostForUpdate,
} from "@/server/reposts/repost-store";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

export const REPOST_AUDIT_EVENTS = {
  created: "platform_ops_repost_created",
  updated: "platform_ops_repost_updated",
  published: "platform_ops_repost_published",
  takenDown: "platform_ops_repost_taken_down",
  draftDeleted: "platform_ops_repost_draft_deleted",
} as const;

const FIRST_PLACE_LABEL = "Juara 1";
const MAX_TAKEDOWN_REASON_LENGTH = 1000;
const STAFF_EDITOR_ROLE = "platform_ops";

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

const withLinkViolationAsRefusal = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    if (isRepostLinkUniqueViolation(error)) throw repostLinkExistsError();
    throw error;
  }
};

type StaffMutation = {
  tx: TransactionClient;
  actor: ResolvedPlatformOpsActor;
  repost: RepostRow;
};

// Every staff write runs here: the actor is confirmed as platform_ops in the transaction, the row is
// locked, and canEditRepost has the last word before the change.
const runStaffRepostMutation = <T>(
  actorUserId: string,
  competitionId: string,
  db: Database,
  mutate: (context: StaffMutation) => Promise<T>,
): Promise<T> =>
  withLinkViolationAsRefusal(() =>
    db.transaction(async (tx) => {
      const actor = await resolvePlatformOpsActor(tx, actorUserId);
      const repost = await loadRepostForUpdate(tx, competitionId);
      await assertEditorMayEditRepost(tx, { userId: actorUserId, role: STAFF_EDITOR_ROLE }, repost);
      return mutate({ tx, actor, repost });
    }),
  );

const writeAuditRow = (
  { tx, actor, repost }: StaffMutation,
  eventType: string,
  detail: { reason?: string; metadata?: Record<string, unknown> } = {},
): Promise<void> =>
  recordOperatorAuditEntry(tx, actor, {
    targetInstitutionId: repost.institutionId,
    eventType,
    reason: detail.reason ?? null,
    metadata: { competitionId: repost.id, ...detail.metadata },
  });

const assertPosterKeyBelongsToRepost = (competitionId: string, posterKey: string | null): void => {
  if (posterKey === null) return;
  if (!posterKey.startsWith(repostPosterKeyPrefix(competitionId))) {
    throw invalidRepostValue("posterR2Key", "Poster tidak cocok dengan repost ini.");
  }
};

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

const replaceTopics = async (
  tx: TransactionClient,
  competitionId: string,
  topics: readonly CompetitionTopic[],
): Promise<void> => {
  await tx.delete(competitionTopics).where(eq(competitionTopics.competitionId, competitionId));
  await insertCompetitionTopics(tx, competitionId, topics);
};

const replaceContacts = async (
  tx: TransactionClient,
  competitionId: string,
  contacts: NonNullable<RepostInput["contacts"]>,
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

// First place is the one prize a repost carries, so a save replaces the whole list.
const replaceFirstPlacePrize = async (
  tx: TransactionClient,
  competitionId: string,
  amount: number | null,
): Promise<void> => {
  await tx.delete(competitionPrizes).where(eq(competitionPrizes.competitionId, competitionId));
  if (amount === null) return;
  await tx.insert(competitionPrizes).values({
    competitionId,
    sortOrder: 0,
    rankLabel: FIRST_PLACE_LABEL,
    title: FIRST_PLACE_LABEL,
    cashAmount: String(amount),
  });
};

const countTopics = async (tx: TransactionClient, competitionId: string): Promise<number> => {
  const [row] = await tx
    .select({ total: count() })
    .from(competitionTopics)
    .where(eq(competitionTopics.competitionId, competitionId));
  return row?.total ?? 0;
};

// Read before the write, because the table's own check would answer a half-empty published row with
// a raw constraint error.
const assertPublishedRepostStaysComplete = async (
  tx: TransactionClient,
  repost: RepostRow,
  patch: RepostPatch,
  input: RepostInput,
): Promise<void> => {
  if (repost.status !== "published") return;
  const topicCount = input.topics?.length ?? (await countTopics(tx, repost.id));
  const missing = findMissingPublishFields({ ...repost, ...patch } as RepostRow, topicCount);
  if (missing.length === 0) return;
  throw new RepostError(
    "repost_publish_incomplete",
    400,
    "Repost yang tayang harus tetap lengkap.",
    { fields: missing },
  );
};

const writeRepostInput = async (
  tx: TransactionClient,
  repost: RepostRow,
  input: RepostInput,
): Promise<RepostRow> => {
  if (input.posterR2Key !== undefined) assertPosterKeyBelongsToRepost(repost.id, input.posterR2Key);
  const patch = buildRepostPatch(repost, input);
  await assertPublishedRepostStaysComplete(tx, repost, patch, input);
  await assertWrittenLinksFree(tx, repost.id, patch);

  const [saved] = await tx
    .update(competitions)
    .set(patch)
    .where(eq(competitions.id, repost.id))
    .returning();
  if (!saved) throw new RepostError("repost_not_found", 404, "Repost tidak ditemukan.");

  if (input.topics !== undefined) await replaceTopics(tx, repost.id, input.topics);
  if (input.contacts !== undefined) await replaceContacts(tx, repost.id, input.contacts);
  if (input.firstPlaceAmount !== undefined) {
    await replaceFirstPlacePrize(tx, repost.id, input.firstPlaceAmount);
  }
  return saved;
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
      return await withLinkViolationAsRefusal(() =>
        db.transaction(async (tx) => {
          const actor = await resolvePlatformOpsActor(tx, actorUserId);
          const empty = await insertEmptyStaffDraft(tx, actorUserId, slug, input.title ?? "", now);
          const saved = await writeRepostInput(tx, empty, input);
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

/** Saves fields of a draft or a published repost. A published one must stay complete. */
export const updateRepost = (
  actorUserId: string,
  competitionId: string,
  input: RepostInput,
  db: Database = getDb(),
): Promise<RepostRow> =>
  runStaffRepostMutation(actorUserId, competitionId, db, async (context) => {
    if (context.repost.takenDownAt !== null) {
      throw new RepostError("repost_already_taken_down", 409, "Repost ini sudah diturunkan.");
    }
    const saved = await writeRepostInput(context.tx, context.repost, input);
    await writeAuditRow(context, REPOST_AUDIT_EVENTS.updated, {
      metadata: { fields: Object.keys(input) },
    });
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
        fields: ["registrationEnd"],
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
  const missing = findMissingPublishFields(repost, await countTopics(tx, repost.id));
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
    if (repost.takenDownAt !== null) {
      throw new RepostError("repost_already_taken_down", 409, "Repost ini sudah diturunkan.");
    }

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
  topics: CompetitionTopic[];
  contacts: { name: string; phone: string | null; roleLabel: string | null }[];
  firstPlaceAmount: number | null;
};

const readFirstPlaceAmount = async (
  db: Database,
  competitionId: string,
): Promise<number | null> => {
  const [prize] = await db
    .select({ cashAmount: competitionPrizes.cashAmount })
    .from(competitionPrizes)
    .where(eq(competitionPrizes.competitionId, competitionId))
    .orderBy(asc(competitionPrizes.sortOrder))
    .limit(1);
  return prize?.cashAmount == null ? null : Number(prize.cashAmount);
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
  const contacts = await db
    .select({
      name: repostContacts.name,
      phone: repostContacts.phone,
      roleLabel: repostContacts.roleLabel,
    })
    .from(repostContacts)
    .where(eq(repostContacts.competitionId, competitionId))
    .orderBy(asc(repostContacts.sortOrder));
  return {
    repost,
    topics: await selectTopicsByCompetition(competitionId, db),
    contacts,
    firstPlaceAmount: await readFirstPlaceAmount(db, competitionId),
  };
};
