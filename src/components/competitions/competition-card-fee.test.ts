// @vitest-environment node

import { describe, expect, it } from "vitest";
import { competitionCardFeeText } from "./competition-card-fee";

// The rupiah formatter puts a no-break space between "Rp" and the number.
const rupiah = (digits: string): string => `Rp ${digits}`;

const repostFee = (
  lowestPriceToday: number | null,
  everyCabangStatesPrice: boolean,
  statedPricesAllEqual: boolean,
) =>
  competitionCardFeeText({
    kind: "cabang",
    lowestPriceToday,
    everyCabangStatesPrice,
    statedPricesAllEqual,
  });

describe("competitionCardFeeText", () => {
  it("says the fee is not stated when no cabang states a price today", () => {
    expect(repostFee(null, false, true)).toBe("Biaya tidak disebut");
  });

  it("says Gratis when every cabang states the same price and it is 0", () => {
    expect(repostFee(0, true, true)).toBe("Gratis");
  });

  it("shows the price when every cabang states the same price above 0", () => {
    expect(repostFee(50000, true, true)).toBe(rupiah("50.000"));
  });

  it("says Mulai Gratis when a free cabang sits beside a paid one", () => {
    expect(repostFee(0, true, false)).toBe("Mulai Gratis");
  });

  it("says Mulai with the lowest price when the prices differ", () => {
    expect(repostFee(25000, true, false)).toBe(`Mulai ${rupiah("25.000")}`);
  });

  it("says Mulai with the lowest stated price when one cabang states none", () => {
    expect(repostFee(25000, false, true)).toBe(`Mulai ${rupiah("25.000")}`);
    expect(repostFee(0, false, true)).toBe("Mulai Gratis");
  });

  it("shows a hosted fee above 0 in its own currency", () => {
    expect(competitionCardFeeText({ kind: "hosted", amount: 50000, currency: "IDR" })).toBe(
      rupiah("50.000"),
    );
    expect(competitionCardFeeText({ kind: "hosted", amount: 10, currency: "USD" })).not.toContain(
      "Rp",
    );
  });

  it("says Gratis for a hosted fee of 0 or no fee", () => {
    expect(competitionCardFeeText({ kind: "hosted", amount: 0, currency: "IDR" })).toBe("Gratis");
    expect(competitionCardFeeText({ kind: "hosted", amount: null, currency: null })).toBe("Gratis");
  });
});
