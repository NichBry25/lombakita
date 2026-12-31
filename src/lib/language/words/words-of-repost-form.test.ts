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
      "the link or how to register hint",
      words.branches.linkOrInstructionsHint,
      "Sebelum tayang, setiap cabang perlu tautan pendaftaran atau cara/ketentuan mendaftar.",
    ],
    [
      "the how to register hint",
      words.branches.instructionsHint,
      'Tulis syarat sebelum mendaftar dan cara lain untuk mendaftar. Contoh: follow akun penyelenggara, lalu beri komentar "Ikut" di postingan ini.',
    ],
    ["the guidebooks heading", words.guidebooks.heading, "Dokumen lomba"],
    [
      "the guidebooks hint",
      words.guidebooks.hint,
      "Berlaku untuk seluruh lomba, misalnya buku panduan, poster A3 atau twibbon. Beri nama setiap dokumen jika ada lebih dari satu, misalnya nama cabangnya.",
    ],
    ["the guidebook limit", words.guidebooks.limit(10), "Paling banyak 10 dokumen lomba"],
    ["the guidebook name label", words.guidebooks.nameLabel, "Nama"],
    ["the guidebook name placeholder", words.guidebooks.namePlaceholder, "Dokumen lomba"],
    ["the guidebook link label", words.guidebooks.linkLabel, "Tautan"],
    ["the guidebook link action", words.guidebooks.addLink, "Tautan"],
    ["the guidebook upload action", words.guidebooks.uploadFile, "Berkas"],
    [
      "a numbered guidebook view name",
      words.guidebooks.numberedViewName(2),
      "Lihat berkas dokumen lomba 2",
    ],
    ["a guidebook removal name", words.guidebooks.removeName(2), "Hapus dokumen lomba 2"],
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
    ["the guidebook file rules", words.guidebooks.rules, "PDF atau DOCX, maksimal 10 MB."],
    ["the guidebook view name", words.guidebooks.viewName, "Lihat berkas dokumen lomba"],
    ["the guidebook delete name", words.guidebooks.deleteName, "Hapus berkas dokumen lomba"],
    ["the guidebook upload date", words.guidebooks.uploadedLead, "Diunggah"],
    [
      "the failed guidebook upload",
      words.guidebooks.uploadFailed,
      "Dokumen lomba gagal diunggah. Coba lagi.",
    ],
    [
      "the guidebook file that was not kept",
      words.guidebooks.notKept("panduan.pdf", 10),
      "Berkas panduan.pdf tidak tersimpan karena sudah ada 10 dokumen lomba. Hapus salah satu, lalu unggah lagi.",
    ],
  ])("keeps %s", (_name, actual, present) => {
    expect(actual).toBe(present);
  });
});
