import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-write-steps");

import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, notExists } from "drizzle-orm";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { logger } from "@/lib/logger";
import { categoryFieldKey, guidebookFieldKey } from "@/lib/reposts/repost-field-labels";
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
  findMissingCategoryFields,
  latestCategoryClose,
  type RepostCabangInput,
  type RepostCategoryInput,
} from "@/server/reposts/repost-category-fields";
import {
  loadRepostCategories,
  replaceRepostCategories,
} from "@/server/reposts/repost-category-store";
import { invalidRepostValue, outdatedPageError, RepostError } from "@/server/reposts/repost-error";
import {
  assertGuidebookListWithinLimit,
  assertNewGuidebookNamesHoldNoLink,
  loadRepostGuidebooks,
  writeRepostGuidebooks,
  type RepostGuidebookInput,
} from "@/server/reposts/repost-guidebook-list";
import {
  listNamedGuidebookFileIds,
  removeUnnamedGuidebookFiles,
  type RepostGuidebookFileRow,
  type StoredGuidebookObject,
} from "@/server/reposts/repost-guidebook-store";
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
  type LinkCheckOptions,
} from "@/server/reposts/repost-link-guard";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import type { TransactionClient } from "@/server/reposts/repost-staff-mutation";
import {
  loadRepostStages,
  replaceRepostStages,
  type RepostStageInput,
} from "@/server/reposts/repost-stages";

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

export const isSlugCollision = (error: unknown): boolean => isCompetitionSlugUniqueViolation(error);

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
  options: LinkCheckOptions,
): Promise<void> => {
  const heldKeys = await loadHeldRegistrationKeys(tx, repost);
  const unlessHeld = (key: string | null): string | null => (heldKeys.has(key) ? null : key);
  const writtenKeys = [patch.originalPostUrlKey ?? null];
  const cabangLinks = cabangWithOwnValues.map(({ title, registrationUrl }) => {
    const linkKey = registrationUrl ? repostLinkKey(registrationUrl) : null;
    return { title, linkKey: unlessHeld(linkKey) };
  });
  await assertRepostLinksFree(tx, repost.id, writtenKeys, cabangLinks, options);
};

// A file a request names, with the request key that names it.
type NamedFile = { id: string; fieldKey: string };

const filesNamedByCabang = (categories: readonly RepostCabangInput[]): NamedFile[] =>
  categories.flatMap(({ guidebookFileId }, position) => {
    if (!guidebookFileId) return [];
    return [{ id: guidebookFileId, fieldKey: categoryFieldKey(position, "guidebookFileId") }];
  });

const filesNamedByList = (guidebooks: readonly RepostGuidebookInput[]): NamedFile[] =>
  guidebooks.flatMap(({ fileId }, position) => {
    if (fileId === null) return [];
    return [{ id: fileId, fieldKey: guidebookFieldKey(position, "fileId") }];
  });

const assertGuidebookFilesBelongToRepost = async (
  tx: TransactionClient,
  competitionId: string,
  namedFiles: readonly NamedFile[],
): Promise<void> => {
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
  throw invalidRepostValue(foreignFile.fieldKey, SENTENCES.fixed.guidebook_not_found, {
    reason: "guidebook_not_found",
  });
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

/**
 * Whether a save asks each cabang of a live repost how to register. A staff correction does not,
 * so a repost that is live without that can still be corrected.
 */
export type SignUpPathRule = "ask_each_cabang" | "do_not_ask";

// Read before the write, because the table's own check would answer a half-empty published row with
// a raw constraint error. The stored cabang are checked only when the save changes the cabang or the
// guidebook list. A repost that is taken down need not be complete, so a removal always goes
// through.
const assertPublishedRepostStaysComplete = (
  repost: RepostRow,
  patch: RepostPatch,
  input: RepostInput,
  storedCabang: readonly RepostCabangInput[],
  signUpPathRule: SignUpPathRule,
): void => {
  if (repost.status !== "published" || repost.takenDownAt !== null) return;
  const merged = { ...repost, ...patch } as RepostRow;
  const missing = findMissingLombaFields(merged);
  const sendsContent = input.categories !== undefined || input.guidebooks !== undefined;
  if (sendsContent) {
    const cabang = input.categories ?? storedCabang;
    const valuesStandOnCabang = merged.cabangFieldsMovedAt !== null;
    const asksForSignUpPath = valuesStandOnCabang && signUpPathRule === "ask_each_cabang";
    missing.push(...findMissingCategoryFields(cabang, asksForSignUpPath));
  }
  if (missing.length > 0) throw publishedIncompleteError(missing);
};

// A page opened before a cabang held a text on how to register sends no key for it. A save replaces
// every cabang, so the stored text of the cabang at the same position with the same title is carried
// over, and a save that would lose a text in any other way is refused.
export const withStoredInstructionsKept = (
  input: RepostInput,
  storedCabang: readonly RepostCabangInput[],
): RepostInput => {
  const sent = input.categories;
  if (sent === undefined) return input;
  if (sent.every((cabang) => cabang.registrationInstructions !== undefined)) return input;
  const losesText = storedCabang.some((stored, position) => {
    if (!stored.registrationInstructions) return false;
    const cabang = sent[position];
    if (cabang === undefined) return true;
    return cabang.registrationInstructions === undefined && cabang.title !== stored.title;
  });
  if (losesText) throw outdatedPageError();
  const categories = sent.map((cabang, position) => {
    if (cabang.registrationInstructions !== undefined) return cabang;
    const registrationInstructions = storedCabang[position]?.registrationInstructions ?? null;
    return { ...cabang, registrationInstructions };
  });
  return { ...input, categories };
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
const SERVER_SET_COLUMNS = new Set(["updatedAt"]);

// A column that is listed under the name of the request key that settles it.
const LISTED_FIELD_NAMES: Partial<Record<string, string>> = {
  organizerWebsiteTypedUrl: "organizerWebsiteTyped",
};

export const changedLombaFields = (repost: RepostRow, patch: RepostPatch): string[] =>
  Object.entries(patch)
    .filter(([field]) => !SERVER_SET_COLUMNS.has(field))
    .filter(([field, value]) => !isSameValue(repost[field as keyof RepostRow], value))
    .map(([field]) => LISTED_FIELD_NAMES[field] ?? field);

/**
 * The fields the audit entry of a new repost lists: the keys of the request, with the typed website
 * flag only when a typed address was stored.
 */
export const fieldsListedForNewRepost = (input: RepostInput, saved: RepostRow): string[] =>
  Object.keys(input).filter(
    (field) => field !== "organizerWebsiteTyped" || saved.organizerWebsiteTypedUrl !== null,
  );

// A cabang with no topic is stored as one whose post states none. The request reader reads the flag
// as false, because the reading proposal reads its cabang through the same reader.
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

// Replaces the stored stages and says whether the sent list differs from them.
const replaceStagesAndReportChange = async (
  tx: TransactionClient,
  competitionId: string,
  stages: readonly RepostStageInput[],
): Promise<boolean> => {
  const stored = await loadRepostStages(tx, competitionId);
  await replaceRepostStages(tx, competitionId, stages);
  return JSON.stringify(stored) !== JSON.stringify(stages);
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
  throw invalidRepostValue("title", SENTENCES.fixed.title_missing, { reason: "title_missing" });
};

type SaveRules = LinkCheckOptions & { signUpPathRule?: SignUpPathRule };

export const writeRepostInput = async (
  tx: TransactionClient,
  repost: RepostRow,
  requested: RepostInput,
  { signUpPathRule = "ask_each_cabang", isStaffWrite = false }: SaveRules = {},
): Promise<SaveResult> => {
  const sendsContent = requested.categories !== undefined || requested.guidebooks !== undefined;
  // Read before the row is written, which may move where the values of the stored cabang stand.
  const storedCabang = sendsContent ? await loadRepostCategories(tx, repost.id) : [];
  const input = withStoredInstructionsKept(withTopicsNotStatedFromTopics(requested), storedCabang);
  // Read before the cabang are written, which may empty the old values the list is read from.
  const storedGuidebooks =
    input.guidebooks === undefined ? [] : await loadRepostGuidebooks(tx, repost.id);
  // Each cabang a save sends holds its own values.
  const cabangWithOwnValues = input.categories ?? [];
  const holdsValuesOnCabang = cabangWithOwnValues.length > 0;
  const requestedPatch = buildRepostPatch(repost, input);
  const patch = patchWithCabangMirror(requestedPatch, cabangWithOwnValues);
  assertNamedRepostKeepsItsName(repost, patch);
  assertPublishedRepostStaysComplete(repost, patch, input, storedCabang, signUpPathRule);
  assertGuidebookListWithinLimit(input.guidebooks ?? [], storedGuidebooks);
  assertNewGuidebookNamesHoldNoLink(input.guidebooks ?? [], storedGuidebooks);
  await assertGuidebookFilesBelongToRepost(tx, repost.id, filesNamedByCabang(cabangWithOwnValues));
  await assertGuidebookFilesBelongToRepost(tx, repost.id, filesNamedByList(input.guidebooks ?? []));
  await assertWrittenLinksFree(tx, repost, patch, cabangWithOwnValues, { isStaffWrite });

  const changedFields = changedLombaFields(repost, requestedPatch);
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
  if (input.stages !== undefined) {
    const stagesChanged = await replaceStagesAndReportChange(tx, repost.id, input.stages);
    if (stagesChanged) changedFields.push("stages");
  }
  // Only a file that was named before is deleted, so a file attached and not yet named stays.
  const namedBefore = sendsContent ? await listNamedGuidebookFileIds(tx, repost.id) : [];
  if (input.categories !== undefined) {
    await replaceRepostCategories(tx, repost.id, input.categories);
  }
  if (input.guidebooks !== undefined) {
    if (JSON.stringify(storedGuidebooks) !== JSON.stringify(input.guidebooks)) {
      changedFields.push("guidebooks");
    }
    await writeRepostGuidebooks(tx, repost.id, input.guidebooks);
    saved = { ...saved, guidebookUrl: null };
  }
  const removedGuidebookFiles = await removeUnnamedGuidebookFiles(tx, repost.id, namedBefore);
  if (input.categories !== undefined) {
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
 * Turns a complete draft live and empties its review notes. The link check takes the lock of every
 * key the draft holds, so two drafts that reach the same link through different columns publish one
 * at a time.
 */
export const publishRepostDraft = async (
  tx: TransactionClient,
  repost: RepostRow,
  now: Date,
  options: LinkCheckOptions = {},
): Promise<RepostRow> => {
  await assertPublishable(tx, repost, now);
  await assertStoredRepostLinksFree(tx, repost, options);
  await markTopiclessCabangAsNotStated(tx, repost.id);

  const [published] = await tx
    .update(competitions)
    .set({ status: "published", publishedAt: now, updatedAt: now, workerReviewNotes: null })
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
  guidebooks: RepostGuidebookInput[];
  stages: RepostStageInput[];
};
