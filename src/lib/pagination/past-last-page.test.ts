import { beforeEach, describe, expect, it, vi } from "vitest";

const { redirect } = vi.hoisted(() => ({ redirect: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect }));

import { lastPageHrefWhenPastEnd, redirectPastLastPage } from "./past-last-page";
import type { PagingAddress } from "./paging-address";

const address: PagingAddress = {
  path: "/list",
  kept: [
    ["q", "bela"],
    ["status", "open"],
  ],
  defaultPageSize: 20,
};

describe("lastPageHrefWhenPastEnd", () => {
  beforeEach(() => redirect.mockReset());

  it("names the last page with the kept values and the rows when the page is past the end", () => {
    expect(lastPageHrefWhenPastEnd(address, { page: 9, total: 12, pageSize: 5 })).toBe(
      "/list?q=bela&status=open&baris=5&page=3",
    );
  });

  it("leaves the default rows out of the address of the last page", () => {
    expect(lastPageHrefWhenPastEnd(address, { page: 4, total: 45, pageSize: 20 })).toBe(
      "/list?q=bela&status=open&page=3",
    );
  });

  it("names page 1 without a page value when the whole list fits on one page", () => {
    expect(lastPageHrefWhenPastEnd(address, { page: 2, total: 3, pageSize: 20 })).toBe(
      "/list?q=bela&status=open",
    );
  });

  it("names nothing for a page that exists, the last page included", () => {
    expect(lastPageHrefWhenPastEnd(address, { page: 3, total: 12, pageSize: 5 })).toBeNull();
    expect(lastPageHrefWhenPastEnd(address, { page: 1, total: 12, pageSize: 5 })).toBeNull();
  });

  it("names nothing for an empty list, whatever page was asked for", () => {
    expect(lastPageHrefWhenPastEnd(address, { page: 7, total: 0, pageSize: 20 })).toBeNull();
  });

  it("redirects to the last page only when the page is past the end", () => {
    redirectPastLastPage(address, { page: 3, total: 12, pageSize: 5 });
    expect(redirect).not.toHaveBeenCalled();

    redirectPastLastPage(address, { page: 9, total: 12, pageSize: 5 });
    expect(redirect).toHaveBeenCalledWith("/list?q=bela&status=open&baris=5&page=3");
  });
});
