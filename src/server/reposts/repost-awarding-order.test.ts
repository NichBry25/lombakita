// @vitest-environment node

import { describe, expect, it } from "vitest";
import { awardingOrderBreakOf } from "@/server/reposts/repost-awarding-order";

const NO_DATES = {
  resultDate: null,
  latestStageDay: null,
  latestCloseDate: null,
};

describe("awardingOrderBreakOf", () => {
  it("names the result date, the latest stage day or the close an awards date comes before", () => {
    const awardingDate = "2027-02-05";

    expect(awardingOrderBreakOf(awardingDate, { ...NO_DATES, resultDate: "2027-02-06" })).toBe(
      "result",
    );
    expect(awardingOrderBreakOf(awardingDate, { ...NO_DATES, latestStageDay: "2027-02-06" })).toBe(
      "stage",
    );
    expect(awardingOrderBreakOf(awardingDate, { ...NO_DATES, latestCloseDate: "2027-02-06" })).toBe(
      "close",
    );
  });

  it("keeps an awards date on the day of each of them, and after them", () => {
    const sameDay = "2027-02-06";

    expect(awardingOrderBreakOf(sameDay, { ...NO_DATES, resultDate: sameDay })).toBeNull();
    expect(awardingOrderBreakOf(sameDay, { ...NO_DATES, latestStageDay: sameDay })).toBeNull();
    expect(awardingOrderBreakOf(sameDay, { ...NO_DATES, latestCloseDate: sameDay })).toBeNull();
    expect(
      awardingOrderBreakOf("2027-02-07", {
        resultDate: sameDay,
        latestStageDay: sameDay,
        latestCloseDate: sameDay,
      }),
    ).toBeNull();
  });

  it("keeps an awards date when no other date is set", () => {
    expect(awardingOrderBreakOf("2027-02-05", NO_DATES)).toBeNull();
  });

  it("names the result date first when the awards date comes before every date", () => {
    const orderBreak = awardingOrderBreakOf("2027-02-01", {
      resultDate: "2027-02-06",
      latestStageDay: "2027-02-04",
      latestCloseDate: "2027-02-03",
    });

    expect(orderBreak).toBe("result");
  });

  it("names the latest stage day before the close", () => {
    const orderBreak = awardingOrderBreakOf("2027-02-01", {
      ...NO_DATES,
      latestStageDay: "2027-02-06",
      latestCloseDate: "2027-02-03",
    });

    expect(orderBreak).toBe("stage");
  });
});
