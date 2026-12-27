import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-write-steps");

import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, notExists } from "drizzle-orm";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { logger } from "@/lib/logger";
import { categoryFieldKey } from "@/lib/reposts/repost-field-labels";
import { enqueueCompetitionSearchSync } from "@/server/async/enqueue";
import { isCompetitionAddressTaken } from "@/server/competitions/competition-address";
import {
  buildSlugCandidate,
  isCompetitionSlugUniqueViolation,
  MAX_SLUG_ATTEMPTS,
  slugBaseNamedByTitle,
} from "@/server/competitions/competition-service";
import type { Database } from "@/server/db/client";
import {
  competitions,
  competitionCategories,
  competitionCategoryTopics,
  competitionContacts,
  repostGuidebookFiles,
} from "@/server/db/schema";
import { viewRepostCabang } from "@/server/reposts/repost-cabang-view";
import {
  carriesOwnValues,
  findMissingCategoryFields,
  latestCategoryClose,
  wibStampOrNull,
  type RepostCabangInput,
  type RepostCategoryInput,
} from "@/server/reposts/repost-category-fields";
import {
  loadRepostCategories,
  replaceRepostCategories,
} from "@/server/reposts/repost-category-store";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import {
  listGuidebookFileIdsNamedByCabang,
  removeUnnamedGuidebookFiles,
  type RepostGuidebookFileRow,
  type StoredGuidebookObject,
} from "@/server/reposts/repost-guidebook-store";
import {
  awardingOrderBreakOf,
  type AwardingOrderBreak,
} from "@/server/reposts/repost-awarding-order";
import {
  buildRepostPatch,
  findMissingLombaFields,
  findMissingPublishFields,
  mirrorColumnsOfFirstCabang,
  type RepostContactInput,
  type RepostInput,
  type RepostPatch,
  type RepostRow,
} from "@/server/reposts/repost-fields";
import type { CompetitionImageView } from "@/server/competitions/competition-image-service";
import {
  assertRepostLinksFree,
  assertStoredRepostLinksFree,
  loadStoredCabangLinks,
} from "@/server/reposts/repost-link-guard";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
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

const TITLE_ADDRESS_TAKEN_MESSAGE = "Judul ini sudah dipakai. Ubah judul lalu coba lagi.";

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

  throw invalidRepostValue("title", TITLE_ADDRESS_TAKEN_MESSAGE);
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
  if (slug === null) throw invalidRepostValue("title", TITLE_ADDRESS_TAKEN_MESSAGE);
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
  if (slug === null) throw invalidRepostValue("title", TITLE_ADDRESS_TAKEN_MESSAGE);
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
    if (isSlugCollision(error)) throw invalidRepostValue("title", TITLE_ADDRESS_TAKEN_MESSAGE);
    throw error;
  }
};

// The sign-up keys a repost already holds. A draft holds none, so each key it writes is checked.
const loadHeldRegistrationKeys = async (
  tx: TransactionClient,
  repost: RepostRow,
): Promise<ReadonlySet<string | null>> => {
  if (repost.status === "draft") return new Set();
  const cabang =
    repost.cabangFieldsMovedAt === null ? [] : await loadStoredCabangLinks(tx, repost.id);
  return new Set([repost.registrationUrlKey, ...cabang.map((entry) => entry.linkKey)]);
};

// Only the keys this save adds are checked against the reposts that hold links: an untouched link
// was checked when it was saved, and the publish checks every link again. So a later listing that
// repeats a sign-up link never locks the saves of the one that held it.
const assertWrittenLinksFree = async (
  tx: TransactionClient,
  repost: RepostRow,
  patch: RepostPatch,
  cabangWithOwnValues: readonly RepostCabangInput[],
): Promise<void> => {
  const heldKeys = await loadHeldRegistrationKeys(tx, repost);
  const unlessHeld = (key: string | null): string | null => (heldKeys.has(key) ? null : key);
  const writtenKeys = [
    patch.originalPostUrlKey ?? null,
    unlessHeld(patch.registrationUrlKey ?? null),
  ];
  const cabangLinks = cabangWithOwnValues.map(({ title, registrationUrl }) => {
    const linkKey = registrationUrl ? repostLinkKey(registrationUrl) : null;
    return { title, linkKey: unlessHeld(linkKey) };
  });
  await assertRepostLinksFree(tx, repost.id, writtenKeys, cabangLinks);
};

const assertGuidebookFilesBelongToRepost = async (
  tx: TransactionClient,
  competitionId: string,
  categories: readonly RepostCabangInput[],
): Promise<void> => {
  const namedFiles = categories.flatMap(({ guidebookFileId }, position) =>
    guidebookFileId ? [{ id: guidebookFileId, position }] : [],
  );
  if (namedFiles.length === 0) return;
  const namedIds = namedFiles.map((file) => file.id);
  const rows = await tx
    .select({ id: repostGuidebookFiles.id })
    .from(repostGuidebookFiles)
    .where(
      and(
        eq(repostGuidebookFiles.competitionId, competitionId),
        inArray(repostGuidebookFiles.id, namedIds),
      ),
    );
  const ownIds = new Set(rows.map((row) => row.id));
  const foreignFile = namedFiles.find((file) => !ownIds.has(file.id));
  if (!foreignFile) return;
  throw invalidRepostValue(
    categoryFieldKey(foreignFile.position, "guidebookFileId"),
    "Berkas buku panduan tidak ditemukan pada repost ini.",
  );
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
// the save carries a new list. A repost that is taken down need not be complete, so a removal always
// goes through.
const assertPublishedRepostStaysComplete = (
  repost: RepostRow,
  patch: RepostPatch,
  input: RepostInput,
): void => {
  if (repost.status !== "published" || repost.takenDownAt !== null) return;
  const merged = { ...repost, ...patch } as RepostRow;
  const missing = findMissingLombaFields(merged);
  if (input.categories !== undefined) {
    const valuesStandOnCabang = merged.cabangFieldsMovedAt !== null;
    missing.push(...findMissingCategoryFields(input.categories, valuesStandOnCabang));
  }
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

// Columns the server sets for itself, which no one typed.
const SERVER_SET_COLUMNS = new Set(["updatedAt", "cabangFieldsMovedAt"]);

export const changedLombaFields = (repost: RepostRow, patch: RepostPatch): string[] =>
  Object.entries(patch)
    .filter(([field]) => !SERVER_SET_COLUMNS.has(field))
    .filter(([field, value]) => !isSameValue(repost[field as keyof RepostRow], value))
    .map(([field]) => field);

// A cabang with no topic is stored as one whose post states none. The request reader leaves the
// flag as sent, because the reading proposal reads its cabang through the same reader.
const withTopicsNotStatedFromTopics = (input: RepostInput): RepostInput => {
  if (input.categories === undefined) return input;
  const categories = input.categories.map((category) => ({
    ...category,
    topicsNotStated: category.topics.length === 0,
  }));
  return { ...input, categories };
};

// The row repeats the first cabang of a save whose values stand on the cabang.
const patchWithCabangMirror = (
  patch: RepostPatch,
  categories: readonly RepostCabangInput[],
): RepostPatch => {
  const [first] = categories;
  if (!first) return patch;
  return { ...patch, ...mirrorColumnsOfFirstCabang(first, new Date()) };
};

// The names of the fields in which two cabang lists differ, compared position by position.
const differingCabangFields = (
  before: readonly RepostCabangInput[],
  after: readonly RepostCabangInput[],
): string[] => {
  const fields = new Set<string>();
  const positions = Math.max(before.length, after.length);
  for (let position = 0; position < positions; position += 1) {
    const stored: Record<string, unknown> = before[position] ?? {};
    const sent: Record<string, unknown> = after[position] ?? {};
    for (const field of Object.keys({ ...stored, ...sent })) {
      const storedValue = JSON.stringify(stored[field] ?? null);
      const sentValue = JSON.stringify(sent[field] ?? null);
      if (storedValue !== sentValue) fields.add(field);
    }
  }
  return [...fields].sort();
};

type SaveResult = {
  saved: RepostRow;
  auditMetadata: Record<string, unknown>;
  // The files whose rows this save deleted. The caller deletes their objects once it has committed.
  removedGuidebookFiles: StoredGuidebookObject[];
};

// A draft is kept only under a name (DEC-0351). An unnamed one exists only while a new form reads a
// poster before its Judul, is listed nowhere, and is deleted when its form is left or by the
// retention purge. A repost that has a name never loses it.
const assertNamedRepostKeepsItsName = (repost: RepostRow, patch: RepostPatch): void => {
  if (repost.title === "" || patch.title === undefined || patch.title !== "") return;
  throw invalidRepostValue("title", "Judul wajib diisi.");
};

const AWARDING_ORDER_SENTENCES: Record<AwardingOrderBreak, string> = {
  result: "Penganugerahan harus pada atau setelah pengumuman hasil.",
  event_end: "Penganugerahan harus pada atau setelah acara selesai.",
  event_start: "Penganugerahan harus pada atau setelah acara mulai.",
  close: "Penganugerahan harus pada atau setelah pendaftaran ditutup.",
};

/**
 * Refuses an awards date before the result announcement, the event end, the event start or the
 * lomba close.
 */
const assertAwardingDateInOrder = (merged: RepostRow, lombaClose: Date | null): void => {
  const awardingAt = merged.awardingAt;
  if (awardingAt === null) return;
  // Compared as WIB calendar dates: the awards date is stored at the start of its day and the event
  // end at its last minute, so instants would refuse an awards date on the day the event ends.
  const orderBreak = awardingOrderBreakOf(formatWibDateStamp(awardingAt), {
    resultDate: wibStampOrNull(merged.resultAnnouncementAt),
    eventEndDate: wibStampOrNull(merged.eventEndAt),
    eventStartDate: wibStampOrNull(merged.eventStartAt),
    latestCloseDate: wibStampOrNull(lombaClose),
  });
  if (orderBreak === null) return;
  throw invalidRepostValue("awardingDate", AWARDING_ORDER_SENTENCES[orderBreak]);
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
  requested: RepostInput,
): Promise<SaveResult> => {
  const input = withTopicsNotStatedFromTopics(requested);
  const holdsValuesOnCabang = input.categories?.some(carriesOwnValues) ?? false;
  const cabangWithOwnValues = holdsValuesOnCabang ? (input.categories ?? []) : [];
  const requestedPatch = buildRepostPatch(repost, input);
  const patch = patchWithCabangMirror(requestedPatch, cabangWithOwnValues);
  assertNamedRepostKeepsItsName(repost, patch);
  assertPublishedRepostStaysComplete(repost, patch, input);
  const lombaClose = lombaCloseAfterSave(repost, input);
  assertAwardingDateInOrder({ ...repost, ...patch } as RepostRow, lombaClose);
  await assertGuidebookFilesBelongToRepost(tx, repost.id, cabangWithOwnValues);
  await assertWrittenLinksFree(tx, repost, patch, cabangWithOwnValues);

  const changedFields = changedLombaFields(repost, requestedPatch);
  // Read before the row is written, which may move where the values of the stored cabang stand.
  const storedCabang =
    input.categories === undefined ? [] : await loadRepostCategories(tx, repost.id);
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
  let removedGuidebookFiles: StoredGuidebookObject[] = [];
  if (input.categories !== undefined) {
    // Only a file the stored cabang named is deleted, so a file attached and not yet named stays.
    const namedBefore = await listGuidebookFileIdsNamedByCabang(tx, repost.id);
    await replaceRepostCategories(tx, repost.id, input.categories);
    removedGuidebookFiles = await removeUnnamedGuidebookFiles(tx, repost.id, namedBefore);
    saved = await writeLombaCloseFrom(tx, repost.id, input.categories);
    const before = holdsValuesOnCabang ? viewRepostCabang(repost, storedCabang) : storedCabang;
    const cabangFields = differingCabangFields(before, input.categories);
    if (before.length !== input.categories.length || cabangFields.length > 0) {
      auditMetadata.cabang = { before: before.length, after: input.categories.length };
      auditMetadata.cabangFields = cabangFields;
    }
  }

  auditMetadata.fields = changedFields;
  return { saved, auditMetadata, removedGuidebookFiles };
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

// The database refuses to publish a cabang that has no topic and does not say that none is stated.
const markTopiclessCabangAsNotStated = async (
  tx: TransactionClient,
  competitionId: string,
): Promise<void> => {
  const topicOfCabang = tx
    .select({ categoryId: competitionCategoryTopics.categoryId })
    .from(competitionCategoryTopics)
    .where(eq(competitionCategoryTopics.categoryId, competitionCategories.id));
  await tx
    .update(competitionCategories)
    .set({ topicsNotStated: true })
    .where(and(eq(competitionCategories.competitionId, competitionId), notExists(topicOfCabang)));
};

/**
 * Turns a complete draft live. The link check takes the lock of every key the draft holds, so two
 * drafts that reach the same link through different columns publish one at a time.
 */
export const publishRepostDraft = async (
  tx: TransactionClient,
  repost: RepostRow,
  now: Date,
): Promise<RepostRow> => {
  await assertPublishable(tx, repost, now);
  await assertStoredRepostLinksFree(tx, repost);
  await markTopiclessCabangAsNotStated(tx, repost.id);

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
  guidebookFiles: RepostGuidebookFileRow[];
};
