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
      expect(cutDescription(`${a(1949)}${mark} ${b(100)}`)).toBe(`${a(1949)}${mark}`);
    }

    const cut = cutDescription(`${a(1999)}. ${b(10)}`);

    expect(cut).toHaveLength(2000);
    expect(cut.endsWith(".")).toBe(true);
  });

  it("cuts a long text at its last space when no sentence ends inside the limit", () => {
    expect(cutDescription(`${a(1949)} ${b(100)}`)).toBe(a(1949));
    expect(cutDescription(`${a(1900)} ${b(50)}.${"c".repeat(100)}`)).toBe(a(1900));
    expect(cutDescription(a(2100))).toBe(a(2000));
  });

  it("cuts at a sentence end before a line break", () => {
    expect(cutDescription(`${a(1949)}.\n${b(100)}`)).toBe(`${a(1949)}.`);
  });

  it("cuts at a line break when no sentence ends inside the limit", () => {
    expect(cutDescription(`${a(1949)}\n${b(100)}`)).toBe(a(1949));
  });

  it("leaves a text inside the limit as it is", () => {
    const text = `${a(1999)}.`;

    expect(cutDescription(text)).toBe(text);
  });
});

describe("withCabangDescriptionsCut", () => {
  it("cuts only the long cabang descriptions of an answer and changes nothing of the one given", () => {
    const long = `${a(1949)}. ${b(100)}`;
    const answer = { cabang: [{ description: long }, { description: "Lomba esai." }] };

    expect(withCabangDescriptionsCut(answer)).toEqual({
      cabang: [
        { description: `${a(1949)}.`, description_rest: b(100) },
        { description: "Lomba esai." },
      ],
    });
    expect(answer.cabang[0]?.description).toBe(long);
    expect(withCabangDescriptionsCut(null)).toBeNull();
    expect(withCabangDescriptionsCut({ cabang: "x" })).toEqual({ cabang: "x" });
  });
});
