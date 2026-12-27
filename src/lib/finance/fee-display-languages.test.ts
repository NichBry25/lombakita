// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeFeeTerms, formatBasisPoints } from "@/lib/finance/fee-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { Database } from "@/server/db/client";
import { loadFeeConsentBanner } from "@/server/finance/organiser-fee-consent";
import { readRequestLanguage } from "@/server/language/request-language";

const { mockResolveFeeRule } = vi.hoisted(() => ({ mockResolveFeeRule: vi.fn() }));

vi.mock("@/server/finance/fee-rule-service", () => ({
  FeeRuleError: class extends Error {},
  resolveFeeRule: mockResolveFeeRule,
}));
vi.mock("@/server/finance/fee-rule-consent", () => ({
  isFeeRuleConsentHeld: vi.fn(async () => false),
  listOpenPaidLombas: vi.fn(async () => [{ id: "comp_1" }]),
}));

const TERMS = {
  basisPoints: 250,
  flatAmount: 1000,
  minimumFeeAmount: 5000,
  maximumFeeAmount: 50000,
  currency: "IDR",
};

const withPlainSpaces = (text: string): string => text.replace(/\s/g, " ");

describe("the line of a rate", () => {
  it.each([
    ["id", "2,5% + Rp 1.000, minimal Rp 5.000, maksimal Rp 50.000"],
    ["en", "2.5% + Rp 1,000, minimum Rp 5,000, maximum Rp 50,000"],
  ] as const)("names every part in %s", (language, line) => {
    expect(withPlainSpaces(describeFeeTerms(TERMS, language))).toBe(line);
  });

  it.each([
    ["id", "0%", "12,75%"],
    ["en", "0%", "12.75%"],
  ] as const)("writes a percentage in %s", (language, whole, fraction) => {
    expect(formatBasisPoints(0, language)).toBe(whole);
    expect(formatBasisPoints(1275, language)).toBe(fraction);
  });
});

// The loader reads the institution of the competition first and the institution's name last.
const databaseHolding = (rows: unknown[][]): Database => {
  const answers = [...rows];
  const query = {
    from: () => query,
    where: () => query,
    limit: async () => answers.shift() ?? [],
  };
  return { select: () => query } as unknown as Database;
};

const NEW_RULE = {
  id: "rule_new",
  ...TERMS,
  feeFlatAmount: 1000,
  effectiveFrom: new Date("2027-01-03T08:00:00.000Z"),
};

const OLD_RULE = { ...NEW_RULE, id: "rule_old", basisPoints: 150, flatAmount: 0 };

describe("the approval view the server builds", () => {
  beforeEach(() => {
    mockResolveFeeRule.mockReset();
    mockResolveFeeRule.mockResolvedValueOnce(NEW_RULE).mockResolvedValueOnce(OLD_RULE);
  });

  const loadIn = async (language: AppLanguage) => {
    vi.mocked(readRequestLanguage).mockResolvedValue(language);
    const db = databaseHolding([[{ institutionId: "inst-1" }], [{ displayName: "Komunitas" }]]);
    const view = await loadFeeConsentBanner("comp_1", new Date("2027-01-05T00:00:00.000Z"), db);
    return {
      startDateText: view?.startDateText,
      currentTermsText: withPlainSpaces(view?.currentTermsText ?? ""),
      newTermsText: withPlainSpaces(view?.newTermsText ?? ""),
    };
  };

  it("writes its texts in English for an English request", async () => {
    await expect(loadIn("en")).resolves.toEqual({
      startDateText: "3 January 2027 at 15:00 WIB",
      currentTermsText: "1.5%, minimum Rp 5,000, maximum Rp 50,000",
      newTermsText: "2.5% + Rp 1,000, minimum Rp 5,000, maximum Rp 50,000",
    });
  });

  it("writes its texts in Indonesian for an Indonesian request", async () => {
    await expect(loadIn("id")).resolves.toEqual({
      startDateText: "3 Januari 2027 pukul 15.00 WIB",
      currentTermsText: "1,5%, minimal Rp 5.000, maksimal Rp 50.000",
      newTermsText: "2,5% + Rp 1.000, minimal Rp 5.000, maksimal Rp 50.000",
    });
  });
});
