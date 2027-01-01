import { describe, expect, it } from "vitest";
import { toRefusal } from "./repost-form-refusal";

const refusedWith = (
  code: string,
  details: Record<string, unknown> = {},
  headers: Record<string, string> = {},
  message = "Kalimat dari server.",
): Response =>
  new Response(JSON.stringify({ error: { code, message, details } }), {
    status: 400,
    headers,
  });

describe("every refusal in both languages", () => {
  it.each([
    [
      "forbidden",
      "Anda tidak punya akses untuk mengubah repost ini.",
      "You do not have access to change this repost.",
    ],
    ["repost_not_found", "Repost tidak ditemukan.", "Repost not found."],
    [
      "repost_page_outdated",
      "Halaman ini sudah berubah. Muat ulang halaman lalu coba lagi.",
      "This page has changed. Reload the page, then try again.",
    ],
    [
      "repost_storage_unavailable",
      "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      "File upload is not available right now. Try again later.",
    ],
    [
      "repost_already_taken_down",
      "Repost ini sudah diturunkan.",
      "This repost has already been taken down.",
    ],
    [
      "repost_email_not_confirmed",
      "Konfirmasi email Anda dulu sebelum melanjutkan.",
      "Confirm your email first before you continue.",
    ],
    [
      "host_trust_removed",
      "Akun ini tidak bisa menambahkan lomba.",
      "This account cannot add competitions.",
    ],
    [
      "competition_organizer_contact_missing",
      "Tambahkan minimal satu kontak panitia sebelum menyimpan.",
      "Add at least one committee contact before you save.",
    ],
    [
      "repost_guidebook_file_not_found",
      "Berkas dokumen lomba tidak ditemukan pada repost ini.",
      "The competition document file was not found on this repost.",
    ],
    [
      "repost_reading_unavailable",
      "Pembacaan postingan sedang tidak tersedia. Isi kolomnya secara manual.",
      "Reading the post is not available right now. Fill in the fields manually.",
    ],
    [
      "repost_reading_rate_limited",
      "Pembacaan postingan sudah terlalu sering. Coba lagi nanti.",
      "The automatic reading has been used too many times. Try again later.",
    ],
    [
      "repost_reading_nothing_to_read",
      "Tidak ada yang bisa dibaca. Tempel keterangan, unggah dokumen lomba, atau tambahkan gambar poster.",
      "There is nothing to read. Paste the caption, upload a competition document or add a poster image.",
    ],
    [
      "repost_reading_refused",
      "Isi postingan ini tidak bisa dibaca otomatis. Isi kolomnya secara manual.",
      "The content of this post cannot be read automatically. Fill in the fields manually.",
    ],
    [
      "repost_reading_cut_short",
      "Pembacaan berhenti sebelum selesai. Coba lagi atau isi kolomnya secara manual.",
      "The reading stopped before it finished. Try again or fill in the fields manually.",
    ],
    [
      "repost_reading_failed",
      "Pembacaan postingan gagal. Coba lagi atau isi kolomnya secara manual.",
      "Could not read the post. Try again or fill in the fields manually.",
    ],
    [
      "repost_reading_timeout",
      "Pembacaan postingan terlalu lama. Coba lagi atau isi kolomnya secara manual.",
      "Reading the post took too long. Try again or fill in the fields manually.",
    ],
    [
      "operator_actor_not_found",
      "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
      "Your account was not found. Sign in again to continue.",
    ],
    [
      "operator_actor_not_platform_ops",
      "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
      "Your account no longer has the role that this action needs.",
    ],
    [
      "operator_actor_suspended",
      "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
      "Your account is suspended by Lombakita staff.",
    ],
  ])("writes %s", async (code, indonesian, english) => {
    const inIndonesian = await toRefusal(refusedWith(code), "fallback", "id");
    const inEnglish = await toRefusal(refusedWith(code), "fallback", "en");

    expect(inIndonesian.message).toBe(indonesian);
    expect(inEnglish.message).toBe(english);
  });

  it("writes repost_invalid_value without a reason as a general sentence in English", async () => {
    const response = () => refusedWith("repost_invalid_value");

    const inIndonesian = await toRefusal(response(), "fallback", "id");
    const inEnglish = await toRefusal(response(), "fallback", "en");

    expect(inIndonesian.message).toBe("Kalimat dari server.");
    expect(inEnglish.message).toBe("One of the values is not valid.");
  });
});

describe("a refusal that names fields", () => {
  const fields = [
    "sourceAccount",
    "categories.0.audience",
    "categories.1.topics",
    "title",
    "description",
  ];
  const refusal = () =>
    refusedWith("repost_publish_incomplete", { fields }, {}, "Lengkapi isian yang wajib diisi.");

  it("names them in Indonesian under the server's sentence", async () => {
    const result = await toRefusal(refusal(), "fallback", "id", { cabangCount: 2 });

    expect(result.message).toBe(
      "Lengkapi isian yang wajib diisi: Akun penyelenggara, Cabang 1 · Audiens, Cabang 2 · Topik, dan 2 isian lain.",
    );
    expect(result.fieldErrors.title).toBe("Wajib diisi.");
  });

  it("names them in English under an English sentence", async () => {
    const result = await toRefusal(refusal(), "fallback", "en", { cabangCount: 2 });

    expect(result.message).toBe(
      "Fill in the required fields: Organizer account, Branch 1 · Audience, Branch 2 · Topics and 2 other fields.",
    );
    expect(result.fieldErrors.title).toBe("Required.");
  });

  it("says what a branch and an organizer still need, in both languages", async () => {
    const needed = ["organizerDisplayName", "categories.1.registrationUrl"];
    const response = () =>
      refusedWith(
        "repost_publish_incomplete",
        { fields: needed },
        {},
        "Lengkapi isian yang wajib diisi.",
      );

    const inIndonesian = await toRefusal(response(), "fallback", "id", { cabangCount: 2 });
    const inEnglish = await toRefusal(response(), "fallback", "en", { cabangCount: 2 });

    expect(inIndonesian.message).toBe(
      "Lengkapi isian yang wajib diisi: Nama penyelenggara dan Cabang 2 · Tautan pendaftaran.",
    );
    expect(inIndonesian.fieldErrors).toEqual({
      organizerDisplayName: "Isi nama atau akun penyelenggara.",
      "categories.1.registrationUrl": "Isi tautan pendaftaran atau cara/ketentuan mendaftar.",
    });
    expect(inEnglish.message).toBe(
      "Fill in the required fields: Organizer name and Branch 2 · Registration link.",
    );
    expect(inEnglish.fieldErrors).toEqual({
      organizerDisplayName: "Fill in the organizer name or account.",
      "categories.1.registrationUrl":
        "Fill in a registration link or registration steps and terms.",
    });
  });

  it("counts one field left over in the singular", async () => {
    const response = refusedWith("repost_publish_incomplete", { fields: fields.slice(0, 4) });

    const result = await toRefusal(response, "fallback", "en", { cabangCount: 1 });

    expect(result.message).toBe(
      "Fill in the required fields: Organizer account, Audience, Topics and 1 other field.",
    );
  });
});

describe("a refusal that names the time to wait", () => {
  it.each([
    [
      "rate_limited",
      "60",
      "Terlalu banyak permintaan. Coba lagi dalam 1 menit.",
      "Too many requests. Try again in 1 minute.",
    ],
    [
      "rate_limited",
      "300",
      "Terlalu banyak permintaan. Coba lagi dalam 5 menit.",
      "Too many requests. Try again in 5 minutes.",
    ],
    [
      "repost_reading_rate_limited",
      "3600",
      "Pembacaan postingan sudah terlalu sering. Coba lagi dalam 1 jam.",
      "The automatic reading has been used too many times. Try again in 1 hour.",
    ],
    [
      "repost_reading_rate_limited",
      "7200",
      "Pembacaan postingan sudah terlalu sering. Coba lagi dalam 2 jam.",
      "The automatic reading has been used too many times. Try again in 2 hours.",
    ],
  ])("writes %s after %s seconds", async (code, seconds, indonesian, english) => {
    const response = () => refusedWith(code, {}, { "Retry-After": seconds });

    const inIndonesian = await toRefusal(response(), "fallback", "id");
    const inEnglish = await toRefusal(response(), "fallback", "en");

    expect(inIndonesian.message).toBe(indonesian);
    expect(inEnglish.message).toBe(english);
  });
});

describe("a refusal that any route can send, on the repost form", () => {
  it("is said in the language it is handed", async () => {
    const refusal = await toRefusal(refusedWith("unauthenticated"), "Gagal.", "en", {
      cabangCount: 1,
    });

    expect(refusal.message).toBe("Your session has ended. Sign in again, then try again.");
  });
});
