import { describe, expect, it } from "vitest";
import { emptyCategory } from "@/components/reposts/repost-form-values";
import {
  checkNotesOf,
  checkRowsOf,
  longDateOf,
  repostCheckFieldLabelsOf,
} from "@/components/reposts/repost-reading-check-rows";
import { websiteSkipLineOf } from "@/components/reposts/repost-reading-panel";
import type {
  ReadingCheck,
  ReadingCheckField,
  ReadingCheckReason,
} from "@/server/reposts/repost-reading-checks";
import type { WebsiteSkipReason } from "@/server/reposts/repost-reading-website";

const checkOf = (
  field: ReadingCheckField,
  reason: ReadingCheckReason,
  candidates: ReadingCheck["candidates"] = [],
): ReadingCheck => ({
  field,
  reason,
  candidates,
  suggestion: null,
  cabangIndex: null,
  cabangLabel: null,
});

const linesOf = (check: ReadingCheck, language: "id" | "en"): string[] =>
  (checkRowsOf([check], language)[0]?.lines ?? []).map((line) => line.replace(/\s+/g, " "));

describe("the note of each reason of a check in both languages", () => {
  it.each<[ReadingCheckReason, string, string]>([
    ["sources_differ", "Perlu dicek: sumber berbeda", "Needs a check: the sources differ"],
    [
      "not_stated",
      "Perlu dicek: tidak disebut di sumber",
      "Needs a check: not stated in the sources",
    ],
    ["qr_only", "Perlu dicek: hanya ada kode QR", "Needs a check: there is only a QR code"],
    [
      "words_only",
      "Perlu dicek: hadiah hanya ditulis dengan kata",
      "Needs a check: the prize is written only in words",
    ],
    [
      "date_before_close",
      "Perlu dicek: tanggal sebelum pendaftaran ditutup",
      "Needs a check: the date is before registration closes",
    ],
    [
      "named_after_event",
      "Perlu dicek: sama dengan judul lomba",
      "Needs a check: same as the competition title",
    ],
    [
      "awarding_out_of_order",
      "Perlu dicek: tanggal sebelum jadwal lain",
      "Needs a check: the date is before other scheduled dates",
    ],
  ])("notes %s", (reason, indonesian, english) => {
    const checks = [checkOf("location", reason)];
    const cabang = emptyCategory();

    expect(checkNotesOf(checks, [cabang], "id")[cabang.key]?.location).toBe(indonesian);
    expect(checkNotesOf(checks, [cabang], "en")[cabang.key]?.location).toBe(english);
  });
});

describe("the line of each reason a website was not read in both languages", () => {
  it.each<[WebsiteSkipReason, string, string]>([
    [
      "website_unreachable",
      "Situs tidak terbaca: halaman tidak bisa dibuka.",
      "Could not read the website: the page cannot be opened.",
    ],
    [
      "website_not_html",
      "Situs tidak terbaca: tautan ini bukan halaman web.",
      "Could not read the website: this link is not a web page.",
    ],
    [
      "website_too_large",
      "Situs tidak terbaca: halaman terlalu besar.",
      "Could not read the website: the page is too large.",
    ],
    [
      "website_no_text",
      "Situs tidak terbaca: halaman tidak memuat teks.",
      "Could not read the website: the page contains no text.",
    ],
  ])("writes %s", (reason, indonesian, english) => {
    expect(websiteSkipLineOf(reason, "id")).toBe(indonesian);
    expect(websiteSkipLineOf(reason, "en")).toBe(english);
  });
});

describe("the values of a check in both languages", () => {
  it("writes a date of each language", () => {
    expect(longDateOf("2027-08-01", "id")).toBe("1 Agustus 2027");
    expect(longDateOf("2027-08-01", "en")).toBe("1 August 2027");
  });

  it.each([
    ["50000 per orang", "Poster: Rp 50.000 per orang", "Poster: Rp 50,000 per person"],
    [
      "50000, 75000 per tim",
      "Poster: Rp 50.000, Rp 75.000 per tim",
      "Poster: Rp 50,000, Rp 75,000 per team",
    ],
    ["lima puluh ribu", "Poster: lima puluh ribu", "Poster: lima puluh ribu"],
  ])("writes the fee %s", (value, indonesian, english) => {
    const check = checkOf("fee", "sources_differ", [{ source: "poster", value }]);

    expect(linesOf(check, "id")).toEqual([indonesian]);
    expect(linesOf(check, "en")).toEqual([english]);
  });

  it.each([
    ["poster", "Poster", "Poster"],
    ["caption", "Keterangan", "Caption"],
    ["document", "Dokumen", "Document"],
    ["website", "Situs", "Website"],
  ] as const)("names the source %s", (source, indonesian, english) => {
    const candidates = [{ source, value: "Juara" }];
    const check = checkOf("competition_title", "sources_differ", candidates);

    expect(linesOf(check, "id")).toEqual([`${indonesian}: Juara`]);
    expect(linesOf(check, "en")).toEqual([`${english}: Juara`]);
  });

  it("names the field a check concerns", () => {
    const check = checkOf("registration_link", "qr_only");

    expect(checkRowsOf([check], "id")[0]?.label).toBe("Tautan pendaftaran");
    expect(checkRowsOf([check], "en")[0]?.label).toBe("Registration link");
  });

  it("names the event days of a branch as the form does", () => {
    const checks = [checkOf("event_start", "not_stated"), checkOf("event_end", "not_stated")];
    const labelsOf = (language: "id" | "en") =>
      checkRowsOf(checks, language, repostCheckFieldLabelsOf(language)).map((row) => row.label);
    const hostedLabelsOf = (language: "id" | "en") =>
      checkRowsOf(checks, language).map((row) => row.label);

    expect(labelsOf("id")).toEqual(["Pelaksanaan mulai", "Pelaksanaan selesai"]);
    expect(labelsOf("en")).toEqual(["Event start", "Event end"]);
    expect(hostedLabelsOf("id")).toEqual(["Acara mulai", "Acara selesai"]);
    expect(hostedLabelsOf("en")).toEqual(["Event start", "Event end"]);
  });
});
