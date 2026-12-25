import { describe, expect, it } from "vitest";
import { UI_WORDS } from "./ui-words";

const words = UI_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the plain back arrow", words.backArrow.plainName, "Kembali"],
    ["the back arrow to a page", words.backArrow.nameWithPage("Jelajahi"), "Kembali ke Jelajahi"],
    ["the previous arrow", words.pagination.previousName, "Sebelumnya"],
    ["the next arrow", words.pagination.nextName, "Selanjutnya"],
    ["the page position", words.pagination.position(1, 3), "Halaman 1 dari 3"],
    ["the rows label", words.tablePaging.rowsPerPageLabel, "Baris per halaman"],
    ["the rows choice", words.tablePaging.rowsChoice(10), "10 baris"],
    ["the shown range", words.tablePaging.shownRange(1, 10, 11), "1–10 dari 11"],
    ["the reading status", words.tablePaging.readingStatus, "Memuat daftar..."],
    ["the empty cell", words.table.emptyCellName, "Tidak ada"],
    ["the search field name", words.filterDropdown.searchFieldName("status"), "Cari status"],
    [
      "the search field placeholder",
      words.filterDropdown.searchFieldPlaceholder("status"),
      "Cari status…",
    ],
    [
      "the empty result of a filter",
      words.filterDropdown.noMatch("Status"),
      "Status tidak ditemukan",
    ],
    ["the select placeholder", words.selectField.placeholder, "Pilih..."],
    ["the required marker", words.fieldMarker.required, " (wajib)"],
    ["the optional marker", words.fieldMarker.optional, " (opsional)"],
    ["the clear search button", words.searchSuggest.clearButtonName, "Hapus pencarian"],
    ["the search button", words.searchSuggest.submitButton, "Cari"],
    ["the searching line", words.searchSuggest.searching, "Mencari…"],
    ["the line of no suggestion", words.searchSuggest.noMatch, "Tidak ada yang cocok."],
    ["the clear date button", words.clearButtonNames.date, "Kosongkan tanggal"],
    ["the clear time button", words.clearButtonNames.time, "Kosongkan jam"],
    [
      "the clear date and time button",
      words.clearButtonNames["datetime-local"],
      "Kosongkan tanggal dan jam",
    ],
    ["the show password button", words.passwordField.showButtonName, "Tampilkan password"],
    ["the hide password button", words.passwordField.hideButtonName, "Sembunyikan password"],
    ["the reached limit", words.characterLimit.reached(200), "Batas 200 karakter tercapai."],
    ["the characters left", words.characterLimit.charactersLeft(20), "Sisa 20 karakter"],
    ["the one character left", words.characterLimit.charactersLeft(1), "Sisa 1 karakter"],
    ["the close toast button", words.toast.closeButtonName, "Tutup notifikasi"],
    ["the toast region", words.toast.regionName, "Notifikasi"],
    ["the waiting line", words.pageTransition.defaultMessage, "Memproses…"],
    ["the earlier dates arrow", words.scrollArrows.backName, "Tanggal sebelumnya"],
    ["the later dates arrow", words.scrollArrows.forwardName, "Tanggal berikutnya"],
    ["the star label", words.starRating.ratingName("4.5"), "4.5 dari 5 bintang"],
    [
      "the previous step arrow",
      words.stepIndicator.backButtonName,
      "Kembali ke langkah sebelumnya",
    ],
    ["the step position", words.stepIndicator.positionLead(2, 5), "Langkah 2 dari 5: "],
    ["the loading form name", words.loadingNames.form, "Memuat formulir"],
    ["the loading list name", words.loadingNames.list, "Memuat daftar"],
    ["the loading detail name", words.loadingNames.detail, "Memuat detail"],
    ["the loading data name", words.loadingNames.data, "Memuat data"],
    ["the loading dashboard name", words.loadingNames.dashboard, "Memuat dasbor"],
    ["the loading page name", words.loadingNames.page, "Memuat halaman"],
    ["the loading sign-in name", words.loadingNames.auth, "Memuat autentikasi"],
    ["the loading reviews name", words.loadingNames.reviews, "Memuat ulasan"],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
