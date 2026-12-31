import { describe, expect, it } from "vitest";
import { isTypedWebsiteSent, isWebsiteTypedAfter } from "@/components/reposts/repost-typed-website";

const TYPED = { url: "https://contoh.example.com/daftar", typed: true };
const READ = { url: "https://contoh.example.com/daftar", typed: false };
const EMPTY = { url: "", typed: false };

describe("whether a person typed the website", () => {
  it.each([TYPED, READ])("stays as it was for an edit that keeps the host", (before) => {
    const url = "https://www.contoh.example.com/lomba";

    expect(isWebsiteTypedAfter(before, url, "person")).toBe(before.typed);
    expect(isWebsiteTypedAfter(before, url, "pakai")).toBe(before.typed);
  });

  it("is so after a person changes the host", () => {
    expect(isWebsiteTypedAfter(READ, "https://lain.example.com", "person")).toBe(true);
  });

  it("is so after a person fills an emptied field", () => {
    expect(isWebsiteTypedAfter(EMPTY, "https://contoh.example.com", "person")).toBe(true);
  });

  it("is not so after Pakai brings another host", () => {
    expect(isWebsiteTypedAfter(TYPED, "https://lain.example.com", "pakai")).toBe(false);
  });

  it("is not so after Pakai fills an empty field", () => {
    expect(isWebsiteTypedAfter(EMPTY, "https://contoh.example.com", "pakai")).toBe(false);
  });
});

describe("whether a save says who typed the website", () => {
  it("does not for the host and the answer the form started with", () => {
    const now = { url: "https://www.contoh.example.com/lain", typed: true };

    expect(isTypedWebsiteSent(TYPED, now)).toBe(false);
  });

  it("does when the answer differs", () => {
    expect(isTypedWebsiteSent(TYPED, READ)).toBe(true);
  });

  it("does when the host differs", () => {
    expect(isTypedWebsiteSent(READ, { url: "https://lain.example.com", typed: false })).toBe(true);
  });
});
