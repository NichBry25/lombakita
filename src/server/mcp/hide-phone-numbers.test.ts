// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  hidePhoneNumbers,
  NUMBER_ON_LISTING_PAGE,
  NUMBER_ON_ORGANIZER_PAGE,
} from "@/server/mcp/hide-phone-numbers";

const P = NUMBER_ON_LISTING_PAGE;

const inDigitsFrom = (zeroCodePoint: number, digits: string): string =>
  [...digits].map((digit) => String.fromCodePoint(zeroCodePoint + Number(digit))).join("");

const inKeycaps = (digits: string): string =>
  [...digits].map((digit) => `${digit}\uFE0F\u20E3`).join("");

const TEXTS_WITH_A_NUMBER: [text: string, hidden: string][] = [
  ["Hubungi 081234567890.", `Hubungi ${P}.`],
  ["WA 0812-3456-7890 (Andi)", `WA ${P} (Andi)`],
  ["0812 3456 7890", P],
  ["0812.3456.7890", P],
  ["0812 - 3456 - 7890", P],
  ["0812-345-678-901", P],
  ["08 12 34 56 78 90", P],
  ["0812/3456/7890", P],
  ["0812_3456_7890", P],
  ["0 812 3456 7890", P],
  ["6281234567890", P],
  ["62 812-3456-7890", P],
  ["+6281234567890", P],
  ["+62 812 3456 7890", P],
  ["+62 (0)812-3456-7890", P],
  ["0062 812 3456 7890", P],
  ["+62 21 7654321", P],
  ["+65 9123 4567", P],
  ["+1 (555) 123-4567", P],
  ["WA081234567890", `WA${P}`],
  ["CP:081234567890/081298765432", `CP:${P}/${P}`],
  ["081234567890,081298765432", `${P},${P}`],
  ["0812345678 - 0898765432", `${P} - ${P}`],
  ["1. Andi 081234567890 2. Budi 081298765432", `1. Andi ${P} 2. Budi ${P}`],
  ["1.081234567890", `1.${P}`],
  ["Andi 0812-3456-7890 10.00-12.00", `Andi ${P} 10.00-12.00`],
  ["https://wa.me/6281234567890", P],
  ["(https://wa.me/6281234567890?text=Halo%20kak).", `(${P}).`],
  ["wa.me/6281234567890, ya", `${P}, ya`],
  ["*wa.me/6281234567890*", `*${P}*`],
  ["https://api.whatsapp.com/send?phone=6281234567890&text=Hai", P],
  ["https://api.whatsapp.com/send/?phone=%2B6281234567890", P],
  ["https://wa.link/ab12cd", P],
  ["https://wa.me/message/ABCDEF", P],
  ["whatsapp://send?phone=6281234567890", P],
  ["tel:+6281234567890", P],
  ["Tel:021-7654321", P],
  ["https://t.me/+6281234567890", `https://t.me/${P}`],
  ["https://contoh.id/daftar?wa=081234567890", `https://contoh.id/daftar?wa=${P}`],
  ["0812\u20113456\u20117890", P],
  ["0812\u00A03456\u00A07890", P],
  ["0812\u200B34567890", P],
  [inDigitsFrom(0xff10, "081234567890"), P],
  [inDigitsFrom(0x1d7ec, "081234567890"), P],
  [inKeycaps("081234567890"), P],
  ["081234567890\n081298765432", `${P}\n${P}`],
];

const TEXTS_WITHOUT_A_NUMBER = [
  "Rp 1.500.000",
  "1500000",
  "Rp1.500.000,-",
  "Rp62.850.000.000",
  "Total 50.000+10.000.000",
  "+10.000.000 bonus",
  "7654321.00",
  "08.00-12.00",
  "08.30-12.00 13.00-15.00 WIB",
  "08.15 - 10.00 10.15 - 12.00",
  "08.30 10.00 12.00 14.00",
  "2027-01-08",
  "2027-08-12 10.00-12.00",
  "08-12-2026 10:00",
  "08/12/2026 10.00-12.00",
  "12-08-2026 10.00-12.00",
  "05/08/26 10.00-12.00",
  "Agustus 08 2026 10.00 - 12.00",
  "2026/2027",
  "Usia 17+ 2027-01-08",
  "Rekening BCA 1234567890",
  "BRI 0021-01-012345-50-1",
  "Mandiri 1370012345678",
  "NISN 0081234567",
  "NIK 3208123456789012",
  "08123456789012345",
  "SK 0812/UN1/2026",
  "021-7654321",
  "0812 orang",
  "https://chat.whatsapp.com/ABCdef0812345",
  "https://whatsapp.com/channel/0029Va8123456789",
  "https://forms.gle/AbC123",
  "https://www.instagram.com/lomba08",
  "Tel:Andi",
  "\u00BD \u2026",
];

describe("hidePhoneNumbers", () => {
  it.each(TEXTS_WITH_A_NUMBER)(
    "a phone number in a text becomes the phrase: %j",
    (text, hidden) => {
      expect(hidePhoneNumbers(text, NUMBER_ON_LISTING_PAGE)).toBe(hidden);
    },
  );

  it.each(TEXTS_WITHOUT_A_NUMBER)(
    "a text without a phone number is given back unchanged: %j",
    (text) => {
      expect(hidePhoneNumbers(text, NUMBER_ON_LISTING_PAGE)).toBe(text);
    },
  );

  it("gives the phrase it is handed", () => {
    const hidden = hidePhoneNumbers("Hubungi 081234567890.", NUMBER_ON_ORGANIZER_PAGE);

    expect(hidden).toBe("Hubungi [number on the page of the organizer].");
  });
});
