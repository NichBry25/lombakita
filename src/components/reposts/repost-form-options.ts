// The choices of the repost form and their labels. Client-safe: it imports types only.
import type { repostFeeBasisEnum, repostSourcePlatformEnum } from "@/server/db/schema";

export type RepostSourcePlatform = (typeof repostSourcePlatformEnum.enumValues)[number];
export type RepostFeeBasis = (typeof repostFeeBasisEnum.enumValues)[number];
export type RepostFeeState = "free" | "stated" | "not_stated";

export const REPOST_SOURCE_PLATFORM_OPTIONS: ReadonlyArray<{
  value: RepostSourcePlatform;
  label: string;
}> = [
  { value: "instagram", label: "Instagram" },
  { value: "tiktok", label: "TikTok" },
  { value: "x", label: "X" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "facebook", label: "Facebook" },
  { value: "other", label: "Lainnya" },
];

export const REPOST_FEE_STATE_OPTIONS: ReadonlyArray<{ value: RepostFeeState; label: string }> = [
  { value: "free", label: "Gratis" },
  { value: "stated", label: "Ada biaya" },
  { value: "not_stated", label: "Tidak disebutkan" },
];

export const REPOST_FEE_BASIS_OPTIONS: ReadonlyArray<{ value: RepostFeeBasis; label: string }> = [
  { value: "per_person", label: "Per orang" },
  { value: "per_team", label: "Per tim" },
];
