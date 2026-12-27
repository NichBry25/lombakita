import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-staff-mutation");

import type { Database } from "@/server/db/client";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import {
  recordOperatorAuditEntry,
  resolvePlatformOpsActor,
  type ResolvedPlatformOpsActor,
} from "@/server/platform-ops/operator-actor";
import { RepostError } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";
import {
  isRepostLinkUniqueViolation,
  repostLinkExistsError,
} from "@/server/reposts/repost-link-guard";
import {
  assertEditorMayEditRepost,
  assertRepostIsUnclaimedStaffRepost,
  loadRepostForUpdate,
} from "@/server/reposts/repost-store";

export type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

export const REPOST_AUDIT_EVENTS = {
  created: "platform_ops_repost_created",
  updated: "platform_ops_repost_updated",
  published: "platform_ops_repost_published",
  takenDown: "platform_ops_repost_taken_down",
  draftDeleted: "platform_ops_repost_draft_deleted",
  imageAttached: "platform_ops_repost_image_attached",
  imageRemoved: "platform_ops_repost_image_removed",
  imagesReordered: "platform_ops_repost_images_reordered",
  readByReader: "platform_ops_repost_read_by_reader",
  guidebookAttached: "platform_ops_repost_guidebook_attached",
} as const;

export const STAFF_EDITOR_ROLE = "platform_ops";

// The deferred check of a published repost's cabang names this constraint on both of its refusals.
const CATEGORIES_CHECK_CONSTRAINT = "repost_categories_require_complete";

const isCategoriesCheckViolation = (error: unknown): boolean => {
  const driverError = findPostgresDriverError(error);
  if (driverError === undefined) return false;
  return (
    driverError.constraint_name === CATEGORIES_CHECK_CONSTRAINT ||
    driverError.constraint === CATEGORIES_CHECK_CONSTRAINT
  );
};

const repostIncompleteError = (): RepostError =>
  new RepostError("repost_incomplete", 400, "Data lomba belum lengkap. Periksa setiap bagian.");

// The database has the last word on a duplicate link and on a published repost's cabang, and it
// answers at the write or at commit. Both reach staff as a refusal and never as a 500.
export const withDatabaseRefusalsMapped = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    if (isRepostLinkUniqueViolation(error)) throw repostLinkExistsError();
    if (isCategoriesCheckViolation(error)) throw repostIncompleteError();
    throw error;
  }
};

export type StaffMutation = {
  tx: TransactionClient;
  actor: ResolvedPlatformOpsActor;
  repost: RepostRow;
};

// Every staff write runs here: the actor is confirmed as platform_ops in the transaction, the row is
// locked, only an unclaimed staff repost passes, and canEditRepost has the last word before the
// change. The transaction keeps the default isolation, because the deferred check of the cabang
// refuses to run under a higher one.
export const runStaffRepostMutation = <T>(
  actorUserId: string,
  competitionId: string,
  db: Database,
  mutate: (context: StaffMutation) => Promise<T>,
): Promise<T> =>
  withDatabaseRefusalsMapped(() =>
    db.transaction(async (tx) => {
      const actor = await resolvePlatformOpsActor(tx, actorUserId);
      const repost = await loadRepostForUpdate(tx, competitionId);
      assertRepostIsUnclaimedStaffRepost(repost);
      await assertEditorMayEditRepost(tx, { userId: actorUserId, role: STAFF_EDITOR_ROLE }, repost);
      return mutate({ tx, actor, repost });
    }),
  );

export const assertRepostNotTakenDown = (repost: RepostRow): void => {
  if (repost.takenDownAt === null) return;
  throw new RepostError("repost_already_taken_down", 409, "Repost ini sudah diturunkan.");
};

export const writeAuditRow = (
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
