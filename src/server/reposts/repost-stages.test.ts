// @vitest-environment node

import { describe, expect, it } from "vitest";
import { MAX_REPOST_STAGE_TITLE_LENGTH, MAX_REPOST_STAGES } from "@/lib/reposts/repost-limits";
import { RepostError } from "@/server/reposts/repost-error";
import { readRepostStages } from "@/server/reposts/repost-stages";

const stage = (overrides: Record<string, unknown> = {}) => ({
  title: "Technical meeting",
  startDate: "2027-01-10",
  endDate: null,
  ...overrides,
});

const refusalOf = (raw: unknown) => {
  try {
    readRepostStages(raw);
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    return { message: error.message, details: error.details };
  }
  throw new Error("expected the list to be refused");
};

describe("readRepostStages", () => {
  it("keeps the order of the list and gives a single day no last day", () => {
    const list = [
      stage({ title: "Final", startDate: "2027-02-01", endDate: "2027-02-03" }),
      stage({ title: "  Technical meeting ", endDate: "2027-01-10" }),
    ];

    expect(readRepostStages(list)).toEqual([
      { title: "Final", startDate: "2027-02-01", endDate: "2027-02-03" },
      { title: "Technical meeting", startDate: "2027-01-10", endDate: null },
    ]);
  });

  it("takes as many rows as the limit and refuses one more", () => {
    const full = Array.from({ length: MAX_REPOST_STAGES }, () => stage());

    expect(readRepostStages(full)).toHaveLength(15);
    expect(refusalOf([...full, stage()])).toMatchObject({
      message: "Jadwal lain paling banyak 15 baris.",
      details: { fields: ["stages"], reason: "too_many_stages", limit: 15 },
    });
  });

  it.each([
    [{ title: "  " }, "Isi nama jadwal.", "stages.1.title"],
    [
      { title: "Hubungi 0812-3456-7890" },
      "Nama jadwal tidak boleh memuat tautan atau nomor telepon.",
      "stages.1.title",
    ],
    [
      { title: "Daftar di https://example.com/daftar" },
      "Nama jadwal tidak boleh memuat tautan atau nomor telepon.",
      "stages.1.title",
    ],
    [{ startDate: null }, "Isi tanggal mulai jadwal ini.", "stages.1.startDate"],
    [
      { endDate: "2027-01-09" },
      "Tanggal selesai tidak boleh sebelum tanggal mulai.",
      "stages.1.endDate",
    ],
  ])("refuses the row %j on its own field", (overrides, message, field) => {
    expect(refusalOf([stage(), stage(overrides)])).toMatchObject({
      message,
      details: { fields: [field] },
    });
  });

  it("refuses a title over its limit on its own field", () => {
    const title = "a".repeat(MAX_REPOST_STAGE_TITLE_LENGTH + 1);

    expect(refusalOf([stage({ title })])).toMatchObject({
      details: { fields: ["stages.0.title"], reason: "too_long", limit: 160 },
    });
  });
});
