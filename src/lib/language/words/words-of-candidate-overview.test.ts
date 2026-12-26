import { describe, expect, it } from "vitest";
import { CANDIDATE_DASHBOARD_WORDS } from "./candidate-dashboard-words";
import { SAVED_WORDS } from "./saved-words";

const dashboard = CANDIDATE_DASHBOARD_WORDS.id;
const saved = SAVED_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the count down", dashboard.days.daysLeft(7), "H-7"],
    ["the next week", dashboard.days.weekdayNextWeek("Jumat", 8), "Jumat depan"],
    ["the greeting", dashboard.overview.greeting("Rani"), "Halo, Rani."],
    ["the count of deadlines", dashboard.overview.deadlineCount(2), "2 tenggat"],
    [
      "the end of the summary",
      dashboard.overview.deadlinesSoonTail,
      " dalam dua minggu ke depan. Yang paling dekat:",
    ],
    [
      "the registration that closes",
      dashboard.overview.registrationOfTitleCloses("Esai"),
      "pendaftaran Esai tutup",
    ],
    ["the count of saved competitions", dashboard.overview.savedCount(1), "1 lomba"],
    [
      "the name that shows the cancelled rows",
      dashboard.table.showCanceledName(2),
      "Tampilkan 2 pendaftaran yang dibatalkan",
    ],
    [
      "the name that hides the cancelled rows",
      dashboard.table.hideCanceledName(1),
      "Sembunyikan 1 pendaftaran yang dibatalkan",
    ],
    ["the cancelled toggle", dashboard.table.canceledToggle(3), "Dibatalkan (3)"],
    ["the count of news", dashboard.table.updateCount(1), "1 pembaruan"],
    [
      "the empty registrations",
      dashboard.table.emptyDescription,
      "Lomba yang Anda ikuti, sendiri atau bersama tim, akan muncul di sini.",
    ],
    [
      "the empty results",
      dashboard.results.emptyDescription,
      "Keputusan final akan terlihat setelah penyelenggara mempublikasikannya.",
    ],
    ["the count of matches", saved.list.matchCount(2), "2 lomba cocok"],
    [
      "the empty saved list",
      saved.list.emptyDescription,
      "Gunakan tombol simpan di halaman detail lomba untuk mengisi daftar ini.",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
