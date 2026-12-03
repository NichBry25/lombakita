import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-reading-access");

import type { Database } from "@/server/db/client";
import type { RepostEditor } from "@/server/reposts/repost-access";
import type { RepostRow } from "@/server/reposts/repost-fields";
import type { RepostImageActor } from "@/server/reposts/repost-image-service";
import {
  assertAccountMayActOnReposts,
  assertRepostIsManual,
} from "@/server/reposts/repost-manual-mutation";
import { STAFF_EDITOR_ROLE } from "@/server/reposts/repost-staff-mutation";

export const editorOfReadingActor = (actor: RepostImageActor): RepostEditor =>
  actor.kind === "staff" ? { userId: actor.userId, role: STAFF_EDITOR_ROLE } : actor.editor;

/**
 * For a poster, the checks the manual PATCH adds to the edit check: the repost is a manual repost
 * and the account's email is confirmed and its host trust not removed. Staff pass: their own routes
 * and their audit entry carry their access.
 */
export const assertActorFamilyMayReadRepost = async (
  actor: RepostImageActor,
  repost: RepostRow,
  db: Database,
): Promise<void> => {
  if (actor.kind === "staff") return;
  assertRepostIsManual(repost);
  await assertAccountMayActOnReposts(actor.editor.userId, db);
};
