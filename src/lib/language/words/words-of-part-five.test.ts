import { describe, expect, it } from "vitest";
import { COMPETITION_GUIDELINE_WORDS } from "./competition-guideline-words";
import { INFO_PAGE_WORDS } from "./info-page-words";

const { contact, addCompetition, suspended } = INFO_PAGE_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the contact heading", contact.heading, "Kontak"],
    ["the words before the support email", contact.beforeSupportEmail, "Gunakan email "],
    [
      "the words after the support email",
      contact.afterSupportEmail,
      " untuk pertanyaan, keluhan, atau sengketa terkait layanan.",
    ],
    [
      "the heading of what organizers handle",
      contact.organizerMattersHeading,
      "Hal yang diurus penyelenggara lomba",
    ],
    [
      "what organizers handle",
      contact.organizerMatters,
      "Biaya pendaftaran ditetapkan dan diterima langsung oleh institusi penyelenggara lomba, bukan oleh Lombakita. Pertanyaan tentang jumlah biaya, verifikasi bukti transfer, jadwal, penilaian, dan hasil lomba dijawab oleh penyelenggara lomba yang bersangkutan.",
    ],
    [
      "what to contact Lombakita for",
      contact.contactUsMatters,
      "Hubungi kami untuk hal yang berkaitan dengan akun, penangguhan akun, data pribadi Anda, atau jika penyelenggara lomba tidak dapat dihubungi.",
    ],
    ["the contact back button", contact.backButton, "Kembali"],
    ["the add page title", addCompetition.title, "Mau menambahkan lomba?"],
    ["the repost heading", addCompetition.repostHeading, "Repost"],
    [
      "the repost line",
      addCompetition.repostLine,
      "Anda bagikan info lomba dari luar. Pendaftaran tetap di situs penyelenggara.",
    ],
    ["the own reposts link", addCompetition.ownRepostsLink, "Lihat repost saya"],
    ["the manage heading", addCompetition.manageHeading, "Buat dan Kelola"],
    [
      "the manage line",
      addCompetition.manageLine,
      "Pendaftaran, tim dan pembayaran berjalan di Lombakita.",
    ],
    ["the suspended heading", suspended.heading, "Akun Anda ditangguhkan"],
    ["the support heading", suspended.supportHeading, "Hubungi dukungan"],
    [
      "the support lead",
      suspended.supportLead,
      "Jika Anda merasa penangguhan ini keliru atau ingin mengajukan banding, hubungi tim dukungan Lombakita melalui email berikut:",
    ],
    ["the appeal heading", suspended.appealHeading, "Cara mengajukan banding"],
    [
      "the step to send an email",
      suspended.sendEmailStep,
      "1. Kirim email ke alamat dukungan di atas dari alamat email akun Anda.",
    ],
    [
      "the step to explain the objection",
      suspended.explainObjectionStep,
      "2. Tuliskan nama akun dan jelaskan secara singkat keberatan Anda.",
    ],
    [
      "the step to await the review",
      suspended.awaitReviewStep,
      "3. Tim Lombakita akan meninjau permintaan banding Anda dan membalas melalui email.",
    ],
    ["the suspended back button", suspended.backButton, "Kembali"],
    [
      "the intro of the guidelines",
      COMPETITION_GUIDELINE_WORDS.id.intro,
      "Setiap lomba yang tayang di Lombakita harus memenuhi pedoman berikut. Staf memakai pedoman ini saat memeriksa lomba pertama penyelenggara dan saat menindaklanjuti laporan.",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
