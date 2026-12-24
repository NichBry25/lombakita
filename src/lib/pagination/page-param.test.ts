import { describe, expect, it } from "vitest";
import { parsePageParam } from "./page-param";

describe("parsePageParam", () => {
  it("reads an absent page as the first page", () => {
    expect(parsePageParam(undefined)).toBe(1);
  });

  it("reads a whole number from 1 up", () => {
    expect(parsePageParam("1")).toBe(1);
    expect(parsePageParam("12")).toBe(12);
    expect(parsePageParam(["3", "4"])).toBe(3);
  });

  it("refuses a page number of twenty digits, so it never reaches a query", () => {
    expect(parsePageParam("12345678901234567890")).toBeNull();
  });

  it("refuses 0, a negative, a fraction, text and an empty value", () => {
    for (const raw of ["0", "-1", "1.5", "NaN", "abc", "2abc", "", " 2", "01", "1e3"]) {
      expect(parsePageParam(raw)).toBeNull();
    }
  });
});
