export const MODERATION_TAB_IDS = ["pengguna", "institusi", "kompetisi"] as const;

export type ModerationTabId = (typeof MODERATION_TAB_IDS)[number];

export const moderationTabIdOf = (value: string | null | undefined): ModerationTabId =>
  MODERATION_TAB_IDS.find((id) => id === value) ?? "pengguna";
