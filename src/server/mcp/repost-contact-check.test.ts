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
    `${inKeycaps("1")}081234567890`,
    `${inKeycaps("1")}0812-3456-7890`,
    `${inKeycaps("1")}+65 9123 4567`,
    `${inKeycaps("1")}＋65 9123 4567`,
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
    "Bonus +62.500.000.",
    "Bonus +62,500,000.",
    "08.00-12.00.",
    "2026/2027.",
    "Juara 1: 5.000.000 | Juara 2: 3.000.000.",
  ])("is not seen in an amount, a time or a year: %s", (description) => {
    expect(withoutContactsKeepingLines(description)).toBe(description);
  });
});

describe("the text beside a withheld number", () => {
  it.each([
    ["CP: +62 812-3456-7890, 0813-4567-8901", "CP"],
    ["CP: +62 812-3456-7890 (08.00-17.00 WIB)", "CP: (08.00-17.00 WIB)"],
    ["Transfer ke +62 812 3456 7890. 150.000 per tim", "Transfer ke . 150.000 per tim"],
    ["WA +62 812 3456 7890, 20 Januari 2027", "WA , 20 Januari 2027"],
    ["WA +65 9123 4567 (09.00-17.00)", "WA (09.00-17.00)"],
    ["CP +65 9123 4567, +60 12-345 6789", "CP"],
    ["WA+65 9123 4567", "WA"],
    ["WA +(65) 9123 4567", "WA"],
    ["WA + 65 9123 4567", "WA"],
    ["WA 0065 9123 4567", "WA"],
    ["WA +1.555.123 4567", "WA"],
    ["WA +62 812 3456 7890 150.000 per tim", "WA 150.000 per tim"],
    ["Kode +123456789012345 67", "Kode 67"],
    ["CP 62.812.3456.7890", "CP"],
    ["CP 0062 812 3456 7890", "CP"],
    ["CP +62|812|345|678", "CP"],
    ["CP 0812|34567890", "CP"],
    [`Hubungi ${inKeycaps("081234567890")} ya.`, "Hubungi ya."],
    // The other forms see this number only once the address inside it is gone.
    ["Hubungi 0812 panitia@seed.lombakita.local 3456|7890 ya.", "Hubungi ya."],
    // Taking out the number written over two lines joins what stands around it into another one.
    ["Hubungi 0812 +65 9123\n4567 , 3456|7890 ya.", "Hubungi ya."],
    ["Telp +62 (0)21 5555 1234", "Telp"],
    ["Telp +62(0)21-5555-1234", "Telp"],
    ["Telp +62 (0)274 512345", "Telp"],
    ["Telp +62 21 508 12345", "Telp"],
    ["Telp +62 21 57 95 1234", "Telp"],
    ["Telp +62|21|5555|1234", "Telp"],
    ["Telp 0062 21 5555 1234", "Telp"],
    ["Telp +62 21 5555 1234 (08.00-17.00 WIB)", "Telp (08.00-17.00 WIB)"],
    ["WA: +65 9123 4567", "WA"],
    ["Telp +62 21 5555 1234, 5 Januari 2027", "Telp , 5 Januari 2027"],
    ["Telp 0062 21 5555 1234, 5 Januari 2027", "Telp , 5 Januari 2027"],
    ["Telp +62 274 512345 - 25.000 per tim", "Telp - 25.000 per tim"],
    ["Telp +62 274 512345 (08.00-17.00 WIB)", "Telp (08.00-17.00 WIB)"],
    ["Telp +62 21 555 1234 (08.00-17.00 WIB)", "Telp (08.00-17.00 WIB)"],
    ["CP1+65 9123 4567", "CP1"],
  ])("stays when the number goes: %j", (description, expected) => {
    expect(withoutContactsKeepingLines(description)).toBe(expected);
  });

  it.each([
    "Zoom pukul 09.00 (GMT+7) 08.00-16.00",
    "Batas GMT+7, 12/01/2027",
    "Batas gmt +7, 12/01/2027",
    "09.00 (UTC+7)\n2027-01-12 penutupan",
    "09.00 (UTC+7),\n2027-01-12 penutupan",
    "1\uFE0F\u20E312 Januari 2027",
    "Juara 1\uFE0F\u20E35.000.000",
    "  Syarat  peserta ( )\tdi bawah.  ",
    "Bonus +10.000.000 2 pemenang",
    "Bonus + 10.000.000 2 pemenang",
    "Bonus +(10.000.000)",
    "Bonus 0010.000.000",
    "Rp62.812.345.678",
    "Nomor urut 10812|3456|7890",
    "Kode 1.0065 9123 4567",
    "Contoh: 100.000 + 123 = 100.123",
    "Peserta 100+ (08.00-12.00 WIB)",
    "Usia 17+ 12/01/2027",
    "GMT (+7), 12/01/2027",
    "Kode CP1+6591234 berlaku",
    "Kelas X1+ 12/01/2027",
  ])("stays as it is when it holds no number: %j", (description) => {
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
    "https://x.example/daftar?wa=+6591234567",
    "https://signal.me/#p/+6591234567",
    // Only the space that the + stands for makes this a number.
    "https://x.example/f?cp=021+555+1234",
    "https://x.example/f?u=ｗａ．ｍｅ/panitia",
    "https://x.example/f?u=wa.me./panitia",
    "https://x.example/f?wa=+65%209123%204567",
    "https://signal.me/#p/+65-9123-4567",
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
    "https://x.example/f?utm_source=line.me",
    "https://x.example/f?u=line.me/",
    "https://x.example/f?id=+1234567",
    "https://x.example/f?id=+1234567890123456",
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

  it("answer fast for a long run of marks behind a withheld number", () => {
    const text = `+65 9123 4567${repeatedTo(",;:-")}a`;
    const startedAt = performance.now();

    withoutContactsKeepingLines(text);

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
