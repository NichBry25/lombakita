// @vitest-environment node

import { describe, expect, it } from "vitest";

import { LEGAL_DOCUMENT } from "@/config/company";
import { legalVersionCoversPublicWinners } from "@/lib/competitions/public-winner-rules";

const INDONESIAN_MONTH_NAMES = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

function indonesianLabelOf(isoDay: string): string {
  const [year, month, day] = isoDay.split("-").map(Number);
  return `${day} ${INDONESIAN_MONTH_NAMES[month! - 1]} ${year}`;
}

describe("LEGAL_DOCUMENT", () => {
  it("stamps a version that the public winner rule names", () => {
    expect(legalVersionCoversPublicWinners(LEGAL_DOCUMENT.version)).toBe(true);
  });

  it("states each date as a day and the Indonesian label of the same day", () => {
    const pairs = [
      [LEGAL_DOCUMENT.effectiveDate, LEGAL_DOCUMENT.effectiveDateLabel],
      [LEGAL_DOCUMENT.updatedDate, LEGAL_DOCUMENT.updatedDateLabel],
    ];

    for (const [isoDay, label] of pairs) {
      expect(isoDay).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(label).toBe(indonesianLabelOf(isoDay!));
    }
  });
});
