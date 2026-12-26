import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.TZ = "America/New_York";
});

import {
  earliestFeeRuleStart,
  earliestFeeRuleStartMinute,
  FEE_RULE_START_TOO_EARLY_MESSAGE,
  feeRuleStartTooEarlyMessage,
  formatFeeRuleStart,
  formatFeeRuleStartShort,
  wibDateTimeInputValue,
} from "@/lib/finance/fee-rule-start";

describe("the zone of this file", () => {
  it("runs in a zone that is not WIB", () => {
    expect(new Date("2027-01-03T15:00").toISOString()).toBe("2027-01-03T20:00:00.000Z");
  });
});

describe("earliestFeeRuleStart", () => {
  it("puts the earliest start exactly 14 times 24 hours after the save", () => {
    const earliest = earliestFeeRuleStart(new Date("2026-12-20T08:00:00.000Z"));

    expect(earliest.toISOString()).toBe("2027-01-03T08:00:00.000Z");
  });
});

describe("earliestFeeRuleStartMinute", () => {
  it("rounds the earliest minute up and never down", () => {
    const partWayIntoMinute = earliestFeeRuleStartMinute(new Date("2026-12-20T08:00:30.000Z"));
    const onTheMinute = earliestFeeRuleStartMinute(new Date("2026-12-20T08:00:00.000Z"));

    expect(partWayIntoMinute.toISOString()).toBe("2027-01-03T08:01:00.000Z");
    expect(onTheMinute.toISOString()).toBe("2027-01-03T08:00:00.000Z");
  });
});

describe("wibDateTimeInputValue", () => {
  it("writes the WIB wall clock of the date-time field", () => {
    expect(wibDateTimeInputValue(new Date("2027-01-03T08:01:00.000Z"))).toBe("2027-01-03T15:01");
    expect(wibDateTimeInputValue(new Date("2027-01-03T17:30:00.000Z"))).toBe("2027-01-04T00:30");
  });
});

describe("formatFeeRuleStart and formatFeeRuleStartShort", () => {
  it("writes a start with its time and its zone", () => {
    const start = new Date("2027-01-03T08:00:00.000Z");

    expect(formatFeeRuleStart(start, "id")).toBe("3 Januari 2027 pukul 15.00 WIB");
    expect(formatFeeRuleStartShort(start, "id")).toBe("3 Jan 2027, 15.00 WIB");
    expect(formatFeeRuleStartShort("2027-01-03T08:00:00.000Z", "id")).toBe("3 Jan 2027, 15.00 WIB");
    expect(formatFeeRuleStartShort(new Date("2026-12-17T17:00:00.000Z"), "id")).toBe(
      "18 Des 2026, 00.00 WIB",
    );
  });
});

describe("FEE_RULE_START_TOO_EARLY_MESSAGE", () => {
  it("carries the developer's sentence", () => {
    expect(FEE_RULE_START_TOO_EARLY_MESSAGE).toBe(
      "Aturan biaya baru berlaku paling cepat 14 hari setelah disimpan, agar penyelenggara sempat menyetujui.",
    );
  });
});

describe("feeRuleStartTooEarlyMessage", () => {
  it("adds the earliest start now to the developer's sentence", () => {
    expect(feeRuleStartTooEarlyMessage(new Date("2026-12-20T08:02:10.000Z"))).toBe(
      "Aturan biaya baru berlaku paling cepat 14 hari setelah disimpan, agar penyelenggara sempat menyetujui. Paling cepat sekarang 3 Januari 2027 pukul 15.03 WIB.",
    );
  });
});
