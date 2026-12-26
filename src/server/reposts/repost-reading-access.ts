import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-reading-access");

import type { Database } from "@/server/db/client";
import type { RepostEditor } from "@/server/reposts/repost-access";
import type { RepostRow } from "@/server/reposts/repost-fields";
import type { CompetitionImageActor } from "@/server/competitions/competition-image-service";
import {
  assertAccountMayActOnReposts,
  assertRepostIsManual,
} from "@/server/reposts/repost-manual-mutation";
import { STAFF_EDITOR_ROLE } from "@/server/reposts/repost-staff-mutation";

export type RepostReadingActor = Exclude<CompetitionImageActor, { kind: "host" }>;

// DEC-0326: the platform_ops skip of the reading bounds keys on the role this returns.
export const editorOfReadingActor = (actor: RepostReadingActor): RepostEditor =>
  actor.kind === "staff" ? { userId: actor.userId, role: STAFF_EDITOR_ROLE } : actor.editor;

/**
 * For a poster, the checks the manual PATCH adds to the edit check: the repost is a manual repost
 * and the account's email is confirmed and its host trust not removed. Staff pass: their callers run
 * assertRepostIsUnclaimedStaffRepost before the edit check.
 */
export const assertActorFamilyMayReadRepost = async (
  actor: RepostReadingActor,
  repost: RepostRow,
  db: Database,
): Promise<void> => {
  if (actor.kind === "staff") return;
  assertRepostIsManual(repost);
  await assertAccountMayActOnReposts(actor.editor.userId, db);
};
