// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  parseCompetitionPrizesInput,
  readCompetitionPrizesCategoryId,
  CompetitionPrizesInputError,
} from "@/server/competitions/competition-prizes-core";

describe("readCompetitionPrizesCategoryId", () => {
  it("reads the cabang a body names", () => {
    expect(readCompetitionPrizesCategoryId({ categoryId: "cabang_1", prizes: [] })).toBe(
      "cabang_1",
    );
  });

  it.each([
    ["a body with no cabang", { prizes: [] }],
    ["an empty cabang id", { categoryId: "", prizes: [] }],
    ["a cabang id that is not a string", { categoryId: 7, prizes: [] }],
    ["a body that is not an object", null],
  ])("reads null from %s", (_label, body) => {
    expect(readCompetitionPrizesCategoryId(body)).toBeNull();
  });
});

describe("parseCompetitionPrizesInput", () => {
  it("parses a valid prize list preserving order", () => {
    const prizes = parseCompetitionPrizesInput({
      prizes: [
        { rankLabel: "Juara 1", title: "Hadiah utama", cashAmount: 5000000, isCertificate: true },
        { title: "Sertifikat peserta", isCertificate: true },
      ],
    });
    expect(prizes).toHaveLength(2);
    expect(prizes[0]).toEqual({
      rankLabel: "Juara 1",
      title: "Hadiah utama",
      description: null,
      cashAmount: "5000000.00",
      isCertificate: true,
    });
    expect(prizes[1]!.cashAmount).toBeNull();
    expect(prizes[1]!.isCertificate).toBe(true);
  });

  it("accepts a numeric string cash amount and formats to 2 decimals", () => {
    const prizes = parseCompetitionPrizesInput({
      prizes: [{ title: "Uang tunai", cashAmount: "1500000.5", isCertificate: false }],
    });
    expect(prizes[0]!.cashAmount).toBe("1500000.50");
  });

  it("rejects a payload without a prizes array", () => {
    expect(() => parseCompetitionPrizesInput({})).toThrow(CompetitionPrizesInputError);
    expect(() => parseCompetitionPrizesInput({ prizes: "nope" })).toThrow(/must be an array/);
  });

  it("rejects more than the maximum number of prizes", () => {
    const many = Array.from({ length: 21 }, () => ({ title: "x", isCertificate: true }));
    expect(() => parseCompetitionPrizesInput({ prizes: many })).toThrow(/at most/);
  });

  it("requires a title on each prize", () => {
    expect(() =>
      parseCompetitionPrizesInput({ prizes: [{ title: "   ", cashAmount: 100 }] }),
    ).toThrow(/title is required/);
  });

  it("rejects a prize with neither cash nor certificate", () => {
    expect(() =>
      parseCompetitionPrizesInput({ prizes: [{ title: "Kosong", isCertificate: false }] }),
    ).toThrow(/cash amount or be a certificate/);
  });

  it("rejects a negative cash amount", () => {
    expect(() => parseCompetitionPrizesInput({ prizes: [{ title: "x", cashAmount: -1 }] })).toThrow(
      /must not be negative/,
    );
  });

  it("allows an empty prize list", () => {
    expect(parseCompetitionPrizesInput({ prizes: [] })).toEqual([]);
  });

  it("returns the id of a prize that carries one", () => {
    const prizes = parseCompetitionPrizesInput({
      prizes: [{ id: " p1 ", title: "Juara satu", cashAmount: 100, isCertificate: false }],
    });
    expect(prizes[0]!.id).toBe("p1");
  });

  it("leaves the id key out when none is sent", () => {
    const [withoutId, withNullId] = parseCompetitionPrizesInput({
      prizes: [
        { title: "Satu", cashAmount: 100, isCertificate: false },
        { id: null, title: "Dua", cashAmount: 100, isCertificate: false },
      ],
    });
    expect(withoutId).toEqual({
      rankLabel: null,
      title: "Satu",
      description: null,
      cashAmount: "100.00",
      isCertificate: false,
    });
    expect("id" in withNullId!).toBe(false);
  });

  it("refuses an id that is not a string", () => {
    expect(() =>
      parseCompetitionPrizesInput({
        prizes: [{ id: 7, title: "Satu", cashAmount: 100, isCertificate: false }],
      }),
    ).toThrow(CompetitionPrizesInputError);
    expect(() =>
      parseCompetitionPrizesInput({
        prizes: [{ id: 7, title: "Satu", cashAmount: 100, isCertificate: false }],
      }),
    ).toThrow("id must be a string or null");
  });
});
