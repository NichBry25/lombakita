import { describe, expect, it } from "vitest";
import { readRepostGuidebooks } from "@/server/reposts/repost-guidebook-list";
import {
  holdsLinkOrPhoneNumber,
  holdsLinkOrPhoneNumberInPlace,
  isRefusedGuidebookName,
  withoutLinksAndPhoneNumbers,
  withoutUnseenNameCharacters,
} from "./repost-prize-text";

const EN_DASH = "\u2013";
const ZERO_WIDTH_SPACE = "\u200B";

const LEFT_TO_RIGHT_MARK = "\u200E";
const FULL_WIDTH_ZERO = 0xff10;

const enDashedNumber = ["0812", "3456", "7890"].join(EN_DASH);
const hiddenlySplitNumber = "081234567890".replace(/\d\d/g, `$&${ZERO_WIDTH_SPACE}`);
const markSplitNumber = ["0812", "34567890"].join(LEFT_TO_RIGHT_MARK);
const fullWidthNumber = "0812 3456 7890".replace(/\d/g, (digit) =>
  String.fromCharCode(FULL_WIDTH_ZERO + Number(digit)),
);

describe("a prize text that holds a way to reach the organiser", () => {
  it.each([
    "Info forms.gle/abc123",
    "linktr.ee/panitia",
    "lombaku.store",
    "lomba.page",
    "lombaku.online",
    "tiny.one/abc",
    "bit.ly/x",
    "wa.me/62812",
    "s.id/abc",
    "https://x.y",
    "a@b.example",
    "Tanya @panitia_lomba",
    "IG @panitia",
    "0812 3456 7890",
    "0812.3456.7890",
    "0812-3456-7890",
    enDashedNumber,
    "0812/3456/7890",
    "+62 812-3456-7890",
    "8123456789",
    "812-3456-7890",
    "021-5551234",
    "(021) 555 1234",
    "0274 123456",
    hiddenlySplitNumber,
    "+62 21 555 1234",
    "+62 274 123456",
    "(+62) 274 123456",
    "021/5551234",
    "telp.021-5551234",
    "WA.81234567890",
    "812.3456.7890",
    "0812/34567890",
    "0812 / 3456 / 7890",
    "0812_3456_7890",
    fullWidthNumber,
    markSplitNumber,
    "lombaku.live",
    "olimpiade.events",
    "lombaku.academy",
    "lombaku.website",
    "lnk.bio",
    "_bit.ly/abc",
    "lombaku.com-daftar",
    "IG olimpiade_nasional",
    "@ panitia_lomba",
    "3 tim @sertifikat.id",
    "@uang_hadiah",
    "+62.812.3456.7890",
    "0812\u00B73456\u00B77890",
    "0812\u20223456\u20227890",
    "62 21 555 1234",
    "(62) 21 5551234",
    "Hubungi 0812 @lomba 3456 7890",
  ])("is refused: %s", (text) => {
    expect(holdsLinkOrPhoneNumber(text)).toBe(true);
    const cleanedText = withoutLinksAndPhoneNumbers(text);
    expect(holdsLinkOrPhoneNumber(cleanedText)).toBe(false);
  });

  it("holds no contact once cleaned, also when tidying brackets joins a number", () => {
    const cleanedText = withoutLinksAndPhoneNumbers("0812 [] 3456 7890");

    expect(holdsLinkOrPhoneNumber(cleanedText)).toBe(false);
  });
});

describe("a prize text that holds none", () => {
  it.each([
    "Rp 5.000.000",
    "3 pemenang @Rp500.000",
    "3 pemenang @ Rp 500.000",
    "@500.000",
    "@Rp.500.000",
    "3 pemenang @IDR 500.000",
    "@Rp 500.000",
    "Rp 85.000.000 + trofi",
    "Rp850000000",
    "Rp 8500000000",
    "Rp812 000 000",
    "Rp 8.500.000.000",
    "E-sertifikat/plakat",
    "medali.Trofi/plakat",
    "S.Pd/S.Si",
    "2027-01-30",
    "Juara 1-3",
    "Uang tunai 1.500.000/tim",
    "Beasiswa s.d. Rp 10.000.000",
    "Beasiswa 100% di Univ. Indonesia",
    "Pelatihan 08/12/2027",
    "08.00-12.00 WIB",
    "No. 021",
    "Rp 10.000.000,00",
    "Voucher 250.000,-",
    "Rp 150 000 000",
    "PT. Maju Tbk.",
    "a.n. pemenang",
    "850 000 000 rupiah",
    "Total hadiah: 850 000 000",
    "Total hadiah 850.000.000",
    "IDR 812 000 000",
    "IDR 8500000000",
    "USD 8500000000",
    "3 tim @sertifikat",
    "3 pemenang @masing-masing Rp500.000",
    "2 pemenang @piala dan medali",
    "Next.js/React workshop",
    "Rp 850 000 000",
    "IDR 8.500.000.000",
    "@Rp500.000",
    "Juara 1/2/3",
    "08/12/2026 pukul 10.00",
    "Periode 2026/2027",
    "Rp1.500.000,-",
    "Uang tunai + e-sertifikat",
    "875.250.500 rupiah",
    "Total 875.250.500,00",
    "US$ 812.500.250",
    "8500000000 rupiah",
    "812 500 250 000 rupiah",
    "$8500000000",
    "Rp:8500000000",
    "Rp : 8500000000",
    "Rp 62.800.000.000",
    "Rp 62 250 000 000",
    "Juara 1: Rp 5.000.000_medali",
    "Juara 1_Rp 5.000.000",
  ])("is allowed: %s", (text) => {
    expect(holdsLinkOrPhoneNumber(text)).toBe(false);
    expect(withoutLinksAndPhoneNumbers(text)).toBe(text);
  });

  it("keeps the amount beside a word joined to it by an underscore", () => {
    const cleanedText = withoutLinksAndPhoneNumbers("Rp5.000.000_Trofi_Sertifikat");

    expect(cleanedText).toBe("Rp5.000.000_");
  });

  it("is allowed with a run of spaces before an amount, and only that run is tidied", () => {
    const text = "Rp  8500000000";

    expect(holdsLinkOrPhoneNumber(text)).toBe(false);
    expect(withoutLinksAndPhoneNumbers(text)).toBe("Rp 8500000000");
  });

  it("keeps its own characters, also the ones the rule reads as plain ones", () => {
    const text = "Hadiah\u2026 Rp\uFF15\u00BD juta";

    expect(withoutLinksAndPhoneNumbers(text)).toBe(text);
  });
});

describe("characters nobody sees in a contact", () => {
  const WORD_JOINER = "\u2060";
  const ZERO_WIDTH_JOINER = "\u200D";
  const HANGUL_FILLER = "\u3164";

  it.each([
    ["a number split by a zero width space", hiddenlySplitNumber],
    ["a number split by a word joiner", ["0812", "34567890"].join(WORD_JOINER)],
    ["a number split by a joiner outside an emoji", ["0812", "34567890"].join(ZERO_WIDTH_JOINER)],
    ["a link split by a filler", `forms${HANGUL_FILLER}.gle/abc123`],
  ])("do not hide %s", (_name, text) => {
    expect(holdsLinkOrPhoneNumber(text)).toBe(true);
    expect(holdsLinkOrPhoneNumberInPlace(text)).toBe(true);
    expect(holdsLinkOrPhoneNumber(withoutLinksAndPhoneNumbers(text))).toBe(false);
  });

  it("leaves an emoji joined into one whole", () => {
    const family = ["\u{1F468}", "\u{1F469}", "\u{1F467}"].join(ZERO_WIDTH_JOINER);
    const text = `Hadiah keluarga ${family}`;

    expect(holdsLinkOrPhoneNumber(text)).toBe(false);
    expect(withoutLinksAndPhoneNumbers(text)).toBe(text);
    expect(withoutUnseenNameCharacters(text)).toBe(text);
  });
});

describe("a number of another country", () => {
  it.each([
    "+65 8123 4567",
    "+6591234567",
    "+1 (555) 123-4567",
    "+60-12-345-6789",
    `+81${EN_DASH}90${EN_DASH}1234${EN_DASH}5678`,
    "WA +855 12 345 678",
  ])("is a phone number: %s", (text) => {
    expect(holdsLinkOrPhoneNumber(text)).toBe(true);
    expect(holdsLinkOrPhoneNumberInPlace(text)).toBe(true);
    expect(holdsLinkOrPhoneNumber(withoutLinksAndPhoneNumbers(text))).toBe(false);
  });

  it.each([
    "Rp 5.000.000 + 2.500.000",
    "Juara 1 + 1000000",
    "+500 poin",
    "+1.000.000.000",
    "+65 812",
  ])("is not read into an amount: %s", (text) => {
    expect(holdsLinkOrPhoneNumber(text)).toBe(false);
    expect(withoutLinksAndPhoneNumbers(text)).toBe(text);
  });
});

describe("a contact in a place", () => {
  it.each(["Gedung Lt.II/Ruang 3, Bandung", "Gd.FT/UGM", "Fak.Tek/UGM"])(
    "is not read into a dotted short form with a slash: %s",
    (place) => {
      expect(holdsLinkOrPhoneNumberInPlace(place)).toBe(false);
      expect(holdsLinkOrPhoneNumber(place)).toBe(true);
    },
  );

  it.each([
    "maps.app.goo.gl/abc",
    "example.com/peta",
    "0812-3456-7890",
    "@panitia",
    "Plaza @Senayan",
  ])("is still refused: %s", (place) => {
    expect(holdsLinkOrPhoneNumberInPlace(place)).toBe(true);
  });
});

describe("a short word of an address in front of a dot", () => {
  it.each(["Fak.Bio, UGM", "Gd.ME lantai 2", "Gd.AI Center"])(
    "is no address in a place only: %s",
    (place) => {
      expect(holdsLinkOrPhoneNumberInPlace(place)).toBe(false);
      expect(holdsLinkOrPhoneNumber(place)).toBe(true);
    },
  );

  it.each(["Gd.AI.example.com", "Kampus.AI Center", "bit.ly/aulauji"])(
    "does not excuse another address: %s",
    (place) => {
      expect(holdsLinkOrPhoneNumberInPlace(place)).toBe(true);
    },
  );
});

describe("an amount or a time behind a plus", () => {
  it.each([
    "Hadiah +100 000 000 rupiah",
    "Juara 1 +1000000000",
    "Uang tunai +15000000 (2 orang)",
    "Technical meeting 19.00 GMT+7 10-12-2026",
    "Final GMT+7 10-12-2026",
    "Bonus +500000 - 1000000",
    "Final UTC+7 10-12-2026",
    "Bonus Rp +15000000",
  ])("is left whole: %s", (text) => {
    expect(holdsLinkOrPhoneNumber(text)).toBe(false);
    expect(withoutLinksAndPhoneNumbers(text)).toBe(text);
  });

  it.each([
    "+65 8123 4567",
    "+60 12-345 6789",
    "Juara 1 Rp 5 juta +65 8123 4567",
    "Info +6581234567 Rp 50.000",
    "WA +65 8123 4567 - 5000000",
  ])("stays a phone number: %s", (text) => {
    expect(holdsLinkOrPhoneNumber(text)).toBe(true);
    expect(holdsLinkOrPhoneNumber(withoutLinksAndPhoneNumbers(text))).toBe(false);
  });
});

describe("a variation selector and a tag character", () => {
  const WHITE_FLAG = "\u{1F3F3}\uFE0F";
  const ENGLAND_FLAG = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";

  it.each([
    "\uFE00",
    "\uFE0E",
    "\uFE0F",
    "\u206A",
    "\u206F",
    "\u180B",
    "\u180D",
    "\u{E0020}",
    "\u{E007F}",
  ])("does not hide a number it splits: %j", (unseen) => {
    const text = ["0812", "34567890"].join(unseen);

    expect(holdsLinkOrPhoneNumber(text)).toBe(true);
    expect(holdsLinkOrPhoneNumberInPlace(text)).toBe(true);
    expect(withoutUnseenNameCharacters(text)).toBe("081234567890");
  });

  it.each(["\u{E0100}", "\u17B4", "\u{1D173}", "\u{E0001}", "\uFFF9"])(
    "does not hide a number it splits, also outside the older lists: %j",
    (unseen) => {
      const text = ["0812", "34567890"].join(unseen);

      expect(holdsLinkOrPhoneNumber(text)).toBe(true);
      expect(holdsLinkOrPhoneNumberInPlace(text)).toBe(true);
      expect(withoutUnseenNameCharacters(text)).toBe("081234567890");
    },
  );

  it("leaves a flag and a keycap emoji as before", () => {
    const flag = "\u{1F1EE}\u{1F1E9}";
    const keycap = "1\uFE0F\u20E3";

    expect(withoutUnseenNameCharacters(`Lomba ${flag} ${ENGLAND_FLAG}`)).toBe(
      `Lomba ${flag} ${ENGLAND_FLAG}`,
    );
    expect(withoutUnseenNameCharacters(`Juara ${keycap}`)).toBe("Juara 1\u20E3");
  });

  it("stays where it belongs to an emoji", () => {
    const text = `Lomba ${WHITE_FLAG} \u2764\uFE0F ${ENGLAND_FLAG}`;

    expect(withoutUnseenNameCharacters(text)).toBe(text);
    expect(withoutLinksAndPhoneNumbers(text)).toBe(text);
  });
});

describe("a guidebook name", () => {
  it.each([
    "Kategori Kat.SD/MI",
    "Juknis Kel.SMA/SMK",
    "Juknis.pdf/Panduan",
    "Juknis 2026/2027",
    "Panduan S.Pd/M.Pd",
    "",
  ])("is allowed as %j, where a dot with a slash is no address", (name) => {
    expect(isRefusedGuidebookName(name)).toBe(false);
  });

  it.each([
    "kampus.ac.id",
    "Unduh di kampus.ac.id/panduan",
    "http://lomba",
    "www.lomba",
    "Panduan\tresmi",
  ])("is refused as %j", (name) => {
    expect(isRefusedGuidebookName(name)).toBe(true);
  });

  it("a guidebook name loses the characters nobody sees", () => {
    const unseen = [
      "\u00AD\u034F\u061C\u115F\u1160\u180E",
      "\u200B\u200C\u200D\u200E\u200F\u202A\u202E",
      "\u2060\u2061\u2062\u2063\u2064\u2066\u2069",
      "\u2800\u3164\uFEFF\uFFA0",
    ].join("");
    const joinedEmoji = "Panduan \u{1F469}\u{1F3FD}\u200D\u{1F4BB} \u{1F3F3}\uFE0F\u200D\u{1F308}";

    expect(withoutUnseenNameCharacters(`${unseen}Panduan${unseen} resmi${unseen}`)).toBe(
      "Panduan resmi",
    );
    expect(withoutUnseenNameCharacters(unseen)).toBe("");
    expect(withoutUnseenNameCharacters(joinedEmoji)).toBe(joinedEmoji);
    expect(withoutUnseenNameCharacters("\u{1F4BB}\u200D A\u200D\u{1F4BB}")).toBe(
      "\u{1F4BB} A\u{1F4BB}",
    );
    expect(isRefusedGuidebookName(`Panduan${ZERO_WIDTH_SPACE}resmi`)).toBe(false);
    expect(isRefusedGuidebookName(`kampus${ZERO_WIDTH_SPACE}.ac.id`)).toBe(true);
    const request = [{ name: unseen, url: "https://lomba.example/panduan" }];
    expect(readRepostGuidebooks(request)[0]?.name).toBe("Dokumen lomba");
    const hidden = [{ name: "Pan\u3164duan", url: "https://lomba.example/panduan" }];
    expect(readRepostGuidebooks(hidden)[0]?.name).toBe("Panduan");
  });

  it("a guidebook name with a dot is no address", () => {
    const names = ["Panduan Kat.AI", "Juknis Kat.Web", "Juknis ASP.NET", "Lihat kampus.ac.id"];
    const addresses = [
      "kampus.ac.id",
      "Lihat kampus.ac.id/panduan",
      "Lihat kampus.ac.id?hal=1",
      "Lihat kampus.ac.id#panduan",
      "Unduh https://kampus",
    ];

    expect(names.filter(isRefusedGuidebookName)).toEqual([]);
    expect(addresses.filter(isRefusedGuidebookName)).toEqual(addresses);
  });
});

describe("the end of a text a contact was taken out of", () => {
  const cleanedEndOf = (end: string): string =>
    withoutLinksAndPhoneNumbers(`Juara 1${end} 081234567890`);

  it.each([
    ["a space", " "],
    ["a tab and a line break", "\t\n"],
    ["a no-break space", "\u00A0"],
    ["a colon", ":"],
    ["a semicolon", ";"],
    ["a comma", ","],
    ["a hyphen", "-"],
    ["several of them", " ,-; : "],
  ])("loses %s", (_case, end) => {
    expect(cleanedEndOf(end)).toBe("Juara 1");
  });

  it.each([".", "!", "/", "_", "+", "&", "\u2013"])("keeps %j", (end) => {
    expect(cleanedEndOf(end)).toBe(`Juara 1${end}`);
  });

  it("keeps the same characters inside the text", () => {
    expect(cleanedEndOf(", piala - trofi: medali;")).toBe("Juara 1, piala - trofi: medali");
  });

  it("leaves nothing of a text that holds only a contact and such characters", () => {
    expect(withoutLinksAndPhoneNumbers(": 081234567890 ,-")).toBe("");
  });

  it("tidies 200,000 such signs before a letter within 1 second", () => {
    const signs = ",:;-".repeat(50_000);
    const startedAt = performance.now();

    const cleanedText = withoutLinksAndPhoneNumbers(`081234567890 ${signs}a`);

    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(cleanedText).toBe(`${signs}a`);
  });
});
