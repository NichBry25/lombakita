import { describe, expect, it } from "vitest";
import { REPOST_VALUE_WORDS } from "./repost-value-words";

const words = REPOST_VALUE_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the contact phone", words.fixed.contact_phone_not_valid, "Nomor telepon kontak tidak valid."],
    ["the platform name", words.fixed.platform_name_missing, "Isi nama platform lainnya."],
    [
      "the fee period without an end",
      words.fixed.wave_end_date_missing,
      "Hanya gelombang terakhir yang boleh tanpa tanggal akhir.",
    ],
    ["the missing fee", words.fixed.fee_missing, "Isi minimal satu biaya."],
    [
      "the audience and not stated",
      words.fixed.audience_and_not_stated,
      "Pilih audiens atau Tidak disebut, bukan keduanya.",
    ],
    [
      "the taken title",
      words.fixed.title_address_taken,
      "Judul ini sudah dipakai. Ubah judul lalu coba lagi.",
    ],
    [
      "the early award",
      words.fixed.awards_before_close,
      "Penganugerahan harus pada atau setelah pendaftaran ditutup.",
    ],
    [
      "the social media link",
      words.fixed.website_social_media,
      "Tautan media sosial tidak bisa dibaca di sini. Pakai tautan situs lomba.",
    ],
    [
      "the fixed poster",
      words.fixed.post_as_fixed,
      "Posting sebagai tidak bisa diubah setelah repost tayang.",
    ],
    [
      "the staff field",
      words.fixed.field_staff_only,
      "Kolom ini hanya bisa diubah oleh tim Lombakita.",
    ],
    [
      "the old image",
      words.fixed.image_upload_expired,
      "Gambar ini sudah terlalu lama diunggah. Unggah gambarnya lagi.",
    ],
    ["the proof", words.fixed.proof_type_missing, "Pilih cara bukti."],
    [
      "the closed request",
      words.fixed.takedown_only_dismiss,
      "Repost ini sudah diturunkan. Permintaan ini hanya bisa ditolak.",
    ],
    [
      "a web link",
      words.named.not_a_web_link("Tautan pendaftaran"),
      "Tautan pendaftaran harus diawali http:// atau https://.",
    ],
    [
      "a team size",
      words.named.min_members_above_max("Anggota tim minimum"),
      "Anggota tim minimum tidak boleh melebihi anggota tim maksimum.",
    ],
    [
      "a long text",
      words.limited.too_long("Akun sumber", 200),
      "Akun sumber terlalu panjang. Maksimal 200 karakter.",
    ],
    [
      "a character limit",
      words.limited.over_character_limit("Judul", 200),
      "Judul maksimal 200 karakter.",
    ],
    ["the contact limit", words.limited.too_many_contacts("Kontak", 10), "Maksimal 10 kontak."],
    [
      "the branch limit",
      words.limited.too_many_branches("categories", 20),
      "Maksimal 20 cabang lomba.",
    ],
    ["the name of the post text", words.fieldNames.caption, "Teks postingan"],
  ])("keeps %s", (_name, actual, present) => {
    expect(actual).toBe(present);
  });
});
