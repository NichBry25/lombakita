import { describe, expect, it } from "vitest";
import {
  earliestFeeRuleStartDate,
  FEE_RULE_START_TOO_EARLY_MESSAGE,
} from "@/lib/finance/fee-rule-start";

describe("earliestFeeRuleStartDate", () => {
  it("gives the WIB date 15 days after today", () => {
    expect(earliestFeeRuleStartDate(new Date("2026-12-19T03:00:00.000Z"))).toBe("2027-01-03");
    expect(earliestFeeRuleStartDate(new Date("2026-12-19T16:59:59.000Z"))).toBe("2027-01-03");
    expect(earliestFeeRuleStartDate(new Date("2026-12-19T17:00:00.000Z"))).toBe("2027-01-04");
  });
});

describe("FEE_RULE_START_TOO_EARLY_MESSAGE", () => {
  it("carries the developer's sentence", () => {
    expect(FEE_RULE_START_TOO_EARLY_MESSAGE).toBe(
      "Aturan biaya baru berlaku paling cepat 14 hari setelah disimpan, agar penyelenggara sempat menyetujui.",
    );
  });
});
