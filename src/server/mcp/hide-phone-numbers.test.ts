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
  ["Tel:+62 812 3456 7890", P],
  ["SMS:0812 3456 7890", P],
  ["Tel:(021) 7654321", P],
  ["tel:0812-3456-7890, ya", `${P}, ya`],
  ["CP 0812 3456 7890 10-15 Agustus 2027", `CP ${P} 10-15 Agustus 2027`],
  ["0812 3456 7890 10.000", `${P} 10.000`],
  ["0812 3456 7890 25 Agustus", `${P} 25 Agustus`],
  ["0812-3456-7890 (2 orang)", `${P} (2 orang)`],
  ["+62 812 3456 7890 2 orang", `${P} 2 orang`],
  ["0812 34567 89", P],
  ["0812 34 56 78 90", P],
  ["0812 3456 78 90", P],
  ["+65 9123 4567 10 Agustus", `${P} 10 Agustus`],
  ["0811 234 567 10 Agustus", `${P} 10 Agustus`],
  ["0812 3456 7890 \u2013 10 Mei", `${P} \u2013 10 Mei`],
  ["Tel:0812 3456 7890 25 Agustus", `${P} 25 Agustus`],
  ["62.812.3456.7890", P],
  ["62.812.345.678", P],
  ["0812 3456 7890 08.00-17.00", `${P} 08.00-17.00`],
  ["+62 813-9876-543", P],
  ["0812-3456-789", P],
  ["0857 1234 567 (Rina)", `${P} (Rina)`],
  ["08123456789 / 08571234567", `${P} / ${P}`],
  ["0812 3456 7890 & 0857 1234 5678", `${P} & ${P}`],
  ["0812-3456-7890 24 jam", `${P} 24 jam`],
  ["0812-3456-7890 5 orang", `${P} 5 orang`],
  ["1. Andi 0812-3456-7890 2. Budi 0857 1234 5678", `1. Andi ${P} 2. Budi ${P}`],
  ["0812-3456-789 9.00-17.00", `${P} 9.00-17.00`],
  ["PT Karya Corp 6281234567890", `PT Karya Corp ${P}`],
  ["https://t.me/share/url?text=WA%20081234567890", P],
  ["https://contoh.id/?t=0812%203456%207890 ya", `${P} ya`],
  ["2\u00BD jam, 10\u00B2 WA 081234567890", `2\u00BD jam, 10\u00B2 WA ${P}`],
  ["08123\u206445\u280067\u034F890", P],
  ["0\uFE0F8\uFE0F1\uFE0F2\uFE0F3\uFE0F4\uFE0F5\uFE0F6\uFE0F7\uFE0F8\uFE0F9\uFE0F", P],
  [
    "\uD83D\uDC68\u200D\uD83D\uDC69\u200D\uD83D\uDC67 081234567890 \u2026",
    `\uD83D\uDC68\u200D\uD83D\uDC69\u200D\uD83D\uDC67 ${P} \u2026`,
  ],
  ["0812\u20113456 7890", P],
  [
    "\uD835\uDFEC\uD835\uDFF4\uD835\uDFED\uD835\uDFEE\uD835\uDFEF\uD835\uDFF0\uD835\uDFF1\uD835\uDFF2\uD835\uDFF3\uD835\uDFF4\uD835\uDFF5\uD835\uDFEC a",
    `${P} a`,
  ],
  ["\uFF10\uFF18\uFF11\uFF12\uFF13\uFF14\uFF15\uFF16\uFF17\uFF18\uFF19\uFF10", P],
  [
    "0\uFE0F\u20E38\uFE0F\u20E31\uFE0F\u20E32\uFE0F\u20E33\uFE0F\u20E34\uFE0F\u20E35\uFE0F\u20E36\uFE0F\u20E37\uFE0F\u20E38\uFE0F\u20E39\uFE0F\u20E30\uFE0F\u20E3 ok",
    `${P} ok`,
  ],
  ["08/11/26 0812-3456-7890", `08/11/26 ${P}`],
  ["Tel:0812 3456 7890 08.00-17.00", `${P} 08.00-17.00`],
  ["+62-812-3456-7890 (Tim 08.00)", `${P} (Tim 08.00)`],
  ["08.12.34.56.78.90", P],
  ["08-12-34-56-78-90", P],
  ["0812.345.678", P],
  ["0812 345 6789 (Dina), 0813 222 3333 (Ayu)", `${P} (Dina), ${P} (Ayu)`],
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
  "C++ 2026/2027",
  "Rp 1.500.000,00",
  "NIM 081.23",
  "Pendaftaran: 08/11/26 \u2013 15/11/26",
  "08/10/26 - 10/10/26",
  "08-14/11/2026",
  "TM 08-10/01/2027",
  "08/11 - 15/11/2026",
  "08 - 12 - 2026 10.00",
  "08.11.26-15.11.26",
  "08.11 - 15.11.2026",
  "08-11-2026 s.d. 15-11-2026",
  "08/11/2026-15/11/2026",
  "08 Agustus 2026 10.00-12.00",
  "08-10 Agustus 2027 08.00",
  "08.30-12.00 13 peserta",
  "08.30 WIB",
  "08:30:00",
  "08.00 s.d. 12.00",
  "08/12/2026 10 peserta",
  "08 12 2026 10.00-12.00",
  "08-11-26 100 peserta",
  "Rp 62850000000",
  "Hadiah Rp1.500.000 + 62.500.000",
  "8 1 2027",
  "2026-08-12T10:00:00",
  "No. 08/PAN/XII/2026 0812",
  "Tel:08.00-17.00",
  "1/8/2027-8/8/2027",
  "08/12/2026, 09/12/2026, 10/12/2026",
  "IDR 62.850.000.000",
  "IDR62.850.000",
  "Hadiah 62.850.000.000",
  "Hotel:12 kamar",
  "Rp 62.850.000",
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

  it("keeps every other character of a text that holds a number", () => {
    const hidden = hidePhoneNumbers("2\u00BD jam, 10\u00B2 \uFF21 \u2026 081234567890", "P");

    expect(hidden).toBe("2\u00BD jam, 10\u00B2 \uFF21 \u2026 P");
  });
});
