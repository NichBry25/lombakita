import type { WordsByLanguage } from "../words";

type RoleLabelWords = {
  team: Record<"captain" | "member", string>;
  institution: Record<"institution_owner" | "institution_staff" | "institution_member", string>;
};

export const ROLE_LABEL_WORDS: WordsByLanguage<RoleLabelWords> = {
  id: {
    team: { captain: "Kapten", member: "Anggota" },
    institution: {
      institution_owner: "Pemilik",
      institution_staff: "Staf",
      institution_member: "Anggota",
    },
  },
  en: {
    team: { captain: "Captain", member: "Member" },
    institution: {
      institution_owner: "Owner",
      institution_staff: "Staff",
      institution_member: "Member",
    },
  },
};
