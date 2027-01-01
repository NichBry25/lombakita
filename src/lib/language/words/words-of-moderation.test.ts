import { describe, expect, it } from "vitest";
import { MODERATION_WORDS } from "./moderation-words";
import { ROLE_LABEL_WORDS } from "./role-label-words";

describe("the Indonesian side", () => {
  it("of the page and the searches", () => {
    const words = MODERATION_WORDS.id;

    expect(words.page.title).toBe("Moderasi & dukungan");
    expect(words.userSearch.fallback).toBe("Pencarian pengguna gagal. Coba lagi.");
    expect(words.institutionSearch.fieldName).toBe("Cari institusi berdasarkan slug atau nama");
    expect(words.institutionSearch.ownerLine("Sari", "sari@contoh.test")).toBe(
      "Pemilik: Sari (sari@contoh.test)",
    );
    expect(words.competitionSearch.removalsHeading).toBe("Penghapusan peserta");
  });

  it("of the status, the notes and the refusals", () => {
    const words = MODERATION_WORDS.id;

    expect(words.suspension.reasonLine(words.suspension.noReason)).toBe(
      "Alasan penangguhan: tanpa alasan",
    );
    expect(words.userActions.unsuspend.reasonFieldName).toBe("Alasan Cabut penangguhan");
    expect(words.institutionActions.reinstate.done).toBe("Institusi dipulihkan.");
    expect(words.notes.newPlaceholder).toBe("Tambah catatan…");
    expect(words.refusals.operator_actor_suspended).toBe(
      "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    );
    expect(words.refusals.account_deactivated).toBe(
      "Data akun ini sudah dihapus. Tindakan ini tidak tersedia.",
    );
  });

  it("of the actions on an account", () => {
    const words = MODERATION_WORDS.id;

    expect(words.levelRaise.title).toBe("Naikkan tingkat rekruter?");
    expect(words.levelRaise.dismissButton).toBe("Batal");
    expect(words.trustRemoval.title("bela")).toBe("Cabut status tepercaya @bela?");
    expect(words.deidentify.title("@bela")).toBe("Hapus data akun @bela?");
    expect(words.deidentify.done(1)).toBe("Data akun dihapus. 1 berkas dihapus.");
    expect(words.deidentify.confirmUsernameLabel).toBe(
      "Ketik nama pengguna akun untuk konfirmasi:",
    );
    expect(words.deidentify.refusals.deidentify_storage_failed).toBe(
      "Sebagian berkas gagal dihapus. Jalankan lagi untuk menyelesaikan.",
    );
  });

  it("of the account roles", () => {
    expect(ROLE_LABEL_WORDS.id.app.candidate).toBe("Kandidat");
    expect(ROLE_LABEL_WORDS.id.app.reviewer_or_judge).toBe("Peninjau / juri");
  });
});

describe("the effect of a suspension on participants", () => {
  it.each([
    [
      "id",
      "Semua lomba institusi ini yang masih berjalan ikut dibekukan. Peserta disarankan untuk tidak transfer terlebih dahulu.",
    ],
    [
      "en",
      "All running competitions of this institution are frozen too. Participants are advised not to transfer yet.",
    ],
  ] as const)("says they are advised not to transfer in %s", (language, sentence) => {
    expect(MODERATION_WORDS[language].institutionActions.suspend.effectLine).toBe(sentence);
  });
});
