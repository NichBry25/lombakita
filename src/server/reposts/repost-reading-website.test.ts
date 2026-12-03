// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

// The real fetch stays the default, so a test that stages nothing goes through the real guard.
vi.mock("@/server/net/public-web-page-fetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/net/public-web-page-fetch")>();
  return { ...actual, fetchPublicWebPageText: vi.fn(actual.fetchPublicWebPageText) };
});

import {
  fetchPublicWebPageText,
  type WebPageFetchOutcome,
} from "@/server/net/public-web-page-fetch";
import { RepostError } from "@/server/reposts/repost-error";
import { readWebsitePage } from "@/server/reposts/repost-reading-website";

const stagedFetch = vi.mocked(fetchPublicWebPageText);

const stageOutcome = (outcome: WebPageFetchOutcome): void => {
  stagedFetch.mockResolvedValueOnce(outcome);
};

const refusalOf = async (action: () => Promise<unknown>): Promise<RepostError | null> => {
  try {
    await action();
  } catch (error) {
    return error instanceof RepostError ? error : null;
  }
  return null;
};

beforeEach(() => {
  stagedFetch.mockClear();
});

describe("readWebsitePage", () => {
  it("fetches nothing and reports no skip reason when no address was given", async () => {
    const reading = await readWebsitePage(null);

    expect(reading).toEqual({ text: "", websiteRead: false, websiteSkipReason: null });
    expect(stagedFetch).not.toHaveBeenCalled();
  });

  it("gives the text of a page that was read", async () => {
    stageOutcome({ kind: "text", text: "Isi halaman" });

    const reading = await readWebsitePage("https://lomba.example.org/info");

    expect(reading).toEqual({ text: "Isi halaman", websiteRead: true, websiteSkipReason: null });
    expect(stagedFetch).toHaveBeenCalledWith("https://lomba.example.org/info");
  });

  it.each([
    ["unreachable", "website_unreachable"],
    ["not_html", "website_not_html"],
    ["too_large", "website_too_large"],
    ["no_text", "website_no_text"],
  ] as const)("goes on without the page when it is skipped as %s", async (reason, code) => {
    stageOutcome({ kind: "skipped", reason });

    const reading = await readWebsitePage("https://lomba.example.org/info");

    expect(reading).toEqual({ text: "", websiteRead: false, websiteSkipReason: code });
  });

  it("refuses the reading on the field websiteUrl when the address resolves to a non-public address", async () => {
    stageOutcome({ kind: "skipped", reason: "address_refused" });

    const refusal = await refusalOf(() => readWebsitePage("https://lomba.example.org/info"));

    expect(refusal?.code).toBe("repost_invalid_value");
    expect(refusal?.httpStatus).toBe(400);
    expect(refusal?.details).toEqual({ fields: ["websiteUrl"] });
  });

  it("refuses a loopback address through the real guard, with the real fetch", async () => {
    const refusal = await refusalOf(() => readWebsitePage("http://127.0.0.1/rahasia"));

    expect(refusal?.code).toBe("repost_invalid_value");
    expect(refusal?.details).toEqual({ fields: ["websiteUrl"] });
    expect(refusal?.message).not.toContain("127.0.0.1");
  });
});
