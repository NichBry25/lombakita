import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-drop-agreement");

import type { PostReading, PostVerdict } from "@/server/instagram-worker/instagram-post-verdict";
import {
  readingsDisagreeNote,
  type DropReason,
} from "@/server/instagram-worker/instagram-review-notes";

/** A verdict that drops a post for good, which one reading alone does not decide. */
export type DropVerdict = Extract<
  PostVerdict,
  { kind: "every_image_marked" | "not_lomba" | "skipped" }
>;

export type JudgedReading<Verdict extends PostVerdict = PostVerdict> = {
  read: PostReading;
  verdict: Verdict;
};

export const isDropVerdict = (verdict: PostVerdict): verdict is DropVerdict =>
  verdict.kind === "every_image_marked" ||
  verdict.kind === "not_lomba" ||
  verdict.kind === "skipped";

const dropReasonOf = (verdict: DropVerdict): DropReason =>
  verdict.kind === "every_image_marked" ? verdict.kind : verdict.reason;

/** Why a verdict drops the post, or else the kind of the verdict. */
export const verdictNameOf = (verdict: PostVerdict): DropReason | PostVerdict["kind"] =>
  isDropVerdict(verdict) ? dropReasonOf(verdict) : verdict.kind;

/**
 * What two readings of a post make of it, when the first would drop it. It stays dropped, as the
 * first reading says, when the second would drop it too. Otherwise the second reading decides, and
 * a draft it makes tells staff that the readings differ.
 */
export const agreedReadingOf = (
  first: JudgedReading<DropVerdict>,
  second: JudgedReading,
): JudgedReading => {
  const { read, verdict } = second;
  if (isDropVerdict(verdict)) return first;
  if (verdict.kind !== "draft") return second;

  const note = readingsDisagreeNote(dropReasonOf(first.verdict));
  const answerNotes = [note, ...verdict.draft.answerNotes];
  return { read, verdict: { kind: "draft", draft: { ...verdict.draft, answerNotes } } };
};
