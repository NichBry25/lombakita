// @vitest-environment node

import { describe, expect, it } from "vitest";
import { LEGAL_DOCUMENT } from "@/config/company";
import { legalVersionCoversPublicWinners, publicWinnerNameFor } from "./public-winner-rules";

describe("legalVersionCoversPublicWinners", () => {
  const covered = ["2.0", "2.9", "2.10", "10.0", "2.0.1"];
  const notCovered = ["1.9", "1.10", "2", "v2.0", "2.x", "2.0-draft", "", null];

  it("names a winner only from version 2.0, comparing numbers", () => {
    for (const version of covered) {
      expect(legalVersionCoversPublicWinners(version), String(version)).toBe(true);
    }
    for (const version of notCovered) {
      expect(legalVersionCoversPublicWinners(version), String(version)).toBe(false);
    }
  });
});

describe("the version the legal pages carry", () => {
  it("is 2.14, whose minor counts as a number, and it covers public winner names", () => {
    expect(LEGAL_DOCUMENT.version).toBe("2.14");
    expect(legalVersionCoversPublicWinners(LEGAL_DOCUMENT.version)).toBe(true);
  });
});

describe("publicWinnerNameFor", () => {
  const fullName = "Budi Santoso Putra";

  it("shows the full name from the day the person turns 18 in WIB", () => {
    const publishedAt = new Date("2026-12-10T03:00:00.000Z");
    expect(publicWinnerNameFor(fullName, "2008-12-10", publishedAt)).toBe(fullName);
    expect(publicWinnerNameFor(fullName, "2008-12-11", publishedAt)).toBe("Budi");

    const lateEveningUtc = new Date("2026-12-09T20:00:00.000Z");
    expect(publicWinnerNameFor(fullName, "2008-12-10", lateEveningUtc)).toBe(fullName);

    const nextWibDay = new Date("2026-12-10T20:00:00.000Z");
    expect(publicWinnerNameFor(fullName, "2008-12-11", nextWibDay)).toBe(fullName);

    const justBeforeMidnightWib = new Date("2026-12-10T16:59:00.000Z");
    expect(publicWinnerNameFor(fullName, "2008-12-11", justBeforeMidnightWib)).toBe("Budi");
  });

  it("shows the first word of an adult's name only when the time is unknown", () => {
    expect(publicWinnerNameFor(fullName, "1990-01-01", null)).toBe("Budi");
  });

  it("keeps a one-word name and ignores extra spaces for a minor", () => {
    const publishedAt = new Date("2026-12-10T03:00:00.000Z");
    expect(publicWinnerNameFor("Sari", "2008-12-11", publishedAt)).toBe("Sari");
    expect(publicWinnerNameFor("  Budi   Santoso ", "2008-12-11", publishedAt)).toBe("Budi");
  });
});
