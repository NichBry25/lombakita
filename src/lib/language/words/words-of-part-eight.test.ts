import { describe, expect, it } from "vitest";
import { PAGE_TITLE_WORDS } from "./page-title-words";

const words = PAGE_TITLE_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    [
      "the site description",
      words.siteDescription,
      "Temukan lomba, beasiswa, dan magang di Indonesia. Terbuka untuk pelajar, mahasiswa, lulusan baru, dan profesional.",
    ],
    ["the list title", words.competitionList.title, "Lomba · Lombakita"],
    [
      "the list description",
      words.competitionList.description,
      "Jelajahi lomba yang sedang dibuka di Indonesia. Saring berdasarkan topik, status, dan ukuran tim.",
    ],
    ["the guide title", words.guide.title, "Panduan · Lombakita"],
    [
      "the guide description",
      words.guide.description,
      "Cara kerja Lombakita untuk peserta dan penyelenggara: mendaftar lomba, menerbitkan lomba, status tepercaya, centang institusi, dan pedoman lomba.",
    ],
    ["the about title", words.about.title, "Tentang · Lombakita"],
    [
      "the about description",
      words.about.description,
      "Apa itu Lombakita, cara mendaftar lomba, dan biayanya.",
    ],
    ["the contact title", words.contact.title, "Kontak · Lombakita"],
    [
      "the contact description",
      words.contact.description,
      "Cara menghubungi tim Lombakita melalui email dukungan untuk pertanyaan, keluhan, atau sengketa terkait layanan.",
    ],
    ["the add page title", words.addCompetitionTitle, "Tambah lomba · Lombakita"],
    ["the reviews title", words.reviewsTitle, "Ulasan · Lombakita"],
    ["the not-found title", words.notFoundTitle, "Halaman tidak ditemukan · Lombakita"],
    [
      "the removed repost title",
      words.removedRepostTitle,
      "Info lomba sudah diturunkan · Lombakita",
    ],
    [
      "the competition description",
      words.competitionDescription("Hackathon Nusantara", "Seed Academy"),
      "Hackathon Nusantara, diselenggarakan Seed Academy di Lombakita.",
    ],
    [
      "the repost description",
      words.repostDescription("Himpunan Uji"),
      "Info lomba dari Himpunan Uji.",
    ],
    [
      "the organizer description",
      words.organizerDescription("Seed Academy"),
      "Lomba yang diselenggarakan Seed Academy di Lombakita.",
    ],
    [
      "the profile description",
      words.profileDescription("John Doe"),
      "Profil John Doe di Lombakita.",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
