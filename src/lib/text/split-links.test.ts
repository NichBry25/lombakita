import { describe, expect, it } from "vitest";
import { splitLinks } from "./split-links";

describe("splitLinks", () => {
  it("keeps text with no address as one text part", () => {
    expect(splitLinks("Karya kami tentang air bersih.")).toEqual([
      { kind: "text", text: "Karya kami tentang air bersih." },
    ]);
  });

  it("makes http and https addresses links and leaves the sentence end out", () => {
    expect(splitLinks("Demo: https://contoh.id/demo. Kode di http://git.contoh.id/a, ya")).toEqual([
      { kind: "text", text: "Demo: " },
      { kind: "link", text: "https://contoh.id/demo", href: "https://contoh.id/demo" },
      { kind: "text", text: ". Kode di " },
      { kind: "link", text: "http://git.contoh.id/a", href: "http://git.contoh.id/a" },
      { kind: "text", text: ", ya" },
    ]);
  });

  it("never links another scheme", () => {
    const text = "javascript:alert(1) data:text/html,x ftp://x.id mailto:a@seed.lombakita.local";
    expect(splitLinks(text)).toEqual([{ kind: "text", text }]);
  });

  it.each(["https://google.com@evil.com/x", "https://instagram.com\u2044p\u2044x.evil.com/"])(
    "never links a disguised address: %s",
    (address) => {
      const text = `Buka ${address}`;
      expect(splitLinks(text)).toEqual([{ kind: "text", text }]);
    },
  );

  it("links an address with a port", () => {
    expect(splitLinks("http://git.contoh.id:8080/a")).toEqual([
      {
        kind: "link",
        text: "http://git.contoh.id:8080/a",
        href: "http://git.contoh.id:8080/a",
      },
    ]);
  });

  it("leaves an unseen character at the end out of an address", () => {
    expect(splitLinks("https://himadkv.com\u200b")).toEqual([
      { kind: "link", text: "https://himadkv.com", href: "https://himadkv.com/" },
      { kind: "text", text: "\u200b" },
    ]);
  });

  it("links an address whose host has an underscore", () => {
    const address = "https://lomba_esai.blogspot.com/2026";

    expect(splitLinks(address)).toEqual([{ kind: "link", text: address, href: address }]);
  });

  it("splits an address with a long run of unseen characters in under 100 ms", () => {
    const text = `https://a.id/${"\u200b".repeat(8_800)}x`;
    const startedAt = performance.now();

    splitLinks(text);

    expect(performance.now() - startedAt).toBeLessThan(100);
  });

  it("keeps markup as text", () => {
    expect(splitLinks("<b>tebal</b> <script>x</script>")).toEqual([
      { kind: "text", text: "<b>tebal</b> <script>x</script>" },
    ]);
  });
});
