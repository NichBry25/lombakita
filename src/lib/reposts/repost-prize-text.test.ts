import { describe, expect, it } from "vitest";
import { holdsLinkOrPhoneNumber, withoutLinksAndPhoneNumbers } from "./repost-prize-text";

const EN_DASH = "\u2013";
const ZERO_WIDTH_SPACE = "\u200B";

const enDashedNumber = ["0812", "3456", "7890"].join(EN_DASH);
const hiddenlySplitNumber = "081234567890".replace(/\d\d/g, `$&${ZERO_WIDTH_SPACE}`);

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
    "a@b.com",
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
  ])("is refused: %s", (text) => {
    expect(holdsLinkOrPhoneNumber(text)).toBe(true);
    const cleanedText = withoutLinksAndPhoneNumbers(text);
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
  ])("is allowed: %s", (text) => {
    expect(holdsLinkOrPhoneNumber(text)).toBe(false);
    expect(withoutLinksAndPhoneNumbers(text)).toBe(text);
  });
});
