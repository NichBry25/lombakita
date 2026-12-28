// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  holdsOtherNumberForm,
  isContactLink,
  withoutContactsKeepingLines,
} from "@/server/mcp/repost-contact-check";

const inKeycaps = (digits: string): string => digits.replace(/\d/g, "$&\uFE0F\u20E3");
const INVISIBLE_PLUS = "\u2064";
const splitByInvisiblePlus = ["0812", "3456", "7890"].join(INVISIBLE_PLUS);

describe("a number in a form the shared filter lets through", () => {
  it.each([
    "+65 9123 4567",
    "+60 12-345 6789",
    "0812,3456,7890",
    "0812|3456|7890",
    "0812*3456*7890",
    "0812~3456~7890",
    "0812:3456:7890",
    "0812+3456+7890",
    "0812・3456・7890",
    inKeycaps("081234567890"),
    splitByInvisiblePlus,
    "+44 20 7946 0958",
    "+65  9123  4567",
    "+65 9123 4567 (09.00-17.00)",
    "62812,3456,7890",
    "+62812,3456,7890",
    "＋65 9123 4567",
  ])("is taken out of a description: %j", (number) => {
    const cleaned = withoutContactsKeepingLines(`Hubungi ${number} ya.`);

    expect(cleaned).toContain("Hubungi");
    expect(cleaned).toContain("ya.");
    expect(cleaned).not.toMatch(/9123|6789|3456|7890|7946/);
  });

  it("is taken out on its line, and the line breaks stay", () => {
    const description = "Syarat peserta.\nWA +65 9123 4567\n\nSampai jumpa.";

    expect(withoutContactsKeepingLines(description)).toBe("Syarat peserta.\nWA\n\nSampai jumpa.");
  });

  it("is taken out when it is written over two lines, and the line breaks with it", () => {
    const cleaned = withoutContactsKeepingLines("Hubungi +65 9123\n4567 ya.\nSampai jumpa.");

    expect(cleaned).not.toMatch(/9123|4567/);
    expect(cleaned).toContain("Sampai jumpa.");
  });

  it.each([
    "Rp10.000.000 + 5.000.000.",
    "Bonus +10.000.000.",
    "Bonus +10.000.000,00 (2 pemenang).",
    "Bonus +10,000,000.",
    "08.00-12.00.",
    "2026/2027.",
    "Juara 1: 5.000.000 | Juara 2: 3.000.000.",
  ])("is not seen in an amount, a time or a year: %s", (description) => {
    expect(withoutContactsKeepingLines(description)).toBe(description);
  });
});

describe("a link", () => {
  it.each([
    "https://x.example/f?cp=0812+3456+7890",
    "https://x.example/f?cp=%2B62+812+3456+7890",
    "https://x.example/f?wa=%25308123456789",
    "https://x.example/f?cp=0812%252034567890",
    "https://x.example/f?cp=%2B6591234567",
    "https://x.example/f?cp=0812%7C3456%7C7890",
    "https://l.instagram.com/?u=https%3A%2F%2Fwa.link%2Fabc123",
    "https://l.instagram.com/?u=https%253A%252F%252Fchat.whatsapp.com%252Fabc",
    "https://t.me/panitia",
    "https://telegram.me/panitia",
    "https://line.me/R/ti/p/abc",
    "https://lin.ee/abc",
    "https://m.me/panitia",
    "https://x.example/f?u=m.me/panitia",
    "https://wa。me/panitia",
    "https://x.example/f?email=panitia%40x.example",
    "https://x.example/f?a=%252525252541",
  ])("is a contact: %s", (link) => {
    expect(isContactLink(link)).toBe(true);
  });

  it.each([
    "https://docs.google.com/forms/d/e/1FAIpQLSfabcDEF_ghi-jkl/viewform?usp=sf_link",
    "https://bit.ly/lomba-2027",
    "https://forms.gle/abcDEF123",
    "https://start.me/p/abc",
    "https://online.me/daftar",
    "https://x.example/f?u=https%3A%2F%2Fwa.me.lomba.example",
    "https://x.example/daftar?utm_source=a+b&id=20271234567",
    "https://medium.com/@panitia.lomba/daftar",
    "https://x.example/f?a=%2525252541",
  ])("is not a contact: %s", (link) => {
    expect(isContactLink(link)).toBe(false);
  });
});

describe("the patterns", () => {
  const NEARLY = 20_000;
  const repeatedTo = (part: string): string => part.repeat(NEARLY / part.length);

  it.each([
    ["a plus sign and too few digits", () => repeatedTo("+1234567   |")],
    ["a plus sign and too many marks", () => repeatedTo("+1....")],
    ["a grouped amount that does not end", () => `+1${repeatedTo(".000")}.0`],
    ["a mobile number that stops short", () => repeatedTo("0812,345,")],
  ])("answer fast for %s", (_case, textOf) => {
    const text = textOf();
    const startedAt = performance.now();

    holdsOtherNumberForm(text);

    expect(performance.now() - startedAt).toBeLessThan(1000);
  });

  it.each([
    ["an email address with no ending", () => `a@${repeatedTo("a.")}1`],
    ["many at signs", () => repeatedTo("a@a.1")],
    ["a host that goes on", () => repeatedTo("wa.me.a ")],
  ])("answer fast in a link for %s", (_case, partOf) => {
    const link = `https://x.example/f?a=${partOf()}`;
    const startedAt = performance.now();

    isContactLink(link);

    expect(performance.now() - startedAt).toBeLessThan(1000);
  });
});
