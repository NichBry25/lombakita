import { describe, expect, it } from "vitest";
import { AUDIT_LOG_WORDS } from "./audit-log-words";
import { INSTITUTION_MEMBERS_WORDS } from "./institution-members-words";
import { INSTITUTION_SETTINGS_WORDS } from "./institution-settings-words";

describe("the Indonesian side", () => {
  it("of the settings and the pictures", () => {
    const words = INSTITUTION_SETTINGS_WORDS.id;

    expect(words.title).toBe("Pengaturan institusi");
    expect(words.identityHeading).toBe("Identitas institusi");
    expect(words.nameLabel).toBe("Nama institusi");
    expect(words.aboutHelp).toBe("Deskripsi singkat organisasi Anda (maksimal 2000 karakter).");
    expect(words.tickRemoval.title).toBe("Centang akan dicabut");
    expect(words.tickRemoval.renameBody).toBe(
      "Nama baru berbeda dari nama yang sudah diperiksa, jadi institusi ini kehilangan centangnya. Selama itu, lomba berbayar baru tidak dapat diterbitkan dan peserta lomba berbayar yang sedang berjalan tidak dapat membayar.",
    );
    expect(words.cover.hint({ aspectRatio: 4, outputWidth: 1584, outputHeight: 396 })).toBe(
      "JPG, PNG, atau WebP · maks 8 MB · dipotong ke 1584×396",
    );
  });

  it("of the members and their invitations", () => {
    const words = INSTITUTION_MEMBERS_WORDS.id;

    expect(words.accessListName).toBe("Daftar akses institusi");
    expect(words.selfMarker).toBe(" (Anda)");
    expect(words.connectedApp("Claude")).toBe("Claude terhubung");
    expect(words.connectedAppsNote).toBe(
      "Aplikasi yang terhubung dapat membaca lomba institusi ini dan nama pesertanya, dan dengan izin orangnya juga membuat dan mengubah draf, selama orangnya menjadi pemilik atau staf di sini.",
    );
    expect(words.membersFailedTitle).toBe("Daftar anggota belum dapat dimuat");
    expect(words.membersFailedDescription).toBe("Muat ulang untuk mencoba lagi.");
    expect(words.membersReloadButton).toBe("Muat ulang");
    expect(words.makeRole("pemilik")).toBe("Jadikan pemilik");
    expect(words.removeDialog.body("Dina")).toBe(
      "Dina akan dihapus dari institusi. Tindakan ini tidak dapat dibatalkan.",
    );
    expect(words.cancelDialog.body).toBe(
      "Undangan ini tidak berlaku lagi. Anda bisa mengirim undangan baru kapan saja.",
    );
    expect(words.refusals.member_holds_competition_place).toBe(
      "Anggota ini masih terdaftar di lomba lembaga ini yang belum selesai, jadi belum dapat dijadikan pemilik atau staf.",
    );
    expect(words.fallbacks.cancel).toBe("Undangan gagal dibatalkan. Coba lagi.");
  });

  it("of the audit log", () => {
    const words = AUDIT_LOG_WORDS.id;

    expect(words.title).toBe("Log audit");
    expect(words.eventNames["member.role_changed"]).toBe("Peran anggota diubah");
    expect(words.roleChange("Staf", "Pemilik")).toBe("Staf menjadi Pemilik");
    expect(words.history("Seed Academy")).toBe(
      "Riwayat perubahan penting untuk Seed Academy, diurutkan dari yang terbaru.",
    );
    expect(words.entryCount(1)).toBe("1 entri tercatat");
    expect(words.matchCount(7)).toBe("7 entri cocok");
  });
});
