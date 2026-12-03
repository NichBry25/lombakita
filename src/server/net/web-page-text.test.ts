// @vitest-environment node

import { describe, expect, it } from "vitest";
import { visibleTextOfHtml } from "@/server/net/web-page-text";

const SAMPLE_PAGE = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <title>Lomba Esai Nusantara &amp; Puisi</title>
  <style>.hero { color: red; }</style>
  <script>window.secretAnalytics = "jangan-dibaca";</script>
</head>
<body>
  <header><nav><a href="/">Beranda</a> <a href="/daftar">Daftar</a></nav></header>
  <!-- komentar yang tidak terlihat -->
  <main>
    <h1>Lomba Esai   Nusantara</h1>
    <p>Pendaftaran dibuka 1&nbsp;Februari 2027 sampai 28 Februari 2027.</p>
    <p>Biaya: Rp&#32;50.000 &#x2F; per tim</p>
    <ul><li>Tingkat SMA</li><li>Tingkat Mahasiswa</li></ul>
    <svg><text>teks-gambar-vektor</text></svg>
    <noscript>aktifkan-javascript</noscript>
    <template><p>isi-templat</p></template>
    <p>Hubungi <b>panitia</b> di <a href="mailto:panitia@example.org">panitia@example.org</a></p>
  </main>
  <footer>Hak cipta panitia</footer>
  <script>document.write("skrip-kedua")</script>
</body>
</html>`;

describe("visibleTextOfHtml", () => {
  it("gives the title, then the body one block per line, with entities decoded", () => {
    expect(visibleTextOfHtml(SAMPLE_PAGE)).toBe(
      [
        "Lomba Esai Nusantara & Puisi",
        "Beranda Daftar",
        "Lomba Esai Nusantara",
        "Pendaftaran dibuka 1 Februari 2027 sampai 28 Februari 2027.",
        "Biaya: Rp 50.000 / per tim",
        "Tingkat SMA",
        "Tingkat Mahasiswa",
        "Hubungi panitia di panitia@example.org",
        "Hak cipta panitia",
      ].join("\n"),
    );
  });

  it("leaves out scripts, styles, svg, noscript, templates, comments and the head", () => {
    const text = visibleTextOfHtml(SAMPLE_PAGE);

    for (const hidden of [
      "jangan-dibaca",
      "color: red",
      "teks-gambar-vektor",
      "aktifkan-javascript",
      "isi-templat",
      "komentar yang tidak terlihat",
      "skrip-kedua",
      "charset",
    ]) {
      expect(text).not.toContain(hidden);
    }
  });

  it("leaves an entity it cannot decode as it is", () => {
    expect(visibleTextOfHtml("<p>a &unknownname; b &#0; c &#x110000; d</p>")).toBe(
      "a &unknownname; b &#0; c &#x110000; d",
    );
  });

  it("gives an empty text for a page with nothing to read", () => {
    expect(
      visibleTextOfHtml("<html><head><title></title></head><body> <div> </div></body></html>"),
    ).toBe("");
  });

  it("reads a page of 2 MB made of unclosed tags in a moment", () => {
    const twoMegabytes = 2 * 1024 * 1024;
    const hostilePages = [
      "<script>".repeat(twoMegabytes / "<script>".length),
      "<!--".repeat(twoMegabytes / "<!--".length),
      "<head ".repeat(twoMegabytes / "<head ".length),
      "<title ".repeat(twoMegabytes / "<title ".length),
      "<".repeat(twoMegabytes),
      "<p ".repeat(twoMegabytes / "<p ".length),
    ];

    const startedAt = Date.now();
    for (const page of hostilePages) visibleTextOfHtml(page);

    expect(Date.now() - startedAt).toBeLessThan(5000);
  });
});
