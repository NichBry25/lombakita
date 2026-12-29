// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  VALUE_MARK,
  indonesianPairFinder,
  leftoversOf,
  markedPairsTooShortToCompare,
  withoutSeedTexts,
  type LanguagePair,
} from "./lib-language-leftovers.mjs";

const pairOf = (place: string, id: string, en: string): LanguagePair => ({ place, id, en });

const SAVE = pairOf("a-words:A.save", "Simpan", "Save");
const DEADLINE = pairOf(
  "a-words:A.deadline",
  `Pendaftaran ${VALUE_MARK} ditutup dalam ${VALUE_MARK} jam`,
  `Registration for ${VALUE_MARK} closes within ${VALUE_MARK} hours`,
);

const placeFoundIn = (text: string, pairs: LanguagePair[]) =>
  indonesianPairFinder(pairs)(text)?.place ?? null;

describe("a text without marks", () => {
  it("counts when it is the whole Indonesian side", () => {
    expect(placeFoundIn("Simpan", [SAVE])).toBe("a-words:A.save");
  });

  it("does not count when it only contains the Indonesian side", () => {
    expect(placeFoundIn("Simpan lomba", [SAVE])).toBeNull();
  });

  it("does not count when an English side holds the same text", () => {
    const menu = pairOf("b-words:B.menu", "Daftar", "Register");
    const list = pairOf("b-words:B.list", "Lihat", "Daftar");

    expect(placeFoundIn("Daftar", [menu, list])).toBeNull();
  });

  it("is filed under the first place that holds it", () => {
    const again = pairOf("b-words:B.save", "Simpan", "Keep");

    expect(placeFoundIn("Simpan", [SAVE, again])).toBe("a-words:A.save");
  });
});

describe("a text with marks", () => {
  it("counts when the whole shape matches, whatever stands in the marks", () => {
    expect(placeFoundIn("Pendaftaran Robot (2026) ditutup dalam 3 jam", [DEADLINE])).toBe(
      "a-words:A.deadline",
    );
  });

  it("does not count when the text merely contains the shape", () => {
    expect(placeFoundIn("Info: Pendaftaran Robot ditutup dalam 3 jam lagi", [DEADLINE])).toBeNull();
  });

  it("does not count when no fixed piece holds twelve letters and digits", () => {
    const short = pairOf("a-words:A.by", `Oleh ${VALUE_MARK}`, `By ${VALUE_MARK}`);

    expect(placeFoundIn("Oleh Sari", [short])).toBeNull();
  });

  it("does not count when an English side has the same shape", () => {
    const address = pairOf(
      "a-words:A.address",
      `lombakita.com/${VALUE_MARK}`,
      `lombakita.com/${VALUE_MARK}`,
    );

    expect(placeFoundIn("lombakita.com/sari", [address])).toBeNull();
  });
});

describe("markedPairsTooShortToCompare", () => {
  it("names the text with marks that no page is compared with, and no other", () => {
    const short = pairOf("a-words:A.by", `Oleh ${VALUE_MARK}`, `By ${VALUE_MARK}`);
    const same = pairOf("a-words:A.count", `(${VALUE_MARK})`, `(${VALUE_MARK})`);

    expect(markedPairsTooShortToCompare([SAVE, DEADLINE, short, same])).toEqual([short]);
  });
});

describe("leftoversOf", () => {
  it("counts the places of the page that show the text of one entry, with spaces made single", () => {
    const shown = ["  Simpan\n", "Simpan", "Save"];

    const [leftover] = leftoversOf(shown, indonesianPairFinder([SAVE]));

    expect(leftover).toMatchObject({ place: "a-words:A.save", english: "Save", places: 2 });
    expect([...leftover!.texts]).toEqual(["Simpan"]);
  });
});

describe("withoutSeedTexts", () => {
  const entry = { page: "06-detail-open", text: "Sertifikat", reason: "a seeded prize" };

  it("takes the text out on the page the entry names, and says it was met", () => {
    const { kept, met } = withoutSeedTexts("06-detail-open", [" Sertifikat ", "Save"], [entry]);

    expect(kept).toEqual(["Save"]);
    expect([...met]).toEqual([entry]);
  });

  it("keeps the text on every other page", () => {
    const { kept, met } = withoutSeedTexts("37-inbox", ["Sertifikat"], [entry]);

    expect(kept).toEqual(["Sertifikat"]);
    expect(met.size).toBe(0);
  });
});
