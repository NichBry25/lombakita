import { describe, expect, it } from "vitest";
import {
  GENERAL_SEARCH_WORDS,
  SEARCH_WORD_GROUPS,
  isExpandedQuery,
  readSearchTerms,
  requiredSearchTerms,
  splitSearchWords,
} from "@/lib/competitions/search-word-groups";
import { COMPETITION_TOPIC_VALUES } from "@/lib/competitions/topics";
import { COMPETITION_LABEL_WORDS } from "@/lib/language/words/competition-label-words";

const otherWordsOf = (query: string) => readSearchTerms(query).map((term) => term.otherWords);

const requiredTypedWordsOf = (query: string) =>
  requiredSearchTerms(readSearchTerms(query)).map((term) => term.typed);

describe("readSearchTerms", () => {
  it("gives a listed word the other words of its group", () => {
    expect(readSearchTerms("debate")).toEqual([
      { typed: "debate", otherWords: ["debat"], isGeneral: false },
    ]);
  });

  it("gives each of two listed words its own group, in the order typed", () => {
    expect(readSearchTerms("national essay")).toEqual([
      { typed: "national", otherWords: ["nasional"], isGeneral: false },
      { typed: "essay", otherWords: ["essays", "esai"], isGeneral: false },
    ]);
  });

  it("gives a listed word with a comma after it the word itself too", () => {
    expect(readSearchTerms("debate,")).toEqual([
      { typed: "debate,", otherWords: ["debate", "debat"], isGeneral: false },
    ]);
  });

  it("gives a term in two groups the words of both, each once", () => {
    expect(otherWordsOf("student")).toEqual([["students", "siswa", "pelajar", "mahasiswa"]]);
    expect(otherWordsOf("siswa")).toEqual([["student", "students", "pelajar"]]);
  });

  it("keeps a listed term of two words as one term", () => {
    expect(readSearchTerms("digital art")).toEqual([
      { typed: "digital art", otherWords: ["seni digital"], isGeneral: false },
    ]);
  });

  it("takes the longer term before a shorter one", () => {
    expect(readSearchTerms("business plan")).toEqual([
      { typed: "business plan", otherWords: ["rencana bisnis"], isGeneral: false },
    ]);
    expect(readSearchTerms("karya tulis ilmiah nasional").map((term) => term.typed)).toEqual([
      "karya tulis ilmiah",
      "nasional",
    ]);
  });

  it("compares the words in small letters", () => {
    expect(otherWordsOf("Debate KTI")).toEqual([
      ["debat"],
      ["scientific paper", "scientific writing", "paper", "karya tulis ilmiah", "karya tulis"],
    ]);
  });

  it("compares a word without the signs at its ends", () => {
    expect(otherWordsOf("(law).")).toEqual([["law", "hukum"]]);
  });

  it("gives no other word to a word that only holds a listed word inside", () => {
    expect(otherWordsOf("lawan")).toEqual([[]]);
  });

  it("splits a query with no listed word into its words", () => {
    expect(readSearchTerms("robot  arm ;")).toEqual([
      { typed: "robot", otherWords: [], isGeneral: false },
      { typed: "arm", otherWords: [], isGeneral: false },
    ]);
    expect(isExpandedQuery("robot arm")).toBe(false);
  });

  it("expands a query of 4 words, a sign alone not counted", () => {
    const fourWords = "debate ; satu dua tiga";

    expect(splitSearchWords(fourWords)).toHaveLength(4);
    expect(isExpandedQuery(fourWords)).toBe(true);
  });

  it("gives no word of a query of 5 words another word, and joins none", () => {
    const fiveWords = "business plan satu dua tiga";

    expect(splitSearchWords(fiveWords)).toHaveLength(5);
    expect(isExpandedQuery(fiveWords)).toBe(false);
    expect(readSearchTerms(fiveWords).map((term) => term.typed)).toEqual(
      splitSearchWords(fiveWords),
    );
  });
});

describe("requiredSearchTerms", () => {
  it("leaves a general word out beside another word", () => {
    expect(requiredTypedWordsOf("lomba debat")).toEqual(["debat"]);
    expect(requiredTypedWordsOf("robot Competition")).toEqual(["robot"]);
  });

  it("keeps general words when the query holds nothing else, without a group", () => {
    expect(requiredSearchTerms(readSearchTerms("lomba competition"))).toEqual([
      { typed: "lomba", otherWords: [], isGeneral: true },
      { typed: "competition", otherWords: [], isGeneral: true },
    ]);
    expect(isExpandedQuery("lomba")).toBe(false);
  });
});

describe("the word list", () => {
  const listedTerms = [...GENERAL_SEARCH_WORDS, ...SEARCH_WORD_GROUPS.flat()];

  it("holds no term twice in one group and no general word in a group", () => {
    for (const group of SEARCH_WORD_GROUPS) {
      expect(new Set(group).size, group.join(", ")).toBe(group.length);
      for (const term of group) {
        expect(GENERAL_SEARCH_WORDS).not.toContain(term);
      }
    }
  });

  it("holds small letters and single spaces only", () => {
    for (const term of listedTerms) {
      expect(term).toMatch(/^\p{Ll}+( \p{Ll}+)*$/u);
    }
  });

  // Nobody searches by the name of the topic "other".
  it("joins the two differing names of every topic whose names hold letters and spaces only", () => {
    const wordsPattern = /^\p{L}+( \p{L}+)*$/u;
    const namePairs = COMPETITION_TOPIC_VALUES.filter((topic) => topic !== "other")
      .map((topic) => [
        COMPETITION_LABEL_WORDS.id.topic[topic].toLowerCase(),
        COMPETITION_LABEL_WORDS.en.topic[topic].toLowerCase(),
      ])
      .filter((names) => names.every((name) => wordsPattern.test(name)))
      .filter(([indonesian, english]) => indonesian !== english);

    expect(namePairs.length).toBeGreaterThan(0);
    for (const names of namePairs) {
      const holdsBoth = SEARCH_WORD_GROUPS.some((group) =>
        names.every((name) => group.includes(name)),
      );
      expect(holdsBoth, names.join(" and ")).toBe(true);
    }
  });
});
