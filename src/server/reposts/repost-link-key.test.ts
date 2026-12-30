// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  cleanRepostLink,
  hasLineBreakOrControlCharacter,
  repostLinkKey,
} from "@/server/reposts/repost-link-key";

describe("repostLinkKey", () => {
  it("maps one post written two ways to one key", () => {
    const shared =
      "https://www.Instagram.com/p/Cabc123/?utm_source=ig_web_copy_link&igsh=MzRlODBiNWFlZA==";
    const plain = "http://instagram.com/p/Cabc123";

    expect(repostLinkKey(shared)).toBe(repostLinkKey(plain));
    expect(repostLinkKey(shared)).toBe("instagram.com/p/Cabc123");
  });

  it("ignores a trailing slash, a leading www and the case of the site name", () => {
    expect(repostLinkKey("https://WWW.Lomba.Example/Daftar/")).toBe("lomba.example/Daftar");
    expect(repostLinkKey("https://lomba.example/Daftar")).toBe("lomba.example/Daftar");
  });

  it("drops every tracking parameter and keeps the other ones in order", () => {
    const link =
      "https://lomba.example/daftar?utm_campaign=x&id=7&fbclid=1&gclid=2&si=3&ref=4&igshid=5&lang=id";

    expect(repostLinkKey(link)).toBe("lomba.example/daftar?id=7&lang=id");
  });

  it("keeps two different posts apart", () => {
    expect(repostLinkKey("https://instagram.com/p/AAA")).not.toBe(
      repostLinkKey("https://instagram.com/p/BBB"),
    );
    expect(repostLinkKey("https://lomba.example/daftar?id=7")).not.toBe(
      repostLinkKey("https://lomba.example/daftar?id=8"),
    );
  });

  it("keeps the path case, because paths are case sensitive", () => {
    expect(repostLinkKey("https://instagram.com/p/AbC")).not.toBe(
      repostLinkKey("https://instagram.com/p/abc"),
    );
  });

  it("refuses text that is not an http or https address", () => {
    expect(repostLinkKey("mailto:a@b.example")).toBeNull();
    expect(repostLinkKey("javascript:alert(1)")).toBeNull();
    expect(repostLinkKey("not a link")).toBeNull();
    expect(repostLinkKey("https://user:pass@lomba.example/")).toBeNull();
  });

  it("keeps slashes inside a path and takes them off its end", () => {
    expect(repostLinkKey("https://contoh.id/a//b///")).toBe("contoh.id/a//b");
    expect(repostLinkKey("https://contoh.id/a//b")).toBe("contoh.id/a//b");
  });
});

describe("cleanRepostLink", () => {
  it("stores the link as typed, trimmed", () => {
    expect(cleanRepostLink("  https://lomba.example/Daftar?x=1  ")).toBe(
      "https://lomba.example/Daftar?x=1",
    );
  });

  it("refuses what has no key", () => {
    expect(cleanRepostLink("ftp://lomba.example")).toBeNull();
  });

  it("refuses a link that still holds whitespace or a control character after the trim", () => {
    const refused = [
      "https://lomba.example/a b",
      "https://lomba.example/a\nb",
      "https://lomba.example/a\tb",
      "https://lomba.example/a\rb",
      "https://lomba.example/a\u0000b",
      "https://lomba.example/a\u007fb",
      "https://lomba.example/a\u0085b",
      "https://lomba.example/a\u{a0}b",
      "https://lomba.example/a\u{2028}b",
      "https://lomba.example\nIni teks lain",
    ];

    expect(refused.map((value) => cleanRepostLink(value))).toEqual(refused.map(() => null));
  });

  it("keeps trimming the two ends and keeps encoded spaces", () => {
    expect(cleanRepostLink("\n  https://lomba.example/Daftar  \t")).toBe(
      "https://lomba.example/Daftar",
    );
    expect(cleanRepostLink("https://lomba.example/a%20b")).toBe("https://lomba.example/a%20b");
  });
});

describe("hasLineBreakOrControlCharacter", () => {
  it("finds a line break, a tab, a control character and a line separator, and nothing in plain text", () => {
    const refused = [
      "Grup\nWhatsApp",
      "Grup\tWhatsApp",
      "Grup\u0007WhatsApp",
      "Grup\u2028WhatsApp",
    ];
    const plain = ["Grup WhatsApp peserta", "Kanal 😀 pengumuman"];

    expect(refused.map(hasLineBreakOrControlCharacter)).toEqual([true, true, true, true]);
    expect(plain.map(hasLineBreakOrControlCharacter)).toEqual([false, false]);
  });
});
