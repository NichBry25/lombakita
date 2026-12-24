import { describe, expect, it } from "vitest";
import { pageCountOf } from "./page-size";
import {
  queuePageOf,
  queuePageParamsOf,
  QUEUE_PAGE_SIZE,
  queuePageSizeOf,
  sliceToQueuePage,
} from "./queue-page";

describe("queue pages", () => {
  it("reads the asked page as a whole number from 1", () => {
    expect([null, "", "0", "-2", "abc", "1", "3"].map(queuePageOf)).toEqual([1, 1, 1, 1, 1, 1, 3]);
  });

  it("reads page 1 for a page number that is too long to be a page, and for one with text after its digits", () => {
    expect(
      ["12345678901234567890", "1234567890", "2abc", "2.5"].map((raw) => queuePageOf(raw)),
    ).toEqual([1, 1, 1, 1]);
  });

  it("cuts a list into pages of 20 and counts them", () => {
    const list = Array.from({ length: 45 }, (_, index) => index);

    expect({
      second: sliceToQueuePage(list, 2),
      third: sliceToQueuePage(list, 3).entries,
      beyond: sliceToQueuePage(list, 9).entries,
      pages: [0, 20, 21, 45].map((total) => pageCountOf(total, QUEUE_PAGE_SIZE)),
    }).toEqual({
      second: { entries: list.slice(20, 40), total: 45 },
      third: [40, 41, 42, 43, 44],
      beyond: [],
      pages: [0, 1, 2, 3],
    });
  });

  it("cuts a list into pages of the chosen number of rows", () => {
    const list = Array.from({ length: 12 }, (_, index) => index);

    expect({
      third: sliceToQueuePage(list, 3, 5).entries,
      pages: pageCountOf(12, 5),
    }).toEqual({ third: [10, 11], pages: 3 });
  });

  it("reads the rows of a request as one of the four choices or 20", () => {
    expect(["5", "50", "7", "100000", null, undefined].map(queuePageSizeOf)).toEqual([
      5, 50, 20, 20, 20, 20,
    ]);
  });

  it("names the rows in a request only when they are not 20", () => {
    expect([queuePageParamsOf(2, 20), queuePageParamsOf(1, 5)]).toEqual([
      { page: "2" },
      { page: "1", baris: "5" },
    ]);
  });
});
