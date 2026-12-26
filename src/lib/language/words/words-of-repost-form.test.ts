import { describe, expect, it } from "vitest";
import { REPOST_FORM_WORDS } from "./repost-form-words";
import { UI_WORDS } from "./ui-words";

const words = REPOST_FORM_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the new heading", words.page.newTitle, "Repost baru"],
    ["the untitled heading", words.page.untitledTitle, "Repost tanpa judul"],
    ["the back to the list", words.page.backToList, "Kembali ke daftar repost"],
    ["the back to the chooser", words.page.backToAddCompetition, "Kembali ke Tambah lomba"],
    [
      "the taken-down notice",
      words.page.takenDownNotice,
      "Repost ini sudah diturunkan dan tidak bisa diubah.",
    ],
    ["the own account", words.form.postAsOwnAccount, "Akun saya (nama tidak ditampilkan)"],
    ["the failed save", words.form.saveFailed, "Gagal menyimpan repost. Coba lagi."],
    ["the failed publish", words.form.publishFailed, "Gagal menayangkan repost. Coba lagi."],
    ["the delete button", words.form.deleteDraftButton, "Hapus Draf"],
    ["the publishing wait", words.form.publishing, "Menayangkan repost"],
    ["the takedown title", words.takedownDialog.title, "Turunkan repost ini?"],
    [
      "the freed links",
      words.takedownDialog.linksHelp,
      "Tautan repost ini langsung bebas dipakai lagi, kecuali repost ini sudah diklaim atau ada permintaan penurunan yang masih menunggu.",
    ],
    [
      "the delete body",
      words.deleteDialog.body,
      "Draf ini dihapus dan tautannya bebas dipakai lagi.",
    ],
    [
      "the claim lock",
      words.fields.lockedByClaim,
      "Kolom ini terkunci selama ada klaim atas info lomba ini.",
    ],
    [
      "the contacts hint",
      words.fields.contactsHint(10),
      "Orang yang bisa dihubungi, sebanyak-banyaknya 10.",
    ],
    ["a contact name", words.fields.contactLabels.name(2), "Nama kontak 2"],
    ["the removal title", words.branches.removeDialog.title(2), "Hapus cabang 2?"],
    ["the only schedule row", words.branches.onlyScheduleRow, "Jadwal"],
    ["the form loading name", UI_WORDS.id.loadingNames.repostForm, "Memuat formulir repost"],
    ["the repost loading name", UI_WORDS.id.loadingNames.repost, "Memuat repost"],
    ["the competition loading name", UI_WORDS.id.loadingNames.organizerCompetition, "Memuat lomba"],
  ])("keeps %s", (_name, actual, present) => {
    expect(actual).toBe(present);
  });
});
