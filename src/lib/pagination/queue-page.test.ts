import { describe, expect, it } from "vitest";
import { queuePageCountOf, queuePageOf, sliceToQueuePage } from "./queue-page";

describe("queue pages", () => {
  it("reads the asked page as a whole number from 1", () => {
    expect([null, "", "0", "-2", "abc", "1", "3"].map(queuePageOf)).toEqual([1, 1, 1, 1, 1, 1, 3]);
  });

  it("cuts a list into pages of 20 and counts them", () => {
    const list = Array.from({ length: 45 }, (_, index) => index);

    expect({
      second: sliceToQueuePage(list, 2),
      third: sliceToQueuePage(list, 3).entries,
      beyond: sliceToQueuePage(list, 9).entries,
      pages: [0, 20, 21, 45].map(queuePageCountOf),
    }).toEqual({
      second: { entries: list.slice(20, 40), total: 45 },
      third: [40, 41, 42, 43, 44],
      beyond: [],
      pages: [0, 1, 2, 3],
    });
  });
});
