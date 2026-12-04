import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-manual-mutation");

import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import {
  institutionAuditLogs,
  repostClaims,
  repostTakedownRequests,
  users,
} from "@/server/db/schema";
import { isHostTrustRemoved } from "@/server/host-trust/publish-trust";
import type { RepostEditor } from "@/server/reposts/repost-access";
import { RepostError } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";
import {
  withDatabaseRefusalsMapped,
  type TransactionClient,
} from "@/server/reposts/repost-staff-mutation";
import { assertEditorMayEditRepost, loadRepostForUpdate } from "@/server/reposts/repost-store";

export const MANUAL_REPOST_AUDIT_ACTIONS = {
  created: "repost.created",
  updated: "repost.updated",
  published: "repost.published",
  takenDown: "repost.taken_down",
  draftDeleted: "repost.draft_deleted",
  imageAttached: "repost.image_attached",
  imageRemoved: "repost.image_removed",
  imagesReordered: "repost.images_reordered",
} as const;

// Facts of the source that a claim compares an organiser against, so no editor changes them while a
// claim stands against the repost.
export const SOURCE_FIELDS_LOCKED_BY_CLAIM: readonly string[] = [
  "organizerWebsiteUrl",
  "sourcePlatform",
  "sourcePlatformOther",
  "sourceAccount",
  "originalPostUrl",
];

export const hostTrustRemovedError = (): RepostError =>
  new RepostError("host_trust_removed", 403, "Akun ini tidak bisa menambahkan lomba.");

const assertAccountEmailConfirmed = async (accountUserId: string, db: Database): Promise<void> => {
  const [account] = await db
    .select({ emailVerified: users.emailVerified })
    .from(users)
    .where(eq(users.id, accountUserId))
    .limit(1);
  if (account && account.emailVerified !== null) return;
  throw new RepostError(
    "repost_email_not_confirmed",
    403,
    "Konfirmasi email kamu dulu sebelum menambahkan lomba.",
  );
};

/**
 * Refuses an account whose email is not confirmed or whose host trust staff removed. Both are read
 * from the database, never from the session token, so a change made after sign-in takes effect on
 * the next write. The poster of a manual repost and the claimant of any repost pass through it.
 */
export const assertAccountMayActOnReposts = async (
  accountUserId: string,
  db: Database,
): Promise<void> => {
  await assertAccountEmailConfirmed(accountUserId, db);
  if (await isHostTrustRemoved(accountUserId, db)) throw hostTrustRemovedError();
};

/** A row of any other channel reads as not found on every poster route. */
export const assertRepostIsManual = (repost: RepostRow): void => {
  if (repost.channel === "manual_repost") return;
  throw new RepostError("repost_not_found", 404, "Repost tidak ditemukan.");
};

const FIELD_LOCKED_TO_STAFF_MESSAGE = "Kolom ini hanya bisa diubah oleh tim Lombakita.";

export const FIELD_LOCKED_BY_CLAIM_MESSAGE =
  "Kolom ini terkunci selama ada klaim atas info lomba ini.";

export const fieldLockedError = (
  fields: string[],
  message: string = FIELD_LOCKED_TO_STAFF_MESSAGE,
): RepostError => new RepostError("repost_field_locked", 409, message, { fields });

/**
 * True while a claim stands against this repost: one that is pending or disputed, or an approved one
 * while the repost is still claimed. Read with the repost row locked, because claim filing takes the
 * same row lock before it inserts the claim, so a save cannot slip in beside a claim.
 */
export const isLockedByClaim = async (
  db: Pick<Database, "select">,
  repost: Pick<RepostRow, "id" | "claimedAt">,
): Promise<boolean> => {
  const lockingStatuses: (typeof repostClaims.$inferSelect)["status"][] =
    repost.claimedAt === null ? ["pending", "disputed"] : ["pending", "disputed", "approved"];
  const [claim] = await db
    .select({ id: repostClaims.id })
    .from(repostClaims)
    .where(
      and(eq(repostClaims.competitionId, repost.id), inArray(repostClaims.status, lockingStatuses)),
    )
    .limit(1);
  return claim !== undefined;
};

/**
 * True once staff decided a request to delete one contact of this repost. From then on the poster
 * may not put back what staff removed: contacts, images and every description are staff's to change.
 * Read under the row lock the manual runner holds, so a save cannot slip in beside the decision.
 */
export const isLockedByContactRemoval = async (
  tx: TransactionClient,
  competitionId: string,
): Promise<boolean> => {
  const [decided] = await tx
    .select({ id: repostTakedownRequests.id })
    .from(repostTakedownRequests)
    .where(
      and(
        eq(repostTakedownRequests.competitionId, competitionId),
        eq(repostTakedownRequests.scope, "own_contact_only"),
        eq(repostTakedownRequests.status, "done"),
      ),
    )
    .limit(1);
  return decided !== undefined;
};

export type ManualMutation = {
  tx: TransactionClient;
  poster: RepostEditor;
  repost: RepostRow;
};

export type ManualMutationOptions = {
  // False for the writes that take a repost down or discard a draft, which a poster whose host
  // trust staff removed may still do. The confirmed email is checked either way.
  requireHostTrust: boolean;
};

const REQUIRE_HOST_TRUST: ManualMutationOptions = { requireHostTrust: true };

// Every poster write runs here: the poster is confirmed as allowed to post, the row is locked, a row
// of another channel reads as not found, and canEditRepost has the last word before the change. The
// transaction keeps the default isolation, because the deferred check of the cabang refuses to run
// under a higher one.
export const runManualRepostMutation = <T>(
  poster: RepostEditor,
  competitionId: string,
  db: Database,
  mutate: (mutation: ManualMutation) => Promise<T>,
  options: ManualMutationOptions = REQUIRE_HOST_TRUST,
): Promise<T> =>
  withDatabaseRefusalsMapped(async () => {
    if (options.requireHostTrust) {
      await assertAccountMayActOnReposts(poster.userId, db);
    } else {
      await assertAccountEmailConfirmed(poster.userId, db);
    }
    return db.transaction(async (tx) => {
      const repost = await loadRepostForUpdate(tx, competitionId);
      assertRepostIsManual(repost);
      await assertEditorMayEditRepost(tx, poster, repost);
      return mutate({ tx, poster, repost });
    });
  });

/** Writes one audit row on the repost's workspace. The metadata holds ids, positions, counts and field names only. */
export const writeManualAuditRow = async (
  { tx, poster, repost }: ManualMutation,
  action: string,
  metadata: Record<string, unknown> = {},
): Promise<void> => {
  await tx.insert(institutionAuditLogs).values({
    institutionId: repost.institutionId,
    actorUserId: poster.userId,
    action,
    metadata: { competitionId: repost.id, ...metadata },
  });
};
