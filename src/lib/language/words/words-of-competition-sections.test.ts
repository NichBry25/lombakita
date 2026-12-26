import { describe, expect, it } from "vitest";
import { BRANCH_EDITOR_WORDS } from "./branch-editor-words";
import { COMPETITION_SECTION_WORDS } from "./competition-section-words";
import { REPOST_REFUSAL_WORDS } from "./repost-refusal-words";
import { TIMELINE_EDITOR_WORDS } from "./timeline-editor-words";

const branch = BRANCH_EDITOR_WORDS.id;
const timeline = TIMELINE_EDITOR_WORDS.id;
const section = COMPETITION_SECTION_WORDS.id;
const repost = REPOST_REFUSAL_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    [branch.hint, "Satu cabang untuk setiap lomba yang diikuti peserta."],
    [branch.addBranchName, "Tambah cabang lomba"],
    [branch.addFeePeriodName, "Tambah gelombang"],
    [branch.deleteFeePeriodName(2), "Hapus gelombang 2"],
    [branch.untilRegistrationCloses, "sampai pendaftaran ditutup"],
    [branch.feeSaveFallback, "Biaya pendaftaran gagal disimpan. Coba lagi."],
    [timeline.registrationClosePoint, "Pendaftaran tutup"],
    [timeline.suggestedStage.beforeEvent, "Babak penyisihan"],
    [timeline.addStageName, "Tambah tahapan"],
    [timeline.deleteStageName(3), "Hapus tahapan 3"],
    [section.prizes.empty, "Belum ada hadiah."],
    [section.rounds.loadFailed, "Gagal memuat tahapan."],
    [section.topics.searchPlaceholder, "Cari topik"],
    [section.audience.noteLabel, "Catatan kelayakan"],
    [section.contacts.tooMany, "Maksimal 10 kontak panitia."],
    [section.documents.scopeName(1), "Diminta dari (dokumen 1)"],
    [section.images.count(3, 10), "3 dari 10 gambar"],
    [repost.requiredField, "Wajib diisi."],
    [repost.refusals.repost_not_found, "Repost tidak ditemukan."],
    [
      repost.waitMessage(repost.waitOpenings.rate_limited, repost.waitMinutes(5)),
      "Terlalu banyak permintaan. Coba lagi dalam 5 menit.",
    ],
  ])("keeps %j as the site writes it", (word, text) => {
    expect(word).toBe(text);
  });
});
