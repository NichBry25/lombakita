// The choices of the repost form. Client-safe: it imports types only.
import type { repostFeeBasisEnum, repostSourcePlatformEnum } from "@/server/db/schema";

export type RepostSourcePlatform = (typeof repostSourcePlatformEnum.enumValues)[number];
export type RepostFeeBasis = (typeof repostFeeBasisEnum.enumValues)[number];
export type RepostFeeState = "free" | "stated" | "not_stated";

// The labels that differ by language. A platform's name is the same in both.
export type RepostOptionLabels = {
  otherPlatform: string;
  free: string;
  paid: string;
  feeNotStated: string;
  perPerson: string;
  perTeam: string;
};

export const repostSourcePlatformOptionsOf = (
  labels: RepostOptionLabels,
): ReadonlyArray<{ value: RepostSourcePlatform; label: string }> => [
  { value: "instagram", label: "Instagram" },
  { value: "tiktok", label: "TikTok" },
  { value: "x", label: "X" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "facebook", label: "Facebook" },
  { value: "other", label: labels.otherPlatform },
];

export const repostFeeStateOptionsOf = (
  labels: RepostOptionLabels,
): ReadonlyArray<{ value: RepostFeeState; label: string }> => [
  { value: "free", label: labels.free },
  { value: "stated", label: labels.paid },
  { value: "not_stated", label: labels.feeNotStated },
];

export const repostFeeBasisOptionsOf = (
  labels: RepostOptionLabels,
): ReadonlyArray<{ value: RepostFeeBasis; label: string }> => [
  { value: "per_person", label: labels.perPerson },
  { value: "per_team", label: labels.perTeam },
];
