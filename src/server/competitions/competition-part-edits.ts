import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-part-edits");

import { and, desc, eq, ne, sql } from "drizzle-orm";
import {
  assertCompetitionAccess,
  assertCompetitionNotFrozenForOrganizer,
  type CompetitionRow,
} from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import type { Database } from "@/server/db/client";
import {
  competitionPartEdits,
  competitions,
  userProfiles,
  users,
  type CompetitionPart,
} from "@/server/db/schema";
import {
  lockActorUsersRowShared,
  type CompetitionRowLockStrength,
} from "@/server/host-trust/host-check-drafts";

const CHANGED_BY_OTHER_MESSAGE =
  "Bagian ini berubah setelah Anda membuka halaman ini. Isian Anda belum disimpan.";

const CHANGED_SINCE_SEEN_MESSAGE =
  "Isi lomba berubah setelah Anda membuka halaman ini. Lomba masih berupa draf.";

export type CompetitionPartKey = {
  competitionId: string;
  part: CompetitionPart;
  // The cabang for the prizes, the competition for every other part.
  scopeId: string;
};

export type CompetitionPartSave = CompetitionPartKey & {
  actorUserId: string;
  // The edited_at the caller read when it opened the part, null when the part had none. Undefined
  // comes from a page that does not send it, and such a save is asked nothing.
  seenEditedAt: string | null | undefined;
};

// Read it from the request body before the parse, which drops unknown keys.
export const readSeenEditedAt = (body: unknown): string | null | undefined => {
  if (typeof body !== "object" || body === null || !("seenEditedAt" in body)) return undefined;
  return typeof body.seenEditedAt === "string" ? body.seenEditedAt : null;
};

// Read it from the request body of a publish, as readSeenEditedAt is read for a save.
export const readSeenLastEditedAt = (body: unknown): string | null | undefined => {
  if (typeof body !== "object" || body === null || !("seenLastEditedAt" in body)) return undefined;
  return typeof body.seenLastEditedAt === "string" ? body.seenLastEditedAt : null;
};

const partEditOf = (key: CompetitionPartKey) =>
  and(
    eq(competitionPartEdits.competitionId, key.competitionId),
    eq(competitionPartEdits.part, key.part),
    eq(competitionPartEdits.scopeId, key.scopeId),
  );

const readPartEdit = async (db: Database, key: CompetitionPartKey) => {
  const [edit] = await db
    .select({
      editorUserId: competitionPartEdits.editorUserId,
      editedAt: competitionPartEdits.editedAt,
    })
    .from(competitionPartEdits)
    .where(partEditOf(key));
  return edit ?? null;
};

/** What a read of the editor answers for its part. Read it before the content, never after it. */
export const readPartEditedAt = async (
  db: Database,
  key: CompetitionPartKey,
): Promise<string | null> => {
  const edit = await readPartEdit(db, key);
  return edit?.editedAt.toISOString() ?? null;
};

/**
 * The latest edit of any part of a competition, null when no part has one. Read it before the
 * content, never after it.
 */
export const readCompetitionLastEditedAt = async (
  db: Database,
  competitionId: string,
): Promise<string | null> => {
  const [latest] = await db
    .select({ editedAt: competitionPartEdits.editedAt })
    .from(competitionPartEdits)
    .where(eq(competitionPartEdits.competitionId, competitionId))
    .orderBy(desc(competitionPartEdits.editedAt))
    .limit(1);
  return latest?.editedAt.toISOString() ?? null;
};

// Every part edited when the seen time is null. A time that is no date names no part.
const readPartsEditedAfter = async (
  db: Database,
  competitionId: string,
  seenLastEditedAt: string | null,
): Promise<CompetitionPart[]> => {
  const edits = await db
    .select({ part: competitionPartEdits.part, editedAt: competitionPartEdits.editedAt })
    .from(competitionPartEdits)
    .where(eq(competitionPartEdits.competitionId, competitionId));
  // Compared as milliseconds, the precision of the time the page was given.
  const seenTime = seenLastEditedAt === null ? -Infinity : Date.parse(seenLastEditedAt);
  const laterEdits = edits.filter((edit) => edit.editedAt.getTime() > seenTime);
  return [...new Set(laterEdits.map((edit) => edit.part))];
};

/**
 * Refuses a publish of content that changed after the caller's page loaded it, whoever saved it. An
 * undefined time asks nothing. The caller holds the competition row, so the answer holds until its
 * transaction ends.
 *
 * Throws CompetitionError 409 competition_changed_since_seen.
 */
export const assertNothingEditedSince = async (
  tx: Database,
  competitionId: string,
  seenLastEditedAt: string | null | undefined,
): Promise<void> => {
  if (seenLastEditedAt === undefined) return;
  const lastEditedAt = await readCompetitionLastEditedAt(tx, competitionId);
  if (lastEditedAt === seenLastEditedAt) return;
  const changedParts = await readPartsEditedAfter(tx, competitionId, seenLastEditedAt);
  throw new CompetitionError("competition_changed_since_seen", 409, CHANGED_SINCE_SEEN_MESSAGE, {
    changedParts,
  });
};

// Undefined for an account that is deactivated or missing.
const readEditorName = async (
  db: Database,
  editorUserId: string | null,
): Promise<string | undefined> => {
  if (editorUserId === null) return undefined;
  const [editor] = await db
    .select({ name: sql<string>`coalesce(${userProfiles.displayName}, ${users.username})` })
    .from(users)
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(and(eq(users.id, editorUserId), ne(users.status, "deactivated")));
  return editor?.name;
};

/**
 * Leaves the part's last edit without an editor and keeps its time, so that a save of any account is
 * asked about it. For a write that the person's own open page has not seen.
 */
export const clearEditorOfPart = async (tx: Database, key: CompetitionPartKey): Promise<void> => {
  await tx.update(competitionPartEdits).set({ editorUserId: null }).where(partEditOf(key));
};

/**
 * Refuses a save over an edit that the caller has not seen, unless its own account made it. It takes
 * no lock, so only saveUnlessColleagueChangedPart makes the answer hold until the write.
 *
 * Throws CompetitionError 409 competition_changed_by_other.
 */
export const assertColleagueEditSeen = async (
  db: Database,
  save: CompetitionPartSave,
): Promise<void> => {
  if (save.seenEditedAt === undefined) return;
  const edit = await readPartEdit(db, save);
  if (edit === null || edit.editorUserId === save.actorUserId) return;
  const editedAt = edit.editedAt.toISOString();
  if (editedAt === save.seenEditedAt) return;
  const editorName = await readEditorName(db, edit.editorUserId);
  throw new CompetitionError("competition_changed_by_other", 409, CHANGED_BY_OTHER_MESSAGE, {
    editorName,
    editedAt,
    part: save.part,
  });
};

const recordPartEdit = async (tx: Database, save: CompetitionPartSave): Promise<void> => {
  const editedAt = sql`clock_timestamp()`;
  await tx
    .insert(competitionPartEdits)
    .values({
      competitionId: save.competitionId,
      part: save.part,
      scopeId: save.scopeId,
      editorUserId: save.actorUserId,
      editedAt,
    })
    .onConflictDoUpdate({
      target: [
        competitionPartEdits.competitionId,
        competitionPartEdits.part,
        competitionPartEdits.scopeId,
      ],
      set: { editorUserId: save.actorUserId, editedAt },
    });
};

export type PartWrite<Result> = {
  result: Result;
  // False leaves the part's last editor as it was.
  changedThePart: boolean;
};

type PartSaveOptions = {
  // key_update for a write that changes the slug.
  lockStrength?: CompetitionRowLockStrength;
  // For a save that checks the freeze before its transaction and not inside its write.
  refusesFrozenCompetition?: boolean;
  // Refuses a removed host who would change what the public reads on the row as it is now.
  assertPublicFieldsKept?: (competition: CompetitionRow) => Promise<unknown>;
};

/**
 * Runs one save of a part inside the caller's transaction: it locks the caller's users row and the
 * competition row in every status, checks again that the caller may still save, asks about a
 * colleague's edit, runs the write and notes the caller as the last editor. The write is handed the
 * competition as it stands under the lock. A caller that holds the participation lock takes it first.
 *
 * Throws, all before the write runs: AccessError 403 for a caller who is no longer owner or staff,
 * CompetitionError for a competition that is gone or frozen, what assertPublicFieldsKept throws, and
 * CompetitionError 409 competition_changed_by_other.
 */
export const saveUnlessColleagueChangedPart = async <Result>(
  tx: Database,
  save: CompetitionPartSave,
  writePart: (competition: CompetitionRow) => Promise<PartWrite<Result>>,
  {
    lockStrength = "no_key_update",
    refusesFrozenCompetition = false,
    assertPublicFieldsKept,
  }: PartSaveOptions = {},
): Promise<Result> => {
  await lockActorUsersRowShared(tx, save.actorUserId);
  await tx
    .select({ id: competitions.id })
    .from(competitions)
    .where(eq(competitions.id, save.competitionId))
    .for(lockStrength === "key_update" ? "update" : "no key update");
  // The checks made before the lock are repeated here: what they read may have changed during the
  // wait, and a caller who may no longer save is not told a colleague's name.
  const { competition } = await assertCompetitionAccess(
    save.actorUserId,
    save.competitionId,
    "member",
    tx,
  );
  if (refusesFrozenCompetition) assertCompetitionNotFrozenForOrganizer(competition);
  await assertPublicFieldsKept?.(competition);
  await assertColleagueEditSeen(tx, save);

  const { result, changedThePart } = await writePart(competition);

  if (changedThePart) await recordPartEdit(tx, save);
  return result;
};
