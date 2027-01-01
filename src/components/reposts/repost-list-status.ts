import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { REPOST_LIST_WORDS } from "@/lib/language/words/repost-list-words";
import type { RepostRow } from "@/server/reposts/repost-fields";

export type RepostListStatus = {
  label: string;
  tone: "awaiting" | "open" | "closed" | "cancelled" | "verified";
};

type RepostStatusFacts = Pick<
  RepostRow,
  "status" | "takenDownAt" | "claimedAt" | "registrationEndAt"
>;

/** The one status a reader sees in a repost list. A claimed repost is the organizer's now. */
// statusCondition in repost-staff-list-query.ts asks the database the same and must agree.
export const repostListStatusOf = (
  repost: RepostStatusFacts,
  now: Date,
  language: AppLanguage,
): RepostListStatus => {
  const { statuses } = wordsIn(REPOST_LIST_WORDS, language);
  if (repost.claimedAt !== null) return { label: statuses.claimed, tone: "verified" };
  if (repost.takenDownAt !== null) return { label: statuses.takenDown, tone: "cancelled" };
  if (repost.status === "draft") return { label: statuses.draft, tone: "awaiting" };
  const hasClosed = repost.registrationEndAt !== null && repost.registrationEndAt <= now;
  if (hasClosed) return { label: statuses.closed, tone: "closed" };
  return { label: statuses.live, tone: "open" };
};
