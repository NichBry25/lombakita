import { describe, expect, it } from "vitest";
import { FOOTER_WORDS } from "./footer-words";
import { HEADER_WORDS } from "./header-words";
import { HOME_WORDS } from "./home-words";
import { SITE_WORDS } from "./site-words";
import { SYSTEM_PAGE_WORDS } from "./system-page-words";

const VERSIONED_BROWSER_NAMES = ["Chrome 117+", "Edge 117+", "Firefox 121+", "Safari 17.5+"];

describe("the Indonesian side", () => {
  it.each([
    ["the skip link", SITE_WORDS.id.skipLink, "Ke konten utama"],
    ["the explore link", HEADER_WORDS.id.exploreLink, "Jelajahi"],
    ["the change password link", HEADER_WORDS.id.changePasswordLink, "Ubah Password"],
    [
      "the inbox name with a count",
      HEADER_WORDS.id.inboxNameWithUnread("5"),
      "Kotak masuk, 5 belum dibaca",
    ],
    ["the terms link", FOOTER_WORDS.id.linkNames.terms, "Syarat & Ketentuan"],
    [
      "the browser note",
      FOOTER_WORDS.id.browserSupportNote(VERSIONED_BROWSER_NAMES),
      "Tampilan terbaik di Chrome 117+, Edge 117+, Firefox 121+, dan Safari 17.5+. Versi yang lebih lama tetap bisa dipakai, hanya sebagian detail tampilan yang berbeda.",
    ],
    ["the home heading", HOME_WORDS.id.headingLead, "Cari lomba, cek tenggat, dan daftar dari"],
    [
      "the add competition heading",
      HOME_WORDS.id.addCompetitionHeading,
      "Tambahkan lomba yang Anda kelola atau temukan",
    ],
    [
      "the unknown address explanation",
      SYSTEM_PAGE_WORDS.id.unknownAddress.explanation,
      "Alamat yang Anda buka tidak tersedia atau sudah dipindahkan.",
    ],
    [
      "the error explanation",
      SYSTEM_PAGE_WORDS.id.unexpectedError.explanation,
      "Coba muat ulang halaman. Jika masalah berlanjut, hubungi dukungan Lombakita.",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
