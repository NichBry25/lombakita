import { describe, expect, it } from "vitest";
import { INSTITUTION_VERIFICATION_WORDS } from "./institution-verification-words";
import { VERIFICATION_REFUSAL_WORDS } from "./verification-refusal-words";

describe("the Indonesian side", () => {
  it("of the verification page", () => {
    const words = INSTITUTION_VERIFICATION_WORDS.id;

    expect(words.title).toBe("Centang terverifikasi");
    expect(words.guideLinkName).toBe("Cara mendapatkan centang");
    expect(words.suspendedTitle).toBe("Institusi ditangguhkan");
    expect(words.email.noOrganizationEmail).toBe(
      "Konfirmasi email organisasi Anda dulu di Dasbor penyelenggara.",
    );
    expect(words.email.addresses("kampus.example", "situs.example")).toBe(
      "Email organisasi Anda: kampus.example. Situs web: situs.example.",
    );
    expect(words.social.sendButton).toBe("Kirim untuk diperiksa");
    expect(words.documents.pickName("KTP")).toBe("Unggah berkas KTP");
    expect(words.documents.otherDocument).toBe("Dokumen lainnya");
    expect(words.documents.uploadFailed("NPWP, NIB")).toBe(
      "Pengajuan dibuat, tetapi dokumen berikut gagal diunggah: NPWP, NIB. Hubungi dukungan Lombakita.",
    );
    expect(words.history.columns.target).toBe("Tipe tujuan");
    expect(words.acknowledgeButton).toBe("Mengerti");
  });

  it("of the refusals and the names of documents", () => {
    const words = VERIFICATION_REFUSAL_WORDS.id;

    expect(words.fallback).toBe("Pengajuan gagal dikirim. Coba lagi.");
    expect(words.refusals.institution_already_verified).toBe("Institusi ini sudah terverifikasi.");
    expect(words.refusals.institution_tick_no_website).toBe("Isi situs web resmi institusi dulu.");
    expect(words.thisWorkspaceSubject).toBe("Centang institusi ini");
    expect(words.otherWorkspaceSubject).toBe("Centang institusi lain milik Anda");
    expect(words.closureRemedy).toBe(", jadi centang hanya bisa didapat lagi lewat dokumen.");
    expect(words.personalClosureRemedy).toBe(
      ". Hubungi staf Lombakita lewat halaman kontak untuk memulihkannya.",
    );
    expect(words.documentNames.akta_pendirian).toBe("Akta pendirian");
    expect(words.documentNames.ktm).toBe("KTM (Kartu Tanda Mahasiswa)");
  });
});
