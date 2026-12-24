import { describe, expect, it } from "vitest";
import { PAGE_SIZE_CHOICES, chosenRowsText, pageCountOf, pageSizeOf } from "./page-size";

describe("pageSizeOf", () => {
  it("returns each of the four choices as written in the address", () => {
    expect(PAGE_SIZE_CHOICES.map((size) => pageSizeOf(String(size), 20))).toEqual([5, 10, 20, 50]);
  });

  it("falls back to the caller's default for a value that is not one of the four choices", () => {
    const refused = ["0", "-5", "7", "100000", "abc", "5.5", "", "  "];

    expect(refused.map((raw) => pageSizeOf(raw, 20))).toEqual(refused.map(() => 20));
  });

  it("falls back to the caller's default when the value is missing", () => {
    expect([pageSizeOf(undefined, 10), pageSizeOf(null, 50)]).toEqual([10, 50]);
  });

  it("reads the first value of a repeated key", () => {
    expect([pageSizeOf(["5", "50"], 20), pageSizeOf(["7", "50"], 20)]).toEqual([5, 20]);
  });
});

describe("chosenRowsText", () => {
  it("gives a choice as text and nothing for anything else", () => {
    expect(["5", "50", ["10", "5"], " 20 "].map((raw) => chosenRowsText(raw))).toEqual([
      "5",
      "50",
      "10",
      "20",
    ]);
    expect(["7", "100000", "", undefined, null].map((raw) => chosenRowsText(raw))).toEqual([
      "",
      "",
      "",
      "",
      "",
    ]);
  });
});

describe("pageCountOf", () => {
  it("counts the pages a list fills, none for an empty list", () => {
    expect([0, 1, 5, 6, 12].map((total) => pageCountOf(total, 5))).toEqual([0, 1, 1, 2, 3]);
  });
});
