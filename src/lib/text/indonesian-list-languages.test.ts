// @vitest-environment node

import { describe, expect, it } from "vitest";
import type { AppLanguage } from "@/lib/language/app-languages";
import { separatorBefore } from "./indonesian-list";

const listOf = (names: string[], language: AppLanguage): string =>
  names.map((name, index) => `${separatorBefore(index, names.length, language)}${name}`).join("");

describe("a list joined in the language of the page", () => {
  it.each([
    [["A"], "A", "A"],
    [["A", "B"], "A dan B", "A and B"],
    [["A", "B", "C"], "A, B, dan C", "A, B and C"],
    [["A", "B", "C", "D"], "A, B, C, dan D", "A, B, C and D"],
  ])("joins %j", (names, indonesian, english) => {
    expect(listOf(names, "id")).toBe(indonesian);
    expect(listOf(names, "en")).toBe(english);
  });
});
