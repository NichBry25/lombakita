// @vitest-environment node

import { describe, expect, it } from "vitest";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { isPersonLink } from "@/server/reposts/repost-person-link";

const PERSON_ADDRESSES = [
  "https://instagram.com/panitialomba",
  "https://www.instagram.com/panitialomba/",
  "https://m.instagram.com/panitialomba",
  "https://instagram.com/panitialomba?igsh=MzRlODBiNWFlZA==",
  "https://ig.me/m/panitialomba",
  "https://ig.me/panitialomba",
  "https://wa.me/6281234567890",
  "https://wa.me/6281234567890/?text=Halo",
  "https://wa.me/+6281234567890",
  "https://wa.me/message/ABCDEF123",
  "https://wa.link/abc123",
  "https://api.whatsapp.com/send?phone=6281234567890",
  "https://api.whatsapp.com/send/?phone=6281234567890",
  "https://web.whatsapp.com/send?phone=6281234567890",
];

const OTHER_ADDRESSES = [
  "https://instagram.com/",
  "https://instagram.com/p/Cabc123",
  "https://instagram.com/reel/Cabc123",
  "https://instagram.com/reels/Cabc123",
  "https://instagram.com/tv/Cabc123",
  "https://instagram.com/stories/panitialomba",
  "https://instagram.com/explore",
  "https://instagram.com/P",
  "https://instagram.com/panitialomba/p/Cabc123",
  "https://notinstagram.com/panitialomba",
  "https://wa.me/",
  "https://wa.me/c/6281234567890",
  "https://wa.me/panitialomba",
  "https://api.whatsapp.com/",
  "https://web.whatsapp.com/",
  "https://chat.whatsapp.com/AbCdEf123",
  "https://linktr.ee/panitialomba",
  "https://forms.gle/AbC123",
];

describe("isPersonLink", () => {
  it.each(PERSON_ADDRESSES)("is true for %s, as an address and as a key", (address) => {
    const key = repostLinkKey(address)!;

    expect(isPersonLink(address)).toBe(true);
    expect(isPersonLink(key)).toBe(true);
  });

  it.each(OTHER_ADDRESSES)("is false for %s, as an address and as a key", (address) => {
    const key = repostLinkKey(address)!;

    expect(isPersonLink(address)).toBe(false);
    expect(isPersonLink(key)).toBe(false);
  });

  it("is false for text that is neither an address nor a key", () => {
    const texts = [
      "",
      "Kirim email ke panitia",
      "mailto:panitia@lomba.test",
      "javascript:alert(1)",
    ];

    expect(texts.map(isPersonLink)).toEqual(texts.map(() => false));
  });
});
