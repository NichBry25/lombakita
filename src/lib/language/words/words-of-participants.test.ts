import { describe, expect, it } from "vitest";
import { ORGANIZER_DOCUMENT_WORDS } from "./organizer-document-words";
import { PARTICIPANT_LIST_WORDS } from "./participant-list-words";
import { PARTICIPANT_REMOVAL_WORDS } from "./participant-removal-words";
import { RESULT_FORM_WORDS } from "./result-form-words";

describe("the Indonesian side", () => {
  it("keeps twenty strings of the participant pages as they were", () => {
    const list = PARTICIPANT_LIST_WORDS.id;
    const documents = ORGANIZER_DOCUMENT_WORDS.id;
    const results = RESULT_FORM_WORDS.id;
    const removal = PARTICIPANT_REMOVAL_WORDS.id;

    expect([
      list.heading("Lomba Puisi"),
      list.branchSubLine("Fisika", "Lomba Puisi"),
      list.registrationStatuses.removed,
      list.unmetDocuments.beforeStart,
      list.teamMembers.captainSuffix,
      list.exports.withheld,
    ]).toEqual([
      "Peserta Lomba Puisi",
      "Cabang Fisika di Lomba Puisi. Tinjau pendaftaran, karya, dan hasil.",
      "Dihapus",
      "Hapus peserta yang belum memenuhi dokumen sebelum acara dimulai.",
      " (Kapten)",
      "Ekspor data tidak tersedia selama institusi ditangguhkan.",
    ]);
    expect([
      documents.askingPaused,
      documents.batch.sentAndSkipped(2, 1),
      documents.batch.firstSelected(2, 5),
      documents.panel.withdrawName("Kartu pelajar"),
      documents.withdrawDialog.body("Kartu pelajar"),
    ]).toEqual([
      "Pendaftaran sudah ditutup, jadi dokumen baru tidak dapat diminta sampai acara dimulai. Peserta tetap dapat mengunggah dokumen yang sudah diminta sebelumnya.",
      "2 permintaan terkirim, 1 dilewati.",
      "2 peserta pertama dipilih dari 5. Kirim batch ini, lalu ulangi untuk sisanya.",
      "Tarik Permintaan Kartu pelajar",
      'Permintaan "Kartu pelajar" akan ditarik. Peserta tidak perlu lagi mengunggah dokumen.',
    ]);
    expect([
      results.result.unpublished,
      results.result.memberCount(3),
      results.review.activeMemberCount(1),
      results.submission.versionUploadedLead(2),
    ]).toEqual([
      "Publikasi dibatalkan. Hasil kembali ke draf.",
      "(3 anggota)",
      "(1 anggota aktif)",
      "Versi 2 · Diunggah",
    ]);
    expect([
      removal.explanation("Rina"),
      removal.cardIntro,
      removal.switchedToTeam,
      removal.teamWarning,
      removal.undoDialog.body,
    ]).toEqual([
      "Rina dihapus dari lomba ini dan diberi tahu beserta alasannya. Orang ini tidak dapat mendaftar lagi.",
      "Peserta diberi tahu beserta alasan Anda dan tidak dapat mendaftar lagi. Anda dapat membatalkan penghapusan dalam 24 jam, selama pendaftaran belum ditutup.",
      "Tombol di bawah sekarang berbunyi Hapus seluruh tim. Tekan sekali lagi untuk menghapus seluruh tim.",
      "Tim ini dibatalkan seluruhnya bila Anda memilih Seluruh tim.",
      "Peserta kembali ke lomba ini dan diberi tahu. Seluruh tim kembali bila tim ikut dihapus.",
    ]);
  });
});
