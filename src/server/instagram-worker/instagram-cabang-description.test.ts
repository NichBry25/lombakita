// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  cutDescription,
  withCabangDescriptionsCut,
} from "@/server/instagram-worker/instagram-cabang-description";

const a = (count: number): string => "a".repeat(count);
const b = (count: number): string => "b".repeat(count);

describe("cutDescription", () => {
  it("cuts a long text at its last sentence end inside the limit", () => {
    for (const mark of [".", "!", "?"]) {
      expect(cutDescription(`${a(449)}${mark} ${b(100)}`)).toBe(`${a(449)}${mark}`);
    }

    const cut = cutDescription(`${a(499)}. ${b(10)}`);

    expect(cut).toHaveLength(500);
    expect(cut.endsWith(".")).toBe(true);
  });

  it("cuts a long text at its last space when no sentence ends inside the limit", () => {
    expect(cutDescription(`${a(449)} ${b(100)}`)).toBe(a(449));
    expect(cutDescription(`${a(400)} ${b(50)}.${"c".repeat(100)}`)).toBe(a(400));
    expect(cutDescription(a(600))).toBe(a(500));
  });

  it("cuts at a sentence end before a line break", () => {
    expect(cutDescription(`${a(449)}.\n${b(100)}`)).toBe(`${a(449)}.`);
  });

  it("cuts at a line break when no sentence ends inside the limit", () => {
    expect(cutDescription(`${a(449)}\n${b(100)}`)).toBe(a(449));
  });

  it("leaves a text inside the limit as it is", () => {
    const text = `${a(499)}.`;

    expect(cutDescription(text)).toBe(text);
  });
});

describe("withCabangDescriptionsCut", () => {
  it("cuts only the long cabang descriptions of an answer and changes nothing of the one given", () => {
    const long = `${a(449)}. ${b(100)}`;
    const answer = { cabang: [{ description: long }, { description: "Lomba esai." }] };

    expect(withCabangDescriptionsCut(answer)).toEqual({
      cabang: [{ description: `${a(449)}.` }, { description: "Lomba esai." }],
    });
    expect(answer.cabang[0]?.description).toBe(long);
    expect(withCabangDescriptionsCut(null)).toBeNull();
    expect(withCabangDescriptionsCut({ cabang: "x" })).toEqual({ cabang: "x" });
  });
});
