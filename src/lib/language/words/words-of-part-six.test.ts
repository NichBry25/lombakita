import { describe, expect, it } from "vitest";
import { ORGANIZER_PUBLIC_WORDS } from "./organizer-public-words";
import { PROFILE_WORDS } from "./profile-words";

const organizer = ORGANIZER_PUBLIC_WORDS.id;
const profile = PROFILE_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the verified badge", organizer.verifiedBadge, "Institusi Terverifikasi"],
    ["the about heading", organizer.aboutHeading("LK University"), "Profil LK University"],
    [
      "the line of an organizer with no competitions",
      organizer.noCompetitionsDescription,
      "Lomba dari penyelenggara ini akan tampil di sini setelah dipublikasikan.",
    ],
    [
      "the line of a list with no match",
      organizer.noMatchDescription,
      "Coba kata kunci yang lebih luas atau kembalikan filter.",
    ],
    ["the name of the paging", organizer.pagingName, "Halaman lomba penyelenggara"],
    ["the contact heading", organizer.contactHeading, "Hubungi penyelenggara"],
    [
      "the contact sentence for the platform team",
      organizer.contactSeenByPlatformTeam,
      "Kontak ini terlihat oleh Anda sebagai tim Lombakita. Publik akan melihatnya setelah institusi terverifikasi.",
    ],
    [
      "the contact sentence for a member",
      organizer.contactSeenByMembers,
      "Kontak ini hanya terlihat oleh anggota institusi. Publik akan melihatnya setelah institusi terverifikasi.",
    ],
    [
      "the contact sentence of a hidden contact",
      organizer.contactHiddenFromPublic,
      "Kontak disembunyikan dari publik sampai institusi terverifikasi.",
    ],
    ["the trusted organizer badge", profile.trustedRecruiterBadge, "Penyelenggara terverifikasi"],
    ["the name of the resume link", profile.resumeLinkName, "Unduh resume"],
    ["the certifications heading", profile.certificationsHeading, "Sertifikasi & lisensi"],
    [
      "the empty hint of experience",
      profile.emptyHint(profile.collectionNames.experience),
      "Belum ada pengalaman. Tambahkan lewat Edit profil.",
    ],
    ["the words before an expiry date", profile.expiryDateLead, "Berlaku s/d"],
    ["the folded skills summary", profile.foldedSkillsSummary(5), "Tampilkan semua (5)"],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
