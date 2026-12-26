import { describe, expect, it } from "vitest";
import { COMPETITION_CARD_WORDS } from "./competition-card-words";
import { COMPETITION_LABEL_WORDS } from "./competition-label-words";
import { COMPETITION_LIST_WORDS } from "./competition-list-words";

const LABEL_RECORD_NAMES = ["topic", "mode", "location", "audience", "phase", "phaseCard"] as const;

describe("the Indonesian side", () => {
  it.each([
    ["the result count", COMPETITION_LIST_WORDS.id.resultCount(12), "12 lomba ditemukan"],
    ["a range", COMPETITION_LIST_WORDS.id.range("2", "4"), "2 sampai 4"],
    [
      "the search placeholder",
      COMPETITION_LIST_WORDS.id.searchPlaceholder,
      "Cari judul atau kata kunci…",
    ],
    [
      "the remove topic name",
      COMPETITION_LIST_WORDS.id.removeTopicName("Esai"),
      "Hapus topik Esai",
    ],
    ["the lowest price line", COMPETITION_CARD_WORDS.id.lowestPrice("Gratis"), "Mulai Gratis"],
    [
      "the cover link name with cabang",
      COMPETITION_CARD_WORDS.id.coverLinkNameWithCabang("Lomba Uji", "Cabang: 3"),
      "Buka Lomba Uji, Cabang: 3",
    ],
    ["a topic label", COMPETITION_LABEL_WORDS.id.topic.essay, "Esai"],
    ["a mode label", COMPETITION_LABEL_WORDS.id.mode.both, "Individu / Tim"],
    ["a location label", COMPETITION_LABEL_WORDS.id.location.offline, "Offline"],
    ["an audience label", COMPETITION_LABEL_WORDS.id.audience.sma_smk, "SMA/SMK"],
    ["a phase label", COMPETITION_LABEL_WORDS.id.phase.registration_open, "Pendaftaran dibuka"],
    ["a card phase label", COMPETITION_LABEL_WORDS.id.phaseCard.results_overdue, "Hasil tertunda"],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });

  it.each(LABEL_RECORD_NAMES)("has an English label for every %s key", (recordName) => {
    const indonesianKeys = Object.keys(COMPETITION_LABEL_WORDS.id[recordName]);
    const englishLabels = COMPETITION_LABEL_WORDS.en[recordName];
    const emptyLabels = Object.values(englishLabels).filter((label) => label.trim() === "");

    expect(Object.keys(englishLabels)).toEqual(indonesianKeys);
    expect(emptyLabels).toEqual([]);
  });
});
