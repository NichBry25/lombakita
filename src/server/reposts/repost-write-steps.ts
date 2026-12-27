import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-write-steps");

import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { logger } from "@/lib/logger";
import { enqueueCompetitionSearchSync } from "@/server/async/enqueue";
import { isCompetitionAddressTaken } from "@/server/competitions/competition-address";
import {
  buildSlugCandidate,
  isCompetitionSlugUniqueViolation,
  MAX_SLUG_ATTEMPTS,
  slugBaseNamedByTitle,
} from "@/server/competitions/competition-service";
import type { Database } from "@/server/db/client";
import { competitions, competitionContacts } from "@/server/db/schema";
import {
  findMissingCategoryFields,
  latestCategoryClose,
  type RepostCabangInput,
  type RepostCategoryInput,
} from "@/server/reposts/repost-category-fields";
import {
  loadRepostCategories,
  replaceRepostCategories,
} from "@/server/reposts/repost-category-store";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import {
  awardingOrderBreakOf,
  type AwardingOrderBreak,
} from "@/server/reposts/repost-awarding-order";
import {
  buildRepostPatch,
  findMissingLombaFields,
  findMissingPublishFields,
  type RepostContactInput,
  type RepostInput,
  type RepostPatch,
  type RepostRow,
} from "@/server/reposts/repost-fields";
import type { CompetitionImageView } from "@/server/competitions/competition-image-service";
import { assertRepostLinksFree } from "@/server/reposts/repost-link-guard";
import type { TransactionClient } from "@/server/reposts/repost-staff-mutation";

const errorMessageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The search update a write leaves for its route, which starts it after the answer. */
export type SearchSync = { competitionId: string; action: "upsert" | "remove" };

export const searchSyncOf = (
  competitionId: string,
  action: SearchSync["action"] | null,
): SearchSync | null => (action === null ? null : { competitionId, action });

// Called only after the commit: a failed enqueue is logged and never undoes a write that has
// already committed. The promise never rejects, so a route may hand it to after(). The services that
// write a repost leave this call to their routes.
export const requestSearchSync = (
  competitionId: string,
  action: "upsert" | "remove",
): Promise<void> =>
  enqueueCompetitionSearchSync({ competitionId, action }).then(
    () => undefined,
    (error) => {
      logger.error("competition.search-sync.enqueue-failed", {
        competitionId,
        action,
        error: errorMessageOf(error),
      });
    },
  );

// The driver error arrives wrapped, with the database's own error as its cause.
export const isSlugCollision = (error: unknown): boolean =>
  isCompetitionSlugUniqueViolation(error) ||
  (error instanceof Error && isCompetitionSlugUniqueViolation(error.cause));

const SENTENCES = REPOST_VALUE_WORDS.id;

const titleAddressTakenError = (): RepostError =>
  invalidRepostValue("title", SENTENCES.fixed.title_address_taken, {
    reason: "title_address_taken",
  });

// A draft without a usable title gets an address of its own, so untitled drafts never share the few
// numbered addresses of one fallback word. The address follows the title once the draft has one.
const slugBaseOfDraftTitle = (title: string): string =>
  slugBaseNamedByTitle(title) ?? `draf-${randomUUID().slice(0, 8)}`;

/**
 * Runs one attempt per slug candidate of the title and moves to the next candidate when the address
 * is taken in the workspace, by a competition or by an old address that redirects. Each attempt is
 * one transaction, so a unique violation leaves nothing behind and moves on to the next candidate.
 */
export const createDraftWithFreeSlug = async <T>(
  title: string,
  institutionId: string,
  db: Database,
  attempt: (slug: string) => Promise<T>,
): Promise<T> => {
  const baseSlug = slugBaseOfDraftTitle(title);

  for (let candidate = 0; candidate < MAX_SLUG_ATTEMPTS; candidate += 1) {
    const slug = buildSlugCandidate(baseSlug, candidate);
    if (await isCompetitionAddressTaken(db, institutionId, slug)) continue;
    try {
      return await attempt(slug);
    } catch (error) {
      if (isSlugCollision(error)) continue;
      throw error;
    }
  }

  throw titleAddressTakenError();
};

const findFreeSlugOfTitle = async (
  tx: TransactionClient,
  repost: RepostRow,
  titleSlugBase: string,
  institutionId: string = repost.institutionId,
): Promise<string | null> => {
  for (let candidate = 0; candidate < MAX_SLUG_ATTEMPTS; candidate += 1) {
    const slug = buildSlugCandidate(titleSlugBase, candidate);
    if (!(await isCompetitionAddressTaken(tx, institutionId, slug, repost.id))) return slug;
  }
  return null;
};

/** A free address for a draft that moves to another institution, made from its title there. */
export const findFreeDraftAddressIn = async (
  tx: TransactionClient,
  repost: RepostRow,
  institutionId: string,
): Promise<string> => {
  const slug = await findFreeSlugOfTitle(
    tx,
    repost,
    slugBaseOfDraftTitle(repost.title),
    institutionId,
  );
  if (slug === null) throw titleAddressTakenError();
  return slug;
};

// A draft has never had a public address, so its address follows its title until it is first
// published. A published repost keeps the address people already hold.
const addressPatchOfRetitledDraft = async (
  tx: TransactionClient,
  repost: RepostRow,
  patch: RepostPatch,
): Promise<{ slug?: string }> => {
  if (repost.status !== "draft") return {};
  if (patch.title === undefined || patch.title === repost.title) return {};
  const titleSlugBase = slugBaseNamedByTitle(patch.title);
  if (titleSlugBase === null) return {};

  const slug = await findFreeSlugOfTitle(tx, repost, titleSlugBase);
  if (slug === null) throw titleAddressTakenError();
  return { slug };
};

// Two drafts saved at once can pick the same free address. The unique index refuses the second,
// and its poster is told the same thing a taken title tells.
const updateRepostRow = async (
  tx: TransactionClient,
  repostId: string,
  values: RepostPatch,
): Promise<RepostRow> => {
  try {
    const [updated] = await tx
      .update(competitions)
      .set(values)
      .where(eq(competitions.id, repostId))
      .returning();
    if (!updated) throw new RepostError("repost_not_found", 404, "Repost tidak ditemukan.");
    return updated;
  } catch (error) {
    if (isSlugCollision(error)) throw titleAddressTakenError();
    throw error;
  }
};

// Only the keys this save writes are checked against the reposts that hold links: an untouched
// link was checked when it was saved, and the publish checks both link keys again.
const assertWrittenLinksFree = async (
  tx: TransactionClient,
  competitionId: string,
  patch: RepostPatch,
): Promise<void> => {
  const writtenKeys: (string | null)[] = [];
  if ("originalPostUrlKey" in patch) writtenKeys.push(patch.originalPostUrlKey ?? null);
  if ("registrationUrlKey" in patch) writtenKeys.push(patch.registrationUrlKey ?? null);
  await assertRepostLinksFree(tx, competitionId, writtenKeys, "reserving");
};

export const loadRepostContacts = async (
  db: Pick<Database, "select">,
  competitionId: string,
): Promise<RepostContactInput[]> =>
  db
    .select({
      name: competitionContacts.name,
      phone: competitionContacts.phone,
      roleLabel: competitionContacts.roleLabel,
    })
    .from(competitionContacts)
    .where(eq(competitionContacts.competitionId, competitionId))
    .orderBy(asc(competitionContacts.sortOrder));

const contactIdentityOf = (contact: RepostContactInput): string =>
  JSON.stringify([contact.name, contact.phone, contact.roleLabel]);

// A contact whose name, phone and role are unchanged keeps its row, so a takedown request that names
// it still points at it after the poster saves.
const replaceContacts = async (
  tx: TransactionClient,
  competitionId: string,
  contacts: readonly RepostContactInput[],
): Promise<void> => {
  const stored = await tx
    .select({
      id: competitionContacts.id,
      name: competitionContacts.name,
      phone: competitionContacts.phone,
      roleLabel: competitionContacts.roleLabel,
    })
    .from(competitionContacts)
    .where(eq(competitionContacts.competitionId, competitionId))
    .orderBy(asc(competitionContacts.sortOrder));
  const unmatchedIdsByIdentity = new Map<string, string[]>();
  for (const row of stored) {
    const identity = contactIdentityOf(row);
    unmatchedIdsByIdentity.set(identity, [...(unmatchedIdsByIdentity.get(identity) ?? []), row.id]);
  }

  const keptIds = new Set<string>();
  const newContacts: { contact: RepostContactInput; sortOrder: number }[] = [];
  for (const [sortOrder, contact] of contacts.entries()) {
    const matchedId = unmatchedIdsByIdentity.get(contactIdentityOf(contact))?.shift();
    if (matchedId === undefined) {
      newContacts.push({ contact, sortOrder });
      continue;
    }
    keptIds.add(matchedId);
    await tx
      .update(competitionContacts)
      .set({ sortOrder })
      .where(eq(competitionContacts.id, matchedId));
  }

  const removedIds = stored.map((row) => row.id).filter((id) => !keptIds.has(id));
  if (removedIds.length > 0) {
    await tx.delete(competitionContacts).where(inArray(competitionContacts.id, removedIds));
  }
  if (newContacts.length === 0) return;
  await tx.insert(competitionContacts).values(
    newContacts.map(({ contact, sortOrder }) => ({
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

export const changedLombaFields = (repost: RepostRow, patch: RepostPatch): string[] =>
  Object.entries(patch)
    .filter(([field]) => field !== "updatedAt")
    .filter(([field, value]) => !isSameValue(repost[field as keyof RepostRow], value))
    .map(([field]) => field);

type SaveResult = { saved: RepostRow; auditMetadata: Record<string, unknown> };

// A draft is kept only under a name (DEC-0351). An unnamed one exists only while a new form reads a
// poster before its Judul, is listed nowhere, and is deleted when its form is left or by the
// retention purge. A repost that has a name never loses it.
const assertNamedRepostKeepsItsName = (repost: RepostRow, patch: RepostPatch): void => {
  if (repost.title === "" || patch.title === undefined || patch.title !== "") return;
  throw invalidRepostValue("title", SENTENCES.fixed.title_missing, { reason: "title_missing" });
};

const AWARDING_ORDER_REASONS = {
  result: "awards_before_results",
  event_end: "awards_before_event_end",
  event_start: "awards_before_event_start",
  close: "awards_before_close",
} as const satisfies Record<AwardingOrderBreak, string>;

// Compared as WIB calendar dates: the awards date is stored at the start of its day and the event
// end at its last minute, so instants would refuse an awards date on the day the event ends.
const wibStampOrNull = (instant: Date | null): string | null =>
  instant === null ? null : formatWibDateStamp(instant);

/**
 * Refuses an awards date before the result announcement, the event end, the event start or the
 * lomba close.
 */
const assertAwardingDateInOrder = (merged: RepostRow, lombaClose: Date | null): void => {
  const awardingAt = merged.awardingAt;
  if (awardingAt === null) return;
  const orderBreak = awardingOrderBreakOf(formatWibDateStamp(awardingAt), {
    resultDate: wibStampOrNull(merged.resultAnnouncementAt),
    eventEndDate: wibStampOrNull(merged.eventEndAt),
    eventStartDate: wibStampOrNull(merged.eventStartAt),
    latestCloseDate: wibStampOrNull(lombaClose),
  });
  if (orderBreak === null) return;
  const reason = AWARDING_ORDER_REASONS[orderBreak];
  throw invalidRepostValue("awardingDate", SENTENCES.fixed[reason], { reason });
};

// The close this save leaves behind: the latest cabang close of the list it sends, which
// writeLombaCloseFrom writes, or the stored close when it sends no list.
const lombaCloseAfterSave = (repost: RepostRow, input: RepostInput): Date | null => {
  if (input.categories === undefined) return repost.registrationEndAt;
  return latestCategoryClose(input.categories)?.at ?? null;
};

export const writeRepostInput = async (
  tx: TransactionClient,
  repost: RepostRow,
  input: RepostInput,
): Promise<SaveResult> => {
  const patch = buildRepostPatch(repost, input);
  assertNamedRepostKeepsItsName(repost, patch);
  assertPublishedRepostStaysComplete(repost, patch, input);
  const lombaClose = lombaCloseAfterSave(repost, input);
  assertAwardingDateInOrder({ ...repost, ...patch } as RepostRow, lombaClose);
  await assertWrittenLinksFree(tx, repost.id, patch);

  const changedFields = changedLombaFields(repost, patch);
  const addressPatch = await addressPatchOfRetitledDraft(tx, repost, patch);
  let saved = await updateRepostRow(tx, repost.id, { ...patch, ...addressPatch });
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
 * Turns a complete draft live. The link check takes the locks of both keys and looks at the live
 * listings, so two drafts that reach the same link through different columns publish one at a time.
 */
export const publishRepostDraft = async (
  tx: TransactionClient,
  repost: RepostRow,
  now: Date,
): Promise<RepostRow> => {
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
  return published;
};

export type RepostEditDetail = {
  repost: RepostRow;
  categories: RepostCabangInput[];
  contacts: RepostContactInput[];
  images: CompetitionImageView[];
};
