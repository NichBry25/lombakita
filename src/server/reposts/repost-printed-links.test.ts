// @vitest-environment node

import { describe, expect, it } from "vitest";
import { printedLinksOf } from "@/server/reposts/repost-printed-links";

describe("printedLinksOf", () => {
  it("ends an address before an emoji", () => {
    const text = "Daftar & unduh panduan: lombaesaieropa.com📲 Tanya-tanya";

    expect(printedLinksOf(text)).toEqual(["lombaesaieropa.com"]);
  });

  it("leaves the end mark out of an address", () => {
    expect(printedLinksOf("Twibbon: bit.ly/TWIBBONYAPRESINDO.")).toEqual([
      "bit.ly/TWIBBONYAPRESINDO",
    ]);
  });

  it("reads an address with a long run of marks inside it in under 100 ms", () => {
    const text = `https://a.id/${".".repeat(8_800)}x`;
    const startedAt = performance.now();

    printedLinksOf(text);

    expect(performance.now() - startedAt).toBeLessThan(100);
  });

  it("takes no degree, short word or number for an address", () => {
    expect(printedLinksOf("S.Kom, dll. No.1")).toEqual([]);
  });

  it("an academic title is no address", () => {
    expect(printedLinksOf("Rina, M.Si, S.Sn, S.Ag dan M.Sc")).toEqual([]);
  });

  it("a short link with a path is an address", () => {
    expect(printedLinksOf("Panduan: s.id/gbpc2")).toEqual(["s.id/gbpc2"]);
  });

  it("a sentence without a space after its full stop is no address", () => {
    expect(printedLinksOf("Segera daftar.Info lengkap untuk peserta.Live di kanal kami")).toEqual(
      [],
    );
  });

  it("an address in capitals is one", () => {
    expect(printedLinksOf("LOMBAESAIEROPA.COM")).toEqual(["LOMBAESAIEROPA.COM"]);
  });

  it("takes no email address, account name or hashtag for an address", () => {
    expect(printedLinksOf("info@example.com @lombakita.app #lomba.id")).toEqual([]);
  });

  it.each(["\u2044", "\uFF0F"])("starts no address behind a slash look-alike: %s", (mark) => {
    const text = `instagram.com${mark}p${mark}x.evil.com`;

    expect(printedLinksOf(text)).toEqual(["instagram.com"]);
  });

  it("reads slash look-alikes in a text of 8,800 characters in under 100 ms", () => {
    const text = "a.id\u2044x.evil.com\uFF0F".repeat(550);
    const startedAt = performance.now();

    printedLinksOf(text);

    expect(performance.now() - startedAt).toBeLessThan(100);
  });

  it("reads a long run of names in front of an @ in under 100 ms", () => {
    const text = `${"a-a.bb.".repeat(Math.ceil(8_800 / 7))}@`;
    const startedAt = performance.now();

    printedLinksOf(text);

    expect(performance.now() - startedAt).toBeLessThan(100);
  });

  it("takes no address with a user name part before its host", () => {
    const text = "https://instagram.com@evil.com/p/x dan https://google.com@evil.com/x";

    expect(printedLinksOf(text)).toEqual([]);
  });

  it.each(["PT.ASIA JAYA", "CV.MEDIA", "10.online"])(
    "takes no company name or number before a long ending for an address: %s",
    (text) => {
      expect(printedLinksOf(text)).toEqual([]);
    },
  );

  it("takes a name of two letters in lower case before a long ending for an address", () => {
    expect(printedLinksOf("Info: ou.events")).toEqual(["ou.events"]);
  });

  it("gives each address once, in the order of the text", () => {
    const text = "(https://lomba.example/a?b=1) www.contoh.id, lalu https://lomba.example/a?b=1";

    expect(printedLinksOf(text)).toEqual(["https://lomba.example/a?b=1", "www.contoh.id"]);
  });
});
