// @vitest-environment node

import { describe, expect, it } from "vitest";
import { CompetitionError } from "@/server/competitions/competition-core";
import {
  findMissingHostedCabangFields,
  readHostedCategories,
} from "@/server/competitions/hosted-cabang-fields";

const CATEGORY_NOT_FOUND = "Cabang tidak ditemukan di lomba ini.";
const FEE_STATE_REQUIRED =
  "Cabang berbayar harus menyebut harganya. Pilih Gratis atau isi gelombang biaya.";

const rawCabang = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  title: "Biologi",
  registrationEnd: { date: "2027-02-15", time: null },
  submissionDeadline: { date: "2027-03-01", time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["essay"],
  resultAnnouncement: { date: "2027-03-10", time: null },
  ...overrides,
});

const paidCabang = (feeWaves: unknown[], overrides: Record<string, unknown> = {}) =>
  rawCabang({ feeState: "stated", feeWaves, ...overrides });

const refusalOf = (raw: unknown) => {
  try {
    readHostedCategories(raw);
  } catch (error) {
    if (!(error instanceof CompetitionError)) throw error;
    return {
      code: error.code,
      status: error.httpStatus,
      message: error.message,
      fields: error.details?.fields,
    };
  }
  throw new Error("Expected the reader to refuse");
};

const invalidValue = (message: string, fields: string[]) => ({
  code: "competition_invalid_value",
  status: 400,
  message,
  fields,
});

describe("readHostedCategories", () => {
  it("stores fee basis and prize amounts NULL on a hosted cabang", () => {
    const [category] = readHostedCategories([
      paidCabang([{ amount: 50_000, endsOn: null }], {
        feeBasis: "per_team",
        prizeTotalAmount: 1_000_000,
        prizeFirstAmount: 500_000,
      }),
    ]);

    expect({
      id: category!.id,
      feeBasis: category!.feeBasis,
      prizeTotalAmount: category!.prizeTotalAmount,
      prizeFirstAmount: category!.prizeFirstAmount,
      feeWaves: category!.feeWaves,
    }).toEqual({
      id: null,
      feeBasis: null,
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      feeWaves: [{ amount: 50_000, endsOn: null }],
    });
  });

  it("refuses fee state not_stated on a hosted cabang", () => {
    expect(refusalOf([rawCabang({ feeState: "not_stated" })])).toEqual(
      invalidValue(FEE_STATE_REQUIRED, ["categories.0.feeState"]),
    );
  });

  it("refuses a wave of Rp0", () => {
    const refusal = refusalOf([
      paidCabang([
        { amount: 0, endsOn: "2027-02-01" },
        { amount: 75_000, endsOn: null },
      ]),
    ]);

    expect(refusal).toEqual(
      invalidValue("Harga setiap gelombang harus lebih dari Rp0.", [
        "categories.0.feeWaves.0.amount",
      ]),
    );
  });

  it("refuses a last wave with an end date", () => {
    const refusal = refusalOf([paidCabang([{ amount: 50_000, endsOn: "2027-02-01" }])]);

    expect(refusal).toEqual(
      invalidValue(
        "Gelombang terakhir tidak boleh punya tanggal akhir. Harga terakhir berlaku sampai pendaftaran cabang ditutup.",
        ["categories.0.feeWaves.0.endsOn"],
      ),
    );
  });

  it("refuses an earlier wave without an end date", () => {
    const refusal = refusalOf([
      paidCabang([
        { amount: 50_000, endsOn: null },
        { amount: 75_000, endsOn: null },
      ]),
    ]);

    expect(refusal).toEqual(
      invalidValue("Hanya gelombang terakhir yang boleh tanpa tanggal akhir.", [
        "categories.0.feeWaves.0.endsOn",
      ]),
    );
  });

  it("refuses an earlier wave ending on the cabang close date and keeps one ending the day before", () => {
    const wavesEndingOn = (endsOn: string) => [
      { amount: 50_000, endsOn },
      { amount: 75_000, endsOn: null },
    ];

    const refusal = refusalOf([paidCabang(wavesEndingOn("2027-02-15"))]);
    const [kept] = readHostedCategories([paidCabang(wavesEndingOn("2027-02-14"))]);

    expect(refusal).toEqual(
      invalidValue("Tanggal akhir gelombang harus sebelum tanggal penutupan pendaftaran cabang.", [
        "categories.0.feeWaves.0.endsOn",
      ]),
    );
    expect(kept!.feeWaves).toEqual(wavesEndingOn("2027-02-14"));
  });

  it("refuses an empty list and a list of 21", () => {
    expect(refusalOf([])).toEqual(
      invalidValue("Lomba harus punya minimal satu cabang.", ["categories"]),
    );
    expect(refusalOf(Array.from({ length: 21 }, () => rawCabang()))).toEqual(
      invalidValue("Maksimal 20 cabang lomba.", ["categories"]),
    );
  });

  it("keeps the entry's limits per cabang", () => {
    const sixTopics = ["essay", "debate", "olympiad", "business", "law", "finance"];
    const sixWaves = Array.from({ length: 6 }, (_, index) => ({
      amount: 10_000 + index,
      endsOn: index === 5 ? null : `2027-01-0${index + 1}`,
    }));

    expect(refusalOf([rawCabang({ topics: sixTopics })])).toEqual(
      invalidValue("Topik maksimal 5.", ["categories.0.topics"]),
    );
    expect(refusalOf([rawCabang({ description: "x".repeat(501) })])).toEqual(
      invalidValue("Deskripsi cabang maksimal 500 karakter.", ["categories.0.description"]),
    );
    expect(refusalOf([paidCabang(sixWaves)])).toEqual(
      invalidValue("Gelombang biaya maksimal 5.", ["categories.0.feeWaves"]),
    );
  });

  it("reads team sizes by mode", () => {
    const sizesOf = (overrides: Record<string, unknown>) => {
      const [category] = readHostedCategories([rawCabang(overrides)]);
      return { minTeamSize: category!.minTeamSize, maxTeamSize: category!.maxTeamSize };
    };

    expect(sizesOf({ mode: "individual", minTeamSize: 2, maxTeamSize: 3 })).toEqual({
      minTeamSize: null,
      maxTeamSize: null,
    });
    expect(sizesOf({ mode: "both", minTeamSize: 3, maxTeamSize: 4 })).toEqual({
      minTeamSize: 1,
      maxTeamSize: 4,
    });
    expect(refusalOf([rawCabang({ mode: "team", minTeamSize: 1, maxTeamSize: 3 })])).toEqual(
      invalidValue("team mode requires minTeamSize >= 2", ["categories.0.minTeamSize"]),
    );
    expect(refusalOf([rawCabang({ mode: "team", minTeamSize: 4, maxTeamSize: 3 })])).toEqual(
      invalidValue("Anggota tim minimum tidak boleh melebihi anggota tim maksimum.", [
        "categories.0.minTeamSize",
      ]),
    );
  });

  it("reads the minimum and the result date", () => {
    const minimumOf = (value: unknown) => {
      const overrides = value === undefined ? {} : { minimumParticipantEntries: value };
      return readHostedCategories([rawCabang(overrides)])[0]!.minimumParticipantEntries;
    };

    expect({ five: minimumOf(5), zero: minimumOf(0), absent: minimumOf(undefined) }).toEqual({
      five: 5,
      zero: 0,
      absent: null,
    });
    expect(refusalOf([rawCabang({ minimumParticipantEntries: -1 })])).toEqual(
      invalidValue("Minimum peserta harus berupa bilangan bulat yang valid.", [
        "categories.0.minimumParticipantEntries",
      ]),
    );
    const [category] = readHostedCategories([
      rawCabang({ resultAnnouncement: { date: "2027-03-01", time: null } }),
    ]);
    expect(category!.resultAnnouncement).toEqual({ date: "2027-03-01", time: null });
  });

  it("refuses an id that is not a string", () => {
    expect(refusalOf([rawCabang({ id: 42 })])).toEqual(
      invalidValue(CATEGORY_NOT_FOUND, ["categories.0.id"]),
    );
  });

  it("keeps a string id and reads an absent id as null", () => {
    const categories = readHostedCategories([rawCabang({ id: "cabang_1" }), rawCabang()]);

    expect(categories.map((category) => category.id)).toEqual(["cabang_1", null]);
  });
});

describe("findMissingHostedCabangFields", () => {
  const missingOf = (overrides: Record<string, unknown>) =>
    findMissingHostedCabangFields(readHostedCategories([overrides])).map((item) => item.field);

  it("names every completeness field a cabang lacks", () => {
    const failures = findMissingHostedCabangFields(readHostedCategories([{}]));

    expect(failures).toEqual(
      [
        "title",
        "registrationEnd",
        "submissionDeadline",
        "audience",
        "mode",
        "feeState",
        "topics",
        "resultAnnouncement",
      ].map((key) => ({
        field: `categories.0.${key}`,
        code: "missing",
        message: `categories.0.${key} is required to publish`,
      })),
    );
  });

  it("asks a team cabang for both sizes and a mixed cabang for its maximum", () => {
    const withoutOwn = { title: "Biologi", topics: ["essay"] };

    expect(missingOf({ ...withoutOwn, mode: "team" })).toEqual(
      expect.arrayContaining(["categories.0.minTeamSize", "categories.0.maxTeamSize"]),
    );
    const mixed = missingOf({ ...withoutOwn, mode: "both" });
    expect(mixed).toContain("categories.0.maxTeamSize");
    expect(mixed).not.toContain("categories.0.minTeamSize");
  });

  it("asks a stated cabang for its waves", () => {
    // The reader refuses a stated cabang without waves, so only a stored one can lack them.
    const [complete] = readHostedCategories([rawCabang()]);
    const failures = findMissingHostedCabangFields([
      { ...complete!, feeState: "stated", feeWaves: [] },
    ]);

    expect(failures.map((item) => item.field)).toEqual(["categories.0.feeWaves"]);
  });

  it("reports a complete cabang as complete and an empty list as one failure on categories", () => {
    expect(findMissingHostedCabangFields(readHostedCategories([rawCabang()]))).toEqual([]);
    expect(findMissingHostedCabangFields([])).toEqual([
      {
        field: "categories",
        code: "missing",
        message: "at least one category is required to publish",
      },
    ]);
  });

  it("reports a list over 20 as one failure on categories", () => {
    const [complete] = readHostedCategories([rawCabang()]);

    expect(findMissingHostedCabangFields(Array.from({ length: 21 }, () => complete!))).toEqual([
      { field: "categories", code: "missing", message: "at most 20 categories are allowed" },
    ]);
  });
});
