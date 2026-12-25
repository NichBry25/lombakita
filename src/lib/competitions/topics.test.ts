import { describe, expect, it } from "vitest";

import { competitionTopicEnum } from "@/server/db/schema";

import {
  COMPETITION_TOPIC_LABELS,
  COMPETITION_TOPIC_VALUES,
  competitionTopicOptionsIn,
  getCompetitionTopicLabel,
} from "./topics";

const TOPIC_COLUMN: ReadonlyArray<readonly [string, string]> = [
  ["hackathon", "Hackathon"],
  ["scientific_writing", "Karya tulis ilmiah (KTI)"],
  ["essay", "Esai"],
  ["debate", "Debat"],
  ["olympiad", "Olimpiade"],
  ["business", "Bisnis"],
  ["engineering", "Teknik"],
  ["finance", "Keuangan"],
  ["law", "Hukum"],
  ["design", "UI/UX & desain"],
  ["data_science", "Data science & AI"],
  ["programming", "Pemrograman"],
  ["marketing", "Pemasaran"],
  ["digital_art", "Seni digital"],
  ["infographics", "Infografis"],
  ["poster", "Poster"],
  ["performing_arts", "Seni pertunjukan"],
  ["esports", "Olahraga & e-sports"],
  ["quiz", "Cerdas cermat & kuis"],
  ["product_management", "Manajemen produk"],
  ["entrepreneurship", "Kewirausahaan"],
  ["research", "Riset"],
  ["health", "Kesehatan"],
  ["photography", "Fotografi"],
  ["film", "Film"],
  ["video", "Video"],
  ["presentation", "Presentasi"],
  ["religious", "Keagamaan"],
  ["language_speech", "Bahasa & pidato"],
  ["fine_arts", "Seni rupa"],
  ["creative_writing", "Penulisan kreatif"],
  ["other", "Lainnya"],
];

describe("competition topics", () => {
  it("lists the 32 topics in the developer's order, with Poster, Kesehatan and Video placed by the controller", () => {
    expect(COMPETITION_TOPIC_VALUES).toEqual(TOPIC_COLUMN.map(([token]) => token));
    expect(COMPETITION_TOPIC_VALUES).toHaveLength(32);

    for (const [token, label] of TOPIC_COLUMN) {
      expect(COMPETITION_TOPIC_LABELS[token as keyof typeof COMPETITION_TOPIC_LABELS]).toBe(label);
    }

    expect(competitionTopicEnum.enumValues).toEqual([...COMPETITION_TOPIC_VALUES]);
  });
});

describe("labels by language", () => {
  it("gives the Indonesian label without a language and the English one with en", () => {
    expect(getCompetitionTopicLabel("essay")).toBe("Esai");
    expect(getCompetitionTopicLabel("essay", "en")).toBe("Essay");
  });

  it("offers the same values in the same order in both languages", () => {
    const indonesianValues = competitionTopicOptionsIn("id").map((option) => option.value);
    const englishValues = competitionTopicOptionsIn("en").map((option) => option.value);

    expect(englishValues).toEqual(indonesianValues);
  });
});
