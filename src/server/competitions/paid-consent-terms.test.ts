// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  assertCarriedConsentEqualsStored,
  assertShownFeeTermsEqualStored,
  carriedConsentEqualsStored,
  shownFeeTermsEqualStored,
  parseShownFeeWaves,
  shownLanguageOf,
  type CarriedFeeConsent,
  type StoredFeeWave,
} from "./paid-consent-terms";

const RULE = { id: "rule_1", basisPoints: 250, flatAmount: 0 };

const STORED: StoredFeeWave[] = [
  { categoryId: "cat_a", wavePosition: 0, amount: 50000, endsOn: "2027-01-31" },
  { categoryId: "cat_a", wavePosition: 1, amount: 75000, endsOn: null },
  { categoryId: "cat_b", wavePosition: 0, amount: 100000, endsOn: null },
];

const carriedRowOf = (wave: StoredFeeWave): CarriedFeeConsent => ({
  feeRuleId: RULE.id,
  feeBasisPoints: RULE.basisPoints,
  feeFlatAmount: RULE.flatAmount,
  categoryId: wave.categoryId,
  wavePosition: wave.wavePosition,
  feeAmount: wave.amount,
  consentedByUserId: "owner_1",
  consentedByRole: "institution_owner",
  consentedLanguage: null,
  consentedAt: new Date("2026-12-07T01:00:00.000Z"),
});

describe("shownFeeTermsEqualStored", () => {
  it("is equal when the rule and every wave match", () => {
    const shown = { feeRuleId: "rule_1", waves: [...STORED].reverse(), language: null };

    expect(shownFeeTermsEqualStored(shown, RULE, STORED)).toBe(true);
  });

  it("differs when the rule is another rule", () => {
    const shown = { feeRuleId: "rule_2", waves: STORED, language: null };

    expect(shownFeeTermsEqualStored(shown, RULE, STORED)).toBe(false);
  });

  it("differs when a stored wave is missing from what was shown", () => {
    const shown = { feeRuleId: "rule_1", waves: STORED.slice(0, 2), language: null };

    expect(shownFeeTermsEqualStored(shown, RULE, STORED)).toBe(false);
  });

  it("differs when what was shown holds a wave that is not stored", () => {
    const extra = { categoryId: "cat_b", wavePosition: 1, amount: 120000, endsOn: null };
    const shown = { feeRuleId: "rule_1", waves: [...STORED, extra], language: null };

    expect(shownFeeTermsEqualStored(shown, RULE, STORED)).toBe(false);
  });

  it("differs when one amount is different", () => {
    const changed = STORED.map((wave, index) => (index === 1 ? { ...wave, amount: 80000 } : wave));
    const shown = { feeRuleId: "rule_1", waves: changed, language: null };

    expect(shownFeeTermsEqualStored(shown, RULE, STORED)).toBe(false);
  });

  it("differs when one end date is different", () => {
    const moved = STORED.map((wave, index) =>
      index === 0 ? { ...wave, endsOn: "2027-03-31" } : wave,
    );
    const shown = { feeRuleId: "rule_1", waves: moved, language: null };

    expect(shownFeeTermsEqualStored(shown, RULE, STORED)).toBe(false);
  });

  it("differs when a shown end date is null and the stored one is a date", () => {
    const opened = STORED.map((wave, index) => (index === 0 ? { ...wave, endsOn: null } : wave));
    const shown = { feeRuleId: "rule_1", waves: opened, language: null };

    expect(shownFeeTermsEqualStored(shown, RULE, STORED)).toBe(false);
  });

  it("differs when the same wave is listed twice in place of another", () => {
    const [first, second] = STORED;
    const shown = { feeRuleId: "rule_1", waves: [first!, first!, second!], language: null };

    expect(shownFeeTermsEqualStored(shown, RULE, STORED)).toBe(false);
  });
});

describe("assertShownFeeTermsEqualStored", () => {
  it("refuses a press that shows no terms with competition_changed_during_edit", () => {
    expect(() => assertShownFeeTermsEqualStored(undefined, RULE, STORED)).toThrowError(
      expect.objectContaining({ code: "competition_changed_during_edit", httpStatus: 409 }),
    );
  });
});

describe("carriedConsentEqualsStored", () => {
  it("is equal when the rule terms and every wave match", () => {
    const carried = STORED.map(carriedRowOf);

    expect(carriedConsentEqualsStored(carried, RULE, STORED)).toBe(true);
  });

  it("differs when the basis points changed", () => {
    const carried = STORED.map(carriedRowOf);

    expect(carriedConsentEqualsStored(carried, { ...RULE, basisPoints: 300 }, STORED)).toBe(false);
  });

  it("differs when the flat amount changed", () => {
    const carried = STORED.map(carriedRowOf);

    expect(carriedConsentEqualsStored(carried, { ...RULE, flatAmount: 500 }, STORED)).toBe(false);
  });

  it("differs when the rule is another rule", () => {
    const carried = STORED.map(carriedRowOf);

    expect(carriedConsentEqualsStored(carried, { ...RULE, id: "rule_2" }, STORED)).toBe(false);
  });

  it("differs when a wave was saved with another amount", () => {
    const carried = STORED.map(carriedRowOf);
    const stored = STORED.map((wave, index) => (index === 0 ? { ...wave, amount: 55000 } : wave));

    expect(carriedConsentEqualsStored(carried, RULE, stored)).toBe(false);
  });

  it("differs when a wave was added after the consent", () => {
    const carried = STORED.map(carriedRowOf);
    const stored = [
      ...STORED,
      { categoryId: "cat_b", wavePosition: 1, amount: 120000, endsOn: null },
    ];

    expect(carriedConsentEqualsStored(carried, RULE, stored)).toBe(false);
  });

  it("stays equal when only a stored end date moved, because the consent binds amounts only", () => {
    const carried = STORED.map(carriedRowOf);
    const stored = STORED.map((wave, index) =>
      index === 0 ? { ...wave, endsOn: "2027-03-31" } : wave,
    );

    expect(carriedConsentEqualsStored(carried, RULE, stored)).toBe(true);
  });
});

describe("assertCarriedConsentEqualsStored", () => {
  it("throws competition_changed_during_edit on a difference", () => {
    const carried = STORED.map(carriedRowOf);

    expect(() =>
      assertCarriedConsentEqualsStored(carried, { ...RULE, basisPoints: 300 }, STORED),
    ).toThrowError(
      expect.objectContaining({ code: "competition_changed_during_edit", httpStatus: 409 }),
    );
  });
});

describe("shownLanguageOf", () => {
  it("reads id and en, and gives null for every other value", () => {
    expect({
      indonesian: shownLanguageOf("id"),
      english: shownLanguageOf("en"),
      capitals: shownLanguageOf("EN"),
      number: shownLanguageOf(1),
      object: shownLanguageOf({}),
      nullValue: shownLanguageOf(null),
      missing: shownLanguageOf(undefined),
    }).toEqual({
      indonesian: "id",
      english: "en",
      capitals: null,
      number: null,
      object: null,
      nullValue: null,
      missing: null,
    });
  });
});

describe("parseShownFeeWaves", () => {
  it("reads a list of well-formed waves, with an end date or with null", () => {
    const parsed = parseShownFeeWaves([
      { categoryId: "cat_a", wavePosition: 0, amount: 50000, endsOn: "2027-01-31" },
      { categoryId: "cat_a", wavePosition: 1, amount: 75000, endsOn: null },
    ]);

    expect(parsed).toEqual([
      { categoryId: "cat_a", wavePosition: 0, amount: 50000, endsOn: "2027-01-31" },
      { categoryId: "cat_a", wavePosition: 1, amount: 75000, endsOn: null },
    ]);
  });

  it("returns null for anything that is not a list of well-formed waves", () => {
    const wave = { categoryId: "cat_a", wavePosition: 0, amount: 1, endsOn: null };

    expect({
      notAList: parseShownFeeWaves("x"),
      textPosition: parseShownFeeWaves([{ ...wave, wavePosition: "0" }]),
      fractionAmount: parseShownFeeWaves([{ ...wave, amount: 1.5 }]),
      emptyCategory: parseShownFeeWaves([{ ...wave, categoryId: "" }]),
      notAnObject: parseShownFeeWaves([null]),
    }).toEqual({
      notAList: null,
      textPosition: null,
      fractionAmount: null,
      emptyCategory: null,
      notAnObject: null,
    });
  });

  it("refuses a wave without endsOn and a wave whose endsOn is not YYYY-MM-DD", () => {
    const withoutEndsOn = { categoryId: "cat_a", wavePosition: 0, amount: 1 };

    expect({
      missingEndsOn: parseShownFeeWaves([withoutEndsOn]),
      dayFirstEndsOn: parseShownFeeWaves([{ ...withoutEndsOn, endsOn: "31-01-2027" }]),
    }).toEqual({ missingEndsOn: null, dayFirstEndsOn: null });
  });
});
