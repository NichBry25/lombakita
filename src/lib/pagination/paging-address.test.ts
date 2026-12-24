import { describe, expect, it } from "vitest";
import { keptAddressValues, pagingHref, type PagingAddress } from "./paging-address";

const address: PagingAddress = {
  path: "/lomba",
  kept: [
    ["topic", "sains"],
    ["topic", "seni"],
    ["q", "robot"],
  ],
  defaultPageSize: 20,
};

describe("keptAddressValues", () => {
  it("keeps every value except the named keys, and every value of a repeated key", () => {
    const kept = keptAddressValues(
      { q: "robot", topic: ["sains", "seni"], page: "3", baris: "5", empty: undefined },
      ["page", "baris"],
    );

    expect(kept).toEqual([
      ["q", "robot"],
      ["topic", "sains"],
      ["topic", "seni"],
    ]);
  });
});

describe("pagingHref", () => {
  it("keeps the other values, and leaves page 1 and the default rows out of the address", () => {
    expect(pagingHref(address, 1, 20)).toBe("/lomba?topic=sains&topic=seni&q=robot");
  });

  it("keeps the rows the reader chose in the address of the next page", () => {
    expect(pagingHref(address, 2, 5)).toBe("/lomba?topic=sains&topic=seni&q=robot&baris=5&page=2");
  });

  it("answers the bare path when nothing is kept and nothing differs from the default", () => {
    expect(pagingHref({ ...address, kept: [] }, 1, 20)).toBe("/lomba");
  });

  it("uses the keys of the list when a page holds two lists", () => {
    const second = { ...address, kept: [], pageKey: "barredPage", rowsKey: "barredBaris" };

    expect(pagingHref(second, 3, 10)).toBe("/lomba?barredBaris=10&barredPage=3");
  });
});
