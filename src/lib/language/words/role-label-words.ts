import type { WordsByLanguage } from "../words";

type RoleLabelWords = {
  app: Record<
    "candidate" | "recruiter" | "reviewer_or_judge" | "platform_ops" | "finance_ops",
    string
  >;
  team: Record<"captain" | "member", string>;
  institution: Record<"institution_owner" | "institution_staff" | "institution_member", string>;
};

export const ROLE_LABEL_WORDS: WordsByLanguage<RoleLabelWords> = {
  id: {
    app: {
      candidate: "Kandidat",
      recruiter: "Rekruter",
      reviewer_or_judge: "Peninjau / juri",
      platform_ops: "Platform ops",
      finance_ops: "Finance ops",
    },
    team: { captain: "Kapten", member: "Anggota" },
    institution: {
      institution_owner: "Pemilik",
      institution_staff: "Staf",
      institution_member: "Anggota",
    },
  },
  en: {
    app: {
      candidate: "Candidate",
      recruiter: "Recruiter",
      reviewer_or_judge: "Reviewer / judge",
      platform_ops: "Platform ops",
      finance_ops: "Finance ops",
    },
    team: { captain: "Captain", member: "Member" },
    institution: {
      institution_owner: "Owner",
      institution_staff: "Staff",
      institution_member: "Member",
    },
  },
};
