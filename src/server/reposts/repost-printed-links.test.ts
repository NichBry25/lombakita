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

  it("takes no degree, short word or number for an address", () => {
    expect(printedLinksOf("S.Kom, dll. No.1")).toEqual([]);
  });

  it("takes no email address, account name or hashtag for an address", () => {
    expect(printedLinksOf("info@himadkv.ac.id @lombakita.app #lomba.id")).toEqual([]);
  });

  it("gives each address once, in the order of the text", () => {
    const text = "(https://lomba.example/a?b=1) www.contoh.id, lalu https://lomba.example/a?b=1";

    expect(printedLinksOf(text)).toEqual(["https://lomba.example/a?b=1", "www.contoh.id"]);
  });
});
