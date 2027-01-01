// @vitest-environment node

import { describe, expect, it } from "vitest";
import { RepostError } from "@/server/reposts/repost-error";
import {
  assertGuidebookListWithinLimit,
  readRepostGuidebooks,
  withOldGuidebooks,
  type OldGuidebookHolder,
  type RepostGuidebookInput,
} from "@/server/reposts/repost-guidebook-list";

const LINK = "https://panduan.example.org/esai";

const refusalOf = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    return { code: error.code, message: error.message, details: error.details };
  }
  throw new Error("Nothing was refused");
};

const holder = (
  title: string,
  guidebookUrl: string | null = null,
  guidebookFileId: string | null = null,
): OldGuidebookHolder => ({ title, guidebookUrl, guidebookFileId });

const linked = (name: string, url: string): RepostGuidebookInput => ({ name, url, fileId: null });

describe("the reader of the guidebook list", () => {
  it("reads a link and a file, and names a guidebook with a blank name", () => {
    const read = readRepostGuidebooks([
      { name: "  Panduan Esai  ", url: `  ${LINK}  ` },
      { name: "   ", fileId: "file-1" },
      { url: "https://panduan.example.org/poster", fileId: null },
    ]);

    expect(read).toEqual([
      { name: "Panduan Esai", url: LINK, fileId: null },
      { name: "Dokumen lomba", url: null, fileId: "file-1" },
      { name: "Dokumen lomba", url: "https://panduan.example.org/poster", fileId: null },
    ]);
  });

  it.each<[string, unknown, string, string]>([
    ["a value that is no list", {}, "guidebooks", "Daftar dokumen lomba tidak valid."],
    ["an entry that is no object", [null], "guidebooks.0.url", "Dokumen lomba tidak valid."],
    [
      "a name over the limit",
      [{ name: "a".repeat(81), url: LINK }],
      "guidebooks.0.name",
      "Nama dokumen lomba terlalu panjang. Maksimal 80 karakter.",
    ],
    [
      "an entry with neither a link nor a file",
      [{ name: "Panduan", url: "", fileId: "" }],
      "guidebooks.0.url",
      "Setiap dokumen lomba diisi tautan atau berkas, salah satu saja.",
    ],
    [
      "an entry with both a link and a file",
      [{ url: LINK, fileId: "file-1" }],
      "guidebooks.0.url",
      "Setiap dokumen lomba diisi tautan atau berkas, salah satu saja.",
    ],
    [
      "a link that is no web link",
      [{ url: "panduan.pdf" }],
      "guidebooks.0.url",
      "Tautan dokumen lomba harus diawali http:// atau https://.",
    ],
    [
      "the same link twice",
      [{ url: LINK }, { url: "http://www.panduan.example.org/esai/?utm_source=ig" }],
      "guidebooks.1.url",
      "Dokumen lomba yang sama tidak boleh dicantumkan dua kali.",
    ],
    [
      "the same file twice",
      [{ fileId: "file-1" }, { name: "Lain", fileId: "file-1" }],
      "guidebooks.1.fileId",
      "Dokumen lomba yang sama tidak boleh dicantumkan dua kali.",
    ],
  ])("refuses %s", (_case, raw, field, message) => {
    const refusal = refusalOf(() => readRepostGuidebooks(raw));

    expect(refusal.code).toBe("repost_invalid_value");
    expect(refusal.message).toBe(message);
    expect(refusal.details?.fields).toEqual([field]);
  });

  it("takes a name of exactly the limit", () => {
    const [read] = readRepostGuidebooks([{ name: "a".repeat(80), url: LINK }]);

    expect(read?.name).toBe("a".repeat(80));
  });
});

describe("the limit of the guidebook list", () => {
  const listOf = (length: number): RepostGuidebookInput[] =>
    Array.from({ length }, (_unused, position) => linked("Panduan", `${LINK}/${position}`));

  it.each<[number, number]>([
    [10, 0],
    [12, 12],
    [11, 12],
  ])("takes %i sent beside %i stored", (sent, stored) => {
    expect(() => assertGuidebookListWithinLimit(listOf(sent), listOf(stored))).not.toThrow();
  });

  it.each<[number, number]>([
    [11, 0],
    [13, 12],
  ])("refuses %i sent beside %i stored", (sent, stored) => {
    const refusal = refusalOf(() => assertGuidebookListWithinLimit(listOf(sent), listOf(stored)));

    expect(refusal.details).toEqual({
      fields: ["guidebooks"],
      reason: "too_many_guidebooks",
      limit: 10,
    });
  });
});

describe("the names of the old guidebooks", () => {
  it("names a guidebook every cabang holds without a cabang title, and lists it once", () => {
    const cabang = [holder("Esai", LINK), holder("Poster", LINK)];

    expect(withOldGuidebooks([], cabang, null)).toEqual([linked("Dokumen lomba", LINK)]);
  });

  it("names a guidebook by the titles of the cabang that hold it, in cabang order", () => {
    const cabang = [
      holder("Esai", LINK),
      holder("Poster", null, "file-1"),
      holder("", LINK, "file-1"),
    ];

    expect(withOldGuidebooks([], cabang, null)).toEqual([
      linked("Esai, Cabang 3", LINK),
      { name: "Poster, Cabang 3", url: null, fileId: "file-1" },
    ]);
  });

  it("counts two spellings of one link once, under the first", () => {
    const cabang = [
      holder("Esai", LINK),
      holder("Poster", "http://www.panduan.example.org/esai/"),
      holder("Video"),
    ];

    expect(withOldGuidebooks([], cabang, null)).toEqual([linked("Esai, Poster", LINK)]);
  });

  it("cuts a long name to 80 characters and keeps each character whole", () => {
    const cabang = [holder(`${"a".repeat(79)}\u{1F600}`, LINK), holder("Poster")];

    const [guidebook] = withOldGuidebooks([], cabang, null);

    expect(guidebook?.name).toBe("a".repeat(79));
  });

  it("keeps the listed guidebooks first and repeats none of them", () => {
    const listed = [linked("Panduan umum", LINK)];
    const cabang = [holder("Esai", LINK, "file-1")];

    expect(withOldGuidebooks(listed, cabang, LINK)).toEqual([
      ...listed,
      { name: "Dokumen lomba", url: null, fileId: "file-1" },
    ]);
  });

  it("adds the guidebook link of a row that still holds the values", () => {
    expect(withOldGuidebooks([], [holder("Esai")], LINK)).toEqual([linked("Dokumen lomba", LINK)]);
  });
});
