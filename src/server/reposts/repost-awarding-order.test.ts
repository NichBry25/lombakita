// @vitest-environment node

import { describe, expect, it } from "vitest";
import { awardingOrderBreakOf } from "@/server/reposts/repost-awarding-order";

const NO_DATES = {
  resultDate: null,
  eventEndDate: null,
  eventStartDate: null,
  latestCloseDate: null,
};

describe("awardingOrderBreakOf", () => {
  it("names the result date, the event end, the event start or the close an awards date comes before", () => {
    const awardingDate = "2027-02-05";

    expect(awardingOrderBreakOf(awardingDate, { ...NO_DATES, resultDate: "2027-02-06" })).toBe(
      "result",
    );
    expect(awardingOrderBreakOf(awardingDate, { ...NO_DATES, eventEndDate: "2027-02-06" })).toBe(
      "event_end",
    );
    expect(awardingOrderBreakOf(awardingDate, { ...NO_DATES, eventStartDate: "2027-02-06" })).toBe(
      "event_start",
    );
    expect(awardingOrderBreakOf(awardingDate, { ...NO_DATES, latestCloseDate: "2027-02-06" })).toBe(
      "close",
    );
  });

  it("keeps an awards date on the day of each of them, and after them", () => {
    const sameDay = "2027-02-06";

    expect(awardingOrderBreakOf(sameDay, { ...NO_DATES, resultDate: sameDay })).toBeNull();
    expect(awardingOrderBreakOf(sameDay, { ...NO_DATES, eventEndDate: sameDay })).toBeNull();
    expect(awardingOrderBreakOf(sameDay, { ...NO_DATES, eventStartDate: sameDay })).toBeNull();
    expect(awardingOrderBreakOf(sameDay, { ...NO_DATES, latestCloseDate: sameDay })).toBeNull();
    expect(
      awardingOrderBreakOf("2027-02-07", {
        resultDate: sameDay,
        eventEndDate: sameDay,
        eventStartDate: sameDay,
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
      eventEndDate: "2027-02-04",
      eventStartDate: "2027-02-05",
      latestCloseDate: "2027-02-03",
    });

    expect(orderBreak).toBe("result");
  });

  it("names the event end before the event start, and the event start before the close", () => {
    const eventEndFirst = awardingOrderBreakOf("2027-02-01", {
      ...NO_DATES,
      eventEndDate: "2027-02-06",
      eventStartDate: "2027-02-04",
      latestCloseDate: "2027-02-03",
    });
    const eventStartFirst = awardingOrderBreakOf("2027-02-01", {
      ...NO_DATES,
      eventStartDate: "2027-02-04",
      latestCloseDate: "2027-02-03",
    });

    expect(eventEndFirst).toBe("event_end");
    expect(eventStartFirst).toBe("event_start");
  });
});
