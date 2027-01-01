import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-store");

import { and, eq, isNull, ne } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { competitions, institutions } from "@/server/db/schema";
import { canEditRepost, type RepostEditor } from "@/server/reposts/repost-access";
import { RepostError } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";

export type RepostDb = Pick<Database, "select" | "update" | "insert" | "delete" | "execute">;

const REPOST_NOT_FOUND_MESSAGE = "Repost tidak ditemukan.";
const REPOST_CLAIMED_MESSAGE = "Repost ini sudah diklaim penyelenggara.";
export const REPOST_INSTITUTION_SUSPENDED_MESSAGE =
  "Institusi ini sedang ditangguhkan oleh tim Lombakita. Repost tidak dapat diubah.";
const FORBIDDEN_MESSAGE = "Anda tidak punya akses untuk tindakan ini.";

const repostIsLive = (competitionId: string) =>
  and(
    eq(competitions.id, competitionId),
    ne(competitions.channel, "hosted"),
    isNull(competitions.deletedAt),
  );

/** The repost row, or a not-found refusal for a missing, deleted or hosted competition. */
export const loadRepost = async (db: RepostDb, competitionId: string): Promise<RepostRow> => {
  const [row] = await db.select().from(competitions).where(repostIsLive(competitionId)).limit(1);
  if (!row) throw new RepostError("repost_not_found", 404, REPOST_NOT_FOUND_MESSAGE);
  return row;
};

/** The same read, holding the row lock until the transaction ends. */
export const loadRepostForUpdate = async (
  db: RepostDb,
  competitionId: string,
): Promise<RepostRow> => {
  const [row] = await db
    .select()
    .from(competitions)
    .where(repostIsLive(competitionId))
    .limit(1)
    .for("update");
  if (!row) throw new RepostError("repost_not_found", 404, REPOST_NOT_FOUND_MESSAGE);
  return row;
};

const isRepostWorkspaceSuspended = async (
  db: Pick<Database, "select">,
  repost: Pick<RepostRow, "institutionId">,
): Promise<boolean> => {
  const [workspace] = await db
    .select({ suspendedAt: institutions.suspendedAt })
    .from(institutions)
    .where(eq(institutions.id, repost.institutionId))
    .limit(1);
  return workspace !== undefined && workspace.suspendedAt !== null;
};

/** A not-found refusal when the workspace the repost sits in is suspended. */
export const assertRepostWorkspaceNotSuspended = async (
  db: Pick<Database, "select">,
  repost: Pick<RepostRow, "institutionId">,
): Promise<void> => {
  if (!(await isRepostWorkspaceSuspended(db, repost))) return;
  throw new RepostError("repost_not_found", 404, REPOST_NOT_FOUND_MESSAGE);
};

/**
 * The same check with a refusal that names the suspension. Only for a person already found allowed
 * to edit the repost, so that nobody else learns of it.
 */
export const assertWorkspaceNotSuspendedForEditor = async (
  db: Pick<Database, "select">,
  repost: Pick<RepostRow, "institutionId">,
): Promise<void> => {
  if (!(await isRepostWorkspaceSuspended(db, repost))) return;
  throw new RepostError(
    "repost_institution_suspended",
    409,
    REPOST_INSTITUTION_SUSPENDED_MESSAGE,
  );
};

/**
 * The channel and claim rule for staff, whatever their membership: a repost of another channel reads
 * as not found, and a claimed staff repost is refused. It runs before assertEditorMayEditRepost,
 * which alone would pass an operator who posted the repost or sits in the claiming workspace.
 */
export const assertRepostIsUnclaimedStaffRepost = (
  repost: Pick<RepostRow, "channel" | "claimedAt">,
): void => {
  if (repost.channel !== "staff_repost") {
    throw new RepostError("repost_not_found", 404, REPOST_NOT_FOUND_MESSAGE);
  }
  if (repost.claimedAt !== null) {
    throw new RepostError("repost_claimed", 409, REPOST_CLAIMED_MESSAGE);
  }
};

export const assertEditorMayEditRepost = async (
  db: RepostDb,
  editor: RepostEditor,
  repost: RepostRow,
): Promise<void> => {
  const verdict = await canEditRepost(db, editor, repost);
  if (verdict.allowed) return;
  if (verdict.reason === "repost_claimed") {
    throw new RepostError("repost_claimed", 409, REPOST_CLAIMED_MESSAGE);
  }
  throw new RepostError("forbidden", 403, FORBIDDEN_MESSAGE);
};

/** The id of the one workspace that holds the listings staff post themselves. */
export const loadHouseWorkspaceId = async (db: RepostDb): Promise<string> => {
  const [row] = await db
    .select({ id: institutions.id })
    .from(institutions)
    .where(eq(institutions.isHouseWorkspace, true))
    .limit(1);
  if (!row) throw new Error("The house workspace does not exist");
  return row.id;
};
