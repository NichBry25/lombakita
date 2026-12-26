import { describe, expect, it } from "vitest";
import { AVATAR_FRAME, BANNER_FRAME } from "@/lib/media/image-frames";
import { IMAGE_UPLOAD_WORDS } from "./image-upload-words";
import { PROFILE_COLLECTION_WORDS } from "./profile-collection-words";
import { PROFILE_EDIT_WORDS } from "./profile-edit-words";
import { PROFILE_FILE_WORDS } from "./profile-file-words";

const edit = PROFILE_EDIT_WORDS.id;
const collections = PROFILE_COLLECTION_WORDS.id;
const files = PROFILE_FILE_WORDS.id;
const images = IMAGE_UPLOAD_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    [
      "the line under the page title",
      edit.pageSubLine,
      "Perbarui identitas publik dan detail peran Anda. Bidang yang terkunci membutuhkan verifikasi peran terkait.",
    ],
    ["the address heading", edit.addressHeading, "Alamat profil publik"],
    ["the note of a change", edit.unsavedNote, "Belum disimpan"],
    [
      "the hint of the private details",
      edit.privateDetails.hint,
      "Data ini tidak pernah tampil di profil publik Anda.",
    ],
    ["a saved private card", edit.privateDetails.savedToast, "Data pribadi berhasil disimpan."],
    [
      "the body of the delete pop-up",
      collections.removeBody("Juara"),
      "“Juara” akan dihapus dari profil Anda.",
    ],
    [
      "the question about an experience",
      collections.experience.removeQuestion,
      "Hapus pengalaman ini?",
    ],
    [
      "the handle of a skill",
      collections.skill.handleName("SQL", 2),
      "Pindahkan SQL, urutan 2. Tekan panah atas atau bawah.",
    ],
    [
      "the replacing of a certificate file",
      collections.certification.replaceFileName,
      "Unggah berkas pengganti",
    ],
    ["the start year", collections.education.startYearLabel, "Tahun mulai"],
    ["the avatar hint", files.media.avatarHint, "JPG, PNG, atau WebP · maks 5 MB"],
    [
      "the banner hint",
      files.media.bannerHint(BANNER_FRAME),
      "JPG, PNG, atau WebP · maks 8 MB · dipotong ke 1584×396",
    ],
    [
      "the banner hint of another frame",
      files.media.bannerHint(AVATAR_FRAME),
      `JPG, PNG, atau WebP · maks 8 MB · dipotong ke ${AVATAR_FRAME.outputWidth}×${AVATAR_FRAME.outputHeight}`,
    ],
    [
      "the replacing of a resume",
      files.resume.replaceBody("lama.pdf", "baru.pdf"),
      "lama.pdf akan diganti dengan baru.pdf. Resume lama tidak bisa dikembalikan.",
    ],
    ["the resume file rule", files.resume.fileRule, "PDF atau .docx · maks 10 MB"],
    ["the CV reading note", files.cvReading.pending, "Membaca CV..."],
    ["the section of skills", files.cvReading.skillsSection(3), "Keahlian (3)"],
    ["the crop area", images.cropAreaName, "Area pemotongan gambar"],
    [
      "the crop hint",
      images.cropHint,
      "Seret gambar atau pakai tombol panah untuk mengatur posisi. Hanya bagian di dalam bingkai yang akan disimpan.",
    ],
    ["the zoom", images.zoomLabel, "Perbesar"],
    [
      "the refusal of another owner",
      images.refusals.forbidden,
      "Hanya pemilik institusi yang dapat mengubah gambar institusi.",
    ],
  ])("keeps %s as it was", (_case, sentence, expected) => {
    expect(sentence).toBe(expected);
  });
});

describe("the sentence of an import over an open form", () => {
  it.each([
    [
      "Indonesian",
      files.cvReading.formStillOpen,
      "Simpan atau tutup isian yang sedang terbuka dulu, supaya isinya tidak hilang.",
    ],
    [
      "English",
      PROFILE_FILE_WORDS.en.cvReading.formStillOpen,
      "Save or close the form that is still open first, so nothing you typed is lost.",
    ],
  ])("is written in %s", (_language, sentence, expected) => {
    expect(sentence).toBe(expected);
  });
});
