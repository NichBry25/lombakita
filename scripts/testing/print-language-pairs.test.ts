// @vitest-environment node

import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { PUBLIC_PAGES_WITHOUT_ENGLISH } from "@/lib/language/english-address";
import {
  VALUE_MARK,
  indonesianPairFinder,
  singleSpaced,
  type LanguagePair,
} from "./lib-language-leftovers.mjs";
import { pairsOfExports } from "./print-language-pairs";

type Printed = {
  pairs: LanguagePair[];
  placesWithoutText: string[];
  pagesWithoutEnglish: string[];
};

// The script as the walk runs it, once for the tests below.
const printed = JSON.parse(
  execFileSync("node", ["--import", "tsx", "scripts/testing/print-language-pairs.ts"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }),
) as Printed;

describe("the printed pairs", () => {
  it("cover every word file of the folder", () => {
    const wordFiles = readdirSync(join(process.cwd(), "src/lib/language/words"))
      .filter((name) => name.endsWith("-words.ts"))
      .map((name) => name.replace(/\.ts$/, ""));
    const coveredFiles = new Set(printed.pairs.map((pair) => pair.place.split(":")[0]));

    expect([...coveredFiles].sort()).toEqual(wordFiles.sort());
  });

  it("carry the place and both sides of a text", () => {
    expect(printed.pairs).toContainEqual({
      place: "home-words:HOME_WORDS.addCompetitionHeading",
      id: "Tambahkan lomba yang Anda kelola atau temukan",
      en: "Add a competition you run or have found",
    });
  });

  it("name the pages that have no English", () => {
    expect(printed.pagesWithoutEnglish).toEqual(PUBLIC_PAGES_WITHOUT_ENGLISH);
  });

  it("tell an Indonesian text of a page from its English one", () => {
    const findPair = indonesianPairFinder(printed.pairs);

    expect(findPair("Tambahkan lomba yang Anda kelola atau temukan")?.place).toBe(
      "home-words:HOME_WORDS.addCompetitionHeading",
    );
    expect(findPair("Add a competition you run or have found")).toBeNull();
  });
});

// The walk takes a text that stands on any English side for English, so an Indonesian text written
// there is found only here.
const SAME_IN_BOTH_LANGUAGES = {
  namesOfProductsAndPlatforms: ["Facebook", "Instagram", "LinkedIn", "TikTok", "WhatsApp", "X"],
  wordsThatBothLanguagesWriteAlike: [
    "Admin",
    "Bank",
    "Bio",
    "CV",
    "Data science & AI",
    "Domain",
    `Domain ${VALUE_MARK}`,
    `${VALUE_MARK} (domain ${VALUE_MARK}): ${VALUE_MARK}`,
    `Edit ${VALUE_MARK}`,
    "Email",
    "English",
    "Film",
    "Filter",
    `Filter (${VALUE_MARK})`,
    "Finance ops",
    "Format",
    "Hackathon",
    "Hybrid",
    "Logo",
    "Minimum",
    "Offline",
    "Online",
    "Platform",
    "Platform ops",
    "Poster",
    `Poster ${VALUE_MARK} ${VALUE_MARK}`,
    "Repost",
    "Resume",
    "SK Kemenkumham",
    "Slug",
    "Status",
    "Total",
    "Username",
    "Video",
  ],
  codesThatAreNotShown: [
    "facebook",
    "free",
    "instagram",
    "linkedin",
    "not_stated",
    "other",
    "per_person",
    "per_team",
    "stated",
    "tiktok",
    "whatsapp",
    "x",
  ],
  textsOfMarksSignsOrNothing: ["", ".", "?", VALUE_MARK, `${VALUE_MARK} (${VALUE_MARK})`],
};

describe("a text that is the same on both sides", () => {
  const sameTexts = new Set(
    printed.pairs
      .filter((pair) => singleSpaced(pair.id) === singleSpaced(pair.en))
      .map((pair) => singleSpaced(pair.id)),
  );
  const listedTexts = Object.values(SAME_IN_BOTH_LANGUAGES).flat();

  it("is on the list of texts that need no other English", () => {
    expect([...sameTexts].filter((text) => !listedTexts.includes(text))).toEqual([]);
  });

  it("is still held by a pair when the list names it", () => {
    expect(listedTexts.filter((text) => !sameTexts.has(text))).toEqual([]);
  });
});

// The walk takes a text that stands on any English side for English, so one place that borrows the
// Indonesian text of another hides that text on every page. Each text here is one that both
// languages write.
const BORROWED_IN_BOTH_LANGUAGES = [
  { text: "Repost", reason: "English names one repost so, and Indonesian the staff section too" },
  { text: "Email", reason: "both languages call an email address so" },
  {
    text: `Poster ${VALUE_MARK} ${VALUE_MARK}`,
    reason: "the staff queue names a poster so in both languages",
  },
  { text: VALUE_MARK, reason: "a value alone, which holds no word of either language" },
];

describe("an English text", () => {
  const translatedTexts = new Set(
    printed.pairs
      .map((pair) => ({ id: singleSpaced(pair.id), en: singleSpaced(pair.en) }))
      .filter((pair) => pair.id !== pair.en)
      .map((pair) => pair.id),
  );
  const borrowing = printed.pairs.filter((pair) => translatedTexts.has(singleSpaced(pair.en)));
  const listedTexts = BORROWED_IN_BOTH_LANGUAGES.map((entry) => entry.text);

  it("is not the Indonesian text of a pair whose two sides differ, unless it is listed", () => {
    expect(borrowing.filter((pair) => !listedTexts.includes(singleSpaced(pair.en)))).toEqual([]);
  });

  it("is still borrowed by a pair when the list names it", () => {
    const borrowedTexts = borrowing.map((pair) => singleSpaced(pair.en));

    expect(listedTexts.filter((text) => !borrowedTexts.includes(text))).toEqual([]);
  });
});

describe("a word function", () => {
  const sideOf = (language: string) => ({
    plain: (name: string) => `${language} name ${name}`,
    list: (names: readonly string[]) => `${language} list ${names.join(", ")}`,
    number: (count: number) => `${language} number ${count.toFixed(0)}`,
    object: ({ name, date }: { name: string; date: string }) => `${language} ${name} on ${date}`,
    none: (kind: string) => `${language} kind ${{ solo: "one" }[kind]}`,
  });
  const collected = pairsOfExports("sample-words.ts", {
    SAMPLE_WORDS: { id: sideOf("id"), en: sideOf("en") },
  });
  const indonesianTextOf = (name: string) =>
    collected.pairs.find((pair) => pair.place === `sample-words:SAMPLE_WORDS.${name}`)?.id;

  it.each([
    ["plain", `id name ${VALUE_MARK}`],
    ["list", `id list ${VALUE_MARK}`],
    ["number", `id number ${VALUE_MARK}`],
    ["object", `id ${VALUE_MARK} on ${VALUE_MARK}`],
  ])("of a %s value gives its text with marks", (name, text) => {
    expect(indonesianTextOf(name)).toBe(text);
  });

  it("that gives no text is named among the places without one", () => {
    expect(collected.placesWithoutText).toEqual(["sample-words:SAMPLE_WORDS.none"]);
  });
});

describe("a word file without a pair", () => {
  it("is an error", () => {
    expect(() => pairsOfExports("empty-words.ts", { helper: () => "x" })).toThrow(
      "empty-words.ts gives no pair of texts",
    );
  });
});
