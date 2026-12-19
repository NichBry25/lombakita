// @vitest-environment node

import { describe, expect, it } from "vitest";
import { parseRepostInput } from "@/server/reposts/repost-fields";

const refusalTextOf = (body: unknown): string => {
  try {
    parseRepostInput(body);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "no refusal";
};

const statedCategory = (overrides: Record<string, unknown>) => ({
  title: "Fisika",
  feeState: "stated",
  feeBasis: "per_person",
  ...overrides,
});

describe("parseRepostInput lomba description validation", () => {
  it("names the lomba description in its refusals", () => {
    expect({
      notText: refusalTextOf({ description: 42 }),
      tooLong: refusalTextOf({ description: "a".repeat(501) }),
    }).toEqual({
      notText: "Deskripsi lomba harus teks.",
      tooLong: "Deskripsi lomba maksimal 500 karakter.",
    });
  });
});

describe("parseRepostInput category validation", () => {
  it("the category validation texts name no cabang", () => {
    const closeOnTheTenth = { date: "2027-01-10", time: null };
    const waveAfterTheClose = { amount: 50_000, endsOn: "2027-01-20" };
    const lastWave = { amount: 75_000, endsOn: null };

    expect({
      categoriesNotAList: refusalTextOf({ categories: "Fisika" }),
      categoryNotAnObject: refusalTextOf({ categories: ["Fisika"] }),
      paidWithNoWave: refusalTextOf({ categories: [statedCategory({ feeWaves: [] })] }),
      waveAfterTheClose: refusalTextOf({
        categories: [
          statedCategory({
            registrationEnd: closeOnTheTenth,
            feeWaves: [waveAfterTheClose, lastWave],
          }),
        ],
      }),
    }).toEqual({
      categoriesNotAList: "Daftar lomba tidak valid.",
      categoryNotAnObject: "Data lomba tidak valid.",
      paidWithNoWave: "Isi minimal satu biaya.",
      waveAfterTheClose: "Tanggal akhir gelombang tidak boleh setelah penutupan pendaftaran.",
    });
  });

  it("refuses an end date on the last wave, so the prices cover the whole registration", () => {
    const onlyWaveEnding = { amount: 50_000, endsOn: "2027-01-05" };

    expect(refusalTextOf({ categories: [statedCategory({ feeWaves: [onlyWaveEnding] })] })).toBe(
      "Gelombang terakhir tidak boleh punya tanggal akhir. Harga terakhir berlaku sampai pendaftaran cabang ditutup.",
    );
  });
});
