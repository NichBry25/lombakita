import type { StaffRepostListItem } from "@/server/reposts/repost-staff-service";

export type RepostListStatus = {
  label: string;
  tone: "awaiting" | "open" | "closed" | "cancelled" | "verified";
};

type RepostStatusFacts = Pick<
  StaffRepostListItem,
  "status" | "takenDownAt" | "claimedAt" | "registrationEndAt"
>;

/** The one status a staff member reads in the list. A claimed repost is the organizer's now. */
export const repostListStatusOf = (repost: RepostStatusFacts, now: Date): RepostListStatus => {
  if (repost.claimedAt !== null) return { label: "Diklaim", tone: "verified" };
  if (repost.takenDownAt !== null) return { label: "Diturunkan", tone: "cancelled" };
  if (repost.status === "draft") return { label: "Draf", tone: "awaiting" };
  const hasClosed = repost.registrationEndAt !== null && repost.registrationEndAt <= now;
  if (hasClosed) return { label: "Ditutup", tone: "closed" };
  return { label: "Tayang", tone: "open" };
};
