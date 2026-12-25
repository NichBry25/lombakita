import type { WordsByLanguage } from "../words";

type RoleLabelWords = {
  team: Record<"captain" | "member", string>;
};

export const ROLE_LABEL_WORDS: WordsByLanguage<RoleLabelWords> = {
  id: {
    team: { captain: "Kapten", member: "Anggota" },
  },
  en: {
    team: { captain: "Captain", member: "Member" },
  },
};
