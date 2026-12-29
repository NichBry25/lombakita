// @vitest-environment node

import { describe, expect, it } from "vitest";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { isPersonLink, isWhatsAppChatLink } from "@/server/reposts/repost-person-link";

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
  "https://wa.me/c/6281234567890",
];

const OTHER_ADDRESSES = [
  "https://instagram.com/",
  "https://instagram.com/p/Cabc123",
  "https://instagram.com/reel/Cabc123",
  "https://instagram.com/reels/Cabc123",
  "https://instagram.com/tv/Cabc123",
  "https://instagram.com/explore",
  "https://instagram.com/P",
  "https://instagram.com/panitialomba/p/Cabc123",
  "https://notinstagram.com/panitialomba",
  "https://wa.me/",
  "https://wa.me/panitialomba",
  "https://api.whatsapp.com/",
  "https://web.whatsapp.com/",
  "https://chat.whatsapp.com/AbCdEf123",
  "https://linktr.ee/panitialomba",
  "https://forms.gle/AbC123",
];

describe("isWhatsAppChatLink", () => {
  it("isWhatsAppChatLink is true for a chat and false for a group, a channel and a profile", () => {
    const chats = [
      "https://wa.me/6281234567890",
      "wa.me/6281234567890",
      "https://wa.me/message/ABCDEF123",
      "https://wa.link/abc123",
      "https://api.whatsapp.com/send?phone=6281234567890",
      "https://l.instagram.com/?u=https%3A%2F%2Fwa.me%2F6281234567890",
    ];
    const others = [
      "https://chat.whatsapp.com/AbCdEf123",
      "https://whatsapp.com/channel/0029VaAbCdEf12345678",
      "https://instagram.com/panitialomba",
      "https://t.me/panitialomba",
      "Kirim email ke panitia",
    ];

    expect(chats.map(isWhatsAppChatLink)).toEqual(chats.map(() => true));
    expect(others.map(isWhatsAppChatLink)).toEqual(others.map(() => false));
  });
});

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

  it("an address without a site is neither a person link nor a chat", () => {
    const addresses = ["https://www./", "www./", "www.//", "https://www.#"];

    expect(addresses.map(isPersonLink)).toEqual(addresses.map(() => false));
    expect(addresses.map(isWhatsAppChatLink)).toEqual(addresses.map(() => false));
  });

  it("an address of a lomba is no person link", () => {
    const addresses = [
      "https://forms.gle/AbC123",
      "https://docs.google.com/forms/d/e/1FAIpQLSc12345678/viewform",
      "https://chat.whatsapp.com/AbCdEf12345678",
      "https://t.me/+AbCdEf12345678",
      "https://t.me/+AbCdEf123",
      "https://t.me/joinchat/AbCdEf12345678",
      "https://whatsapp.com/channel/0029VaAbCdEf12345678",
      "https://instagram.com/p/Cabc123",
      "https://instagr.am/p/Cabc123",
      "https://instagram.com/panitialomba/p/Cabc123",
      "https://instagram.com/panitialomba/reel/Cabc123",
    ];

    const readAsPerson = addresses.filter(
      (address) => isPersonLink(address) || isPersonLink(repostLinkKey(address)!),
    );

    expect(readAsPerson).toEqual([]);
  });

  it("a person link in every spelling", () => {
    const spellings: [address: string, isPerson: boolean][] = [
      ["https://wa.me/qr/ABCDEF123", true],
      ["https://wa.me/%2B6281234567890", true],
      ["https://wa.me/+62%20812%203456%207890", true],
      ["https://wa.me/62.812.3456.7890", true],
      ["https://wa.me/62-812-3456-7890", true],
      ["https://wa.me/(62)812-3456", true],
      ["https://wa.me/[62]812%203456", true],
      ["https://wa.me/panitia?phone=6281234567890", true],
      ["https://api.whatsapp.com/message?phone=6281234567890", true],
      ["https://web.whatsapp.com/?phone=6281234567890", true],
      ["https://whatsapp.com/send?phone=6281234567890", true],
      ["https://www.whatsapp.com/?phone=6281234567890", true],
      ["https://api.whatsapp.com/SEND", true],
      ["https://web.whatsapp.com/Send?text=Halo", true],
      ["https://chat.whatsapp.com/AbCdEf123", false],
      ["https://whatsapp.com/channel/0029VaAbCdEf", false],
      ["https://www.whatsapp.com/channel/0029VaAbCdEf/100", false],
      ["https://wa.me/qr", true],
      ["https://wa.me/send", true],
      ["https://wa.me/Message/ABCDEF123", true],
      ["https://whatsapp.com/qr/ABCDEF123", true],
      ["https://wa.me/c/6281234567890", true],
      ["https://WA.ME/C/6281234567890", true],
      ["https://www.wa.me/c/6281234567890", true],
      ["https://wa.me/p/12345/6281234567890", true],
      ["https://api.whatsapp.com/send/6281234567890", true],
      ["https://web.whatsapp.com/c/6281234567890", true],
      ["https://www.whatsapp.com/c/6281234567890", true],
      ["https://wa.me/6281234567890&text=Halo", true],
      ["https://wa.me/c/%2B6281234567890%26ref=poster", true],
      ["https://wa.me/12345678", true],
      ["https://wa.me/1234567", false],
      ["https://wa.me/p/12345", false],
      ["https://whatsapp.com/Channel/1234567890", false],
      ["https://instagr.am/panitialomba", true],
      ["https://instagram.com/_u/panitialomba", true],
      ["https://instagr.am/_U/Panitialomba", true],
      ["https://instagram.com/panitialomba/reels", true],
      ["https://instagram.com/panitialomba/Tagged/", true],
      ["https://www.instagram.com/panitialomba/posts", true],
      ["https://instagram.com/panitialomba/reel/Cabc123", false],
      ["https://instagram.com/_u/explore", false],
      ["https://t.me/panitialomba", true],
      ["https://telegram.me/panitialomba", true],
      ["https://t.me/s/panitialomba", true],
      ["https://T.ME/S/Panitialomba", true],
      ["https://t.me/+AbCdEf123", false],
      ["https://t.me/%2BAbCdEf123", false],
      ["https://t.me/joinchat", false],
      ["https://t.me/JoinChat/AbCdEf123", false],
      ["https://t.me/panitialomba/123", false],
      ["https://line.me/ti/p/abc123", true],
      ["https://line.me/R/ti/p/%40panitialomba", true],
      ["https://line.me/r/ti/p/~panitialomba", true],
      ["https://line.me/R/ti/g/abc123", false],
      ["https://line.me/ti/p", false],
      ["https://m.me/panitialomba", true],
      ["https://m.me/", false],
      ["https://m.me/j/AbCdEf123", false],
      ["https://instagram.com/panitia_lomba.2026", true],
      ["https://instagram.com/panitia%2Flomba", false],
      ["https://instagram.com/panitia%20lomba", false],
      ["https://instagram.com/panitia-lomba", false],
      ["https://instagram.com/@panitialomba", false],
      ["https://t.me/+6281234567890", true],
      ["https://t.me/%2B6281234567890", true],
      ["https://telegram.me/+6281234567890", true],
      ["https://t.me/+62%20812%203456%207890", true],
      ["https://t.me/+62-812-3456-7890", true],
      ["https://t.me/+1234567", false],
      ["https://t.me/contact/AbCdEf123", true],
      ["https://t.me/m/AbCdEf123", true],
      ["https://lin.ee/AbC123", true],
      ["https://lin.ee/", false],
      ["https://line.me/R/oaMessage/%40panitialomba", true],
      ["https://line.me/R/oaMessage", false],
      ["https://page.line.me/panitialomba", true],
      ["https://page.line.me/", false],
      ["https://messenger.com/t/panitialomba", true],
      ["https://messenger.com/t", false],
      ["https://facebook.com/messages/t/100012345678901", true],
      ["https://facebook.com/messages/t", false],
      ["https://instagram.com/direct/t/340282366841710300", true],
      ["https://instagram.com/direct/t", false],
      ["https://instagram.com/stories/panitialomba", true],
      ["https://wa.me/6281234567890?text=", true],
      ["https://wa.me/6281234567890%3Ftext=Halo", true],
      ["https://wa.me/6281234567890,", true],
      ["https://wa.me/6281234567890%20Budi", true],
      ["https://wa.me/62\u2010812\u20133456\u20157890", true],
      ["https://l.instagram.com/?u=https%3A%2F%2Fwa.me%2F6281234567890&e=AT0abc", true],
      ["https://l.wl.co/l?u=https%3A%2F%2Ft.me%2Fpanitialomba", true],
      ["https://l.instagram.com/?u=https%3A%2F%2Fforms.gle%2FAbC123", false],
      [
        "https://l.wl.co/l?u=https%3A%2F%2Fl.instagram.com%2F%3Fu%3Dhttps%253A%252F%252Fwa.me%252F6281234567890",
        false,
      ],
    ];

    const read = spellings.map(([address]) => [
      address,
      isPersonLink(address),
      isPersonLink(repostLinkKey(address)!),
    ]);

    expect(read).toEqual(spellings.map(([address, isPerson]) => [address, isPerson, isPerson]));
  });
});
