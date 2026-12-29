import { describe, expect, it } from "vitest";
import { COMPETITION_FIELD_WORDS } from "./competition-field-words";
import { ORGANIZER_COMPETITION_PAGE_WORDS } from "./organizer-competition-page-words";
import { ORGANIZER_COMPETITIONS_WORDS } from "./organizer-competitions-words";
import { PUBLISH_WORDS } from "./publish-words";

const competitions = ORGANIZER_COMPETITIONS_WORDS.id;
const page = ORGANIZER_COMPETITION_PAGE_WORDS.id;
const publish = PUBLISH_WORDS.id;
const fields = COMPETITION_FIELD_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    [
      "the list's description",
      competitions.list.description("Seed Academy"),
      "Kelola seluruh lomba yang diterbitkan melalui Seed Academy.",
    ],
    [
      "the empty list",
      competitions.list.emptyDescription,
      "Draf lomba yang Anda buat akan muncul di sini.",
    ],
    ["the search field", competitions.list.searchPlaceholder, "Cari judul atau slug…"],
    [
      "a draft without a title or a topic",
      competitions.create.draftNeeds,
      "Isi Judul dan pilih minimal satu topik terlebih dahulu.",
    ],
    ["the way back from the form", competitions.create.backName, "Kembali ke Lomba"],
    [
      "a slug that is taken",
      competitions.create.refusals.competition_slug_taken,
      "Slug ini sudah dipakai lomba lain di institusi ini. Pilih slug lain.",
    ],
    [
      "the deletion pop-up",
      page.page.deleteDialog.body("Lomba A"),
      "“Lomba A” akan dihapus dan tidak dapat dikembalikan.",
    ],
    ["a deletion under way", page.page.deleting, "Menghapus draf…"],
    ["the entry minimum", page.entries.ofMinimum(1500), "dari 1.500 pendaftaran"],
    [
      "a cancelled last branch",
      page.decision.lastBranchCanceled,
      "Cabang dibatalkan. Semua cabang sudah dibatalkan, jadi lomba ikut dibatalkan.",
    ],
    ["skipped drafts", page.results.skipped(2), "2 draf tanpa hasil dilewati."],
    ["the unpublish question", publish.unpublishDialog.title, "Tarik publikasi lomba?"],
    [
      "a turned-down draft",
      publish.turnedDownNote("Pedoman.", "Catatan."),
      "Belum dapat tayang. Pedoman: Pedoman. Catatan staf: Catatan. Perbaiki draf, lalu kirim lagi di langkah Tinjau dan terbitkan.",
    ],
    ["the staff deadline", publish.staffDecidesBy, "Staf memutuskan paling lambat"],
    ["a competition shown again", publish.shownAgain, "Lomba tampil lagi di daftar."],
    [
      "results that wait",
      publish.resultsWaitUntil("2 Januari 2027 pukul 17.00"),
      "Semua hasil dapat diterbitkan sekaligus setelah acara berakhir pada 2 Januari 2027 pukul 17.00.",
    ],
    ["the start of registration", fields.competition.registrationStartAt, "Pendaftaran mulai"],
    ["the start of the event", fields.competition.eventStartAt, "Acara mulai"],
    ["a field of a branch", fields.ofBranch(2, "Audiens"), "Cabang 2: Audiens"],
    ["a group link", fields.groupLinks.removeName(3), "Hapus tautan grup 3"],
  ])("keeps %s", (_name, actual, expected) => {
    expect(actual).toBe(expected);
  });
});
