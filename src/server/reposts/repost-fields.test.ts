// @vitest-environment node

import { describe, expect, it } from "vitest";
import { OUTDATED_PAGE_MESSAGE, RepostError } from "@/server/reposts/repost-error";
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

const refusalOf = (body: unknown) => {
  try {
    parseRepostInput(body);
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    const { code, httpStatus, message, details } = error;
    return { code, httpStatus, message, fields: details?.fields };
  }
  return null;
};

const OUTDATED_PAGE_REFUSAL = {
  code: "repost_page_outdated",
  httpStatus: 400,
  message: OUTDATED_PAGE_MESSAGE,
  fields: ["body"],
};

const OLD_LOMBA_KEYS = [
  "registrationUrl",
  "guidebookUrl",
  "registrationStartDate",
  "eventStartDate",
  "eventEndDate",
  "resultAnnouncementDate",
  "awardingDate",
  "location",
  "locationCity",
  "description",
];
const OLD_CABANG_KEYS = ["prizeTotalAmount", "prizeFirstAmount", "topicsNotStated"];

const OLD_PAGE_BODIES: [string, Record<string, unknown>][] = [
  ...OLD_LOMBA_KEYS.map((key): [string, Record<string, unknown>] => [key, { [key]: null }]),
  ...OLD_CABANG_KEYS.map((key): [string, Record<string, unknown>] => [
    `categories.0.${key}`,
    { categories: [{ [key]: null }] },
  ]),
];

describe("parseRepostInput refuses the request of an old page", () => {
  it.each(OLD_PAGE_BODIES)("refuses each old key, also when its value is null: %s", (_, body) => {
    expect(refusalOf(body)).toEqual(OUTDATED_PAGE_REFUSAL);
  });

  it("refuses it before it reads any field", () => {
    expect(refusalOf({ title: 5, registrationUrl: null })).toEqual(OUTDATED_PAGE_REFUSAL);
  });

  it("reads a partial save without an old key", () => {
    expect(parseRepostInput({ title: "Lomba Uji" })).toEqual({ title: "Lomba Uji" });
    expect(parseRepostInput({ categories: [] })).toEqual({ categories: [] });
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
