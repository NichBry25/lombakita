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
    [
      "the organizer need",
      words.fields.organizerNeededHelp,
      "Isi nama atau akun penyelenggara sebelum menayangkan.",
    ],
    [
      "the link or guidebook hint",
      words.branches.linkOrGuidebookHint,
      "Setiap cabang perlu tautan pendaftaran atau buku panduan sebelum tayang.",
    ],
    ["the guidebook row", words.branches.guidebookRow, "Buku panduan"],
    ["the place row", words.branches.placeRow, "Tempat"],
    [
      "the empty topics line",
      words.branches.topicsEmpty,
      "Topik masih kosong dan akan tercatat sebagai Tidak disebut.",
    ],
    ["the prize limit", words.branches.prizeLimit(10), "Paling banyak 10 baris hadiah"],
    ["a prize name", words.branches.prizeName(2), "Nama hadiah 2"],
    ["a prize text", words.branches.prizeText(2), "Hadiah 2"],
    ["the form loading name", UI_WORDS.id.loadingNames.repostForm, "Memuat formulir repost"],
    ["the repost loading name", UI_WORDS.id.loadingNames.repost, "Memuat repost"],
    ["the competition loading name", UI_WORDS.id.loadingNames.organizerCompetition, "Memuat lomba"],
    [
      "the guidebook upload name",
      words.branches.guidebookFile.uploadName,
      "Unggah berkas buku panduan",
    ],
    [
      "the guidebook file rules",
      words.branches.guidebookFile.rules,
      "Berkas opsional. PDF atau DOCX, maksimal 10 MB.",
    ],
    ["the guidebook view name", words.branches.guidebookFile.viewName, "Lihat berkas buku panduan"],
    [
      "the guidebook delete name",
      words.branches.guidebookFile.deleteName,
      "Hapus berkas buku panduan",
    ],
    ["the guidebook upload date", words.branches.guidebookFile.uploadedLead, "Diunggah"],
    [
      "the failed guidebook upload",
      words.branches.guidebookFile.uploadFailed,
      "Buku panduan gagal diunggah. Coba lagi.",
    ],
    [
      "the guidebook file that was not kept",
      words.branches.guidebookFile.notKept("panduan.pdf"),
      "Berkas panduan.pdf tidak tersimpan karena cabangnya sudah berubah. Unggah lagi di cabang yang benar.",
    ],
  ])("keeps %s", (_name, actual, present) => {
    expect(actual).toBe(present);
  });
});
