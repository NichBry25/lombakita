// @vitest-environment node

import { describe, expect, it } from "vitest";
import { buildCabangEditNoticeBody, summarizeChangeCategories } from "./competition-change-summary";

describe("summarizeChangeCategories", () => {
  it("names the four words of the batched notice", () => {
    expect(
      summarizeChangeCategories([
        "minimumParticipantEntries",
        "prizes",
        "locationCity",
        "resultAnnouncementAt",
      ]),
    ).toEqual(["minimum peserta", "hadiah", "kota", "tanggal hasil"]);
  });

  it("keeps the first-seen order and each word once", () => {
    expect(summarizeChangeCategories(["description", "title", "description"])).toEqual([
      "deskripsi",
      "judul",
    ]);
  });

  it("names an unknown field lainnya", () => {
    expect(summarizeChangeCategories(["groupLink"])).toEqual(["lainnya"]);
  });
});

describe("buildCabangEditNoticeBody", () => {
  it("builds the body for a competition with several cabang", () => {
    expect(
      buildCabangEditNoticeBody({
        competitionTitle: "Olimpiade Sains",
        cabangTitle: "Biologi",
        changedFields: ["registrationEndAt", "description"],
      }),
    ).toBe(
      '"Olimpiade Sains" · Biologi diperbarui oleh penyelenggara. Bagian yang berubah: jadwal, deskripsi.',
    );
  });

  it("builds the body for a competition with one cabang", () => {
    expect(
      buildCabangEditNoticeBody({
        competitionTitle: "Olimpiade Sains",
        cabangTitle: null,
        changedFields: ["description"],
      }),
    ).toBe('"Olimpiade Sains" diperbarui oleh penyelenggara. Bagian yang berubah: deskripsi.');
  });

  it("falls back to detail when no field is named", () => {
    const body = buildCabangEditNoticeBody({
      competitionTitle: "Olimpiade Sains",
      cabangTitle: null,
      changedFields: [],
    });

    expect(body.endsWith("Bagian yang berubah: detail.")).toBe(true);
  });
});
