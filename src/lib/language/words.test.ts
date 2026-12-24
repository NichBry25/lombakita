import { describe, expect, it } from "vitest";
import { wordsIn, type WordsByLanguage } from "./words";
import { LANGUAGE_SWITCH_WORDS } from "./words/language-switch-words";

describe("word files", () => {
  it("picks the side of the language", () => {
    expect(wordsIn(LANGUAGE_SWITCH_WORDS, "en").controlName).toBe("Language");
    expect(wordsIn(LANGUAGE_SWITCH_WORDS, "id").controlName).toBe("Bahasa");
  });

  it("refuses a language that lacks a key", () => {
    const incompleteWords: WordsByLanguage<{ save: string; cancel: string }> = {
      id: { save: "Simpan", cancel: "Batal" },
      // @ts-expect-error -- the typecheck fails here once a missing key is accepted
      en: { save: "Save" },
    };

    expect(incompleteWords).toBeDefined();
  });
});
