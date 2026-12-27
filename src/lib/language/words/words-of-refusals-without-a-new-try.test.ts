import { describe, expect, it } from "vitest";
import { COMPETITION_SECTION_WORDS } from "./competition-section-words";
import { PASSWORD_WORDS } from "./password-words";
import { REGISTRATION_PAGE_WORDS } from "./registration-page-words";
import { REPOST_REFUSAL_WORDS } from "./repost-refusal-words";
import { TEAM_CARD_WORDS } from "./team-card-words";

describe("the Indonesian side", () => {
  const registration = REGISTRATION_PAGE_WORDS.id.refusals;
  const team = TEAM_CARD_WORDS.id.refusals;
  const prizes = COMPETITION_SECTION_WORDS.id.prizes.saveRefusals;
  const topics = COMPETITION_SECTION_WORDS.id.topics.saveRefusals;
  const password = PASSWORD_WORDS.id;
  const repost = REPOST_REFUSAL_WORDS.id;

  it.each([
    [
      registration.registration_removed_by_host,
      "Anda telah dihapus dari lomba ini oleh penyelenggara dan tidak dapat mendaftar lagi.",
    ],
    [registration.cancellation_window_closed, "Batas waktu pembatalan telah terlewat."],
    [
      team.team_member_removed_by_host,
      "Salah satu anggota tim ini telah dihapus dari lomba oleh penyelenggara dan tidak dapat didaftarkan.",
    ],
    [
      team.team_invitee_removed_by_host,
      "Orang ini telah dihapus dari lomba oleh penyelenggara dan tidak dapat diundang.",
    ],
    [team.team_at_capacity, "Tim telah mencapai kapasitas maksimum."],
    [prizes.competition_category_not_found, "Cabang tidak ditemukan di lomba ini."],
    [prizes.competition_prizes_invalid_value, "Periksa data hadiah lalu coba lagi."],
    [COMPETITION_SECTION_WORDS.id.prizes.saveFallback, "Gagal menyimpan hadiah. Coba lagi."],
    [COMPETITION_SECTION_WORDS.id.prizes.loadFailed, "Gagal memuat hadiah."],
    [topics.competition_topics_required, "Pilih minimal satu topik."],
    [topics.competition_topics_duplicate, "Satu topik hanya dapat dipilih sekali."],
    [
      password.refusals.password_not_set,
      "Akun ini masuk dengan Google dan tidak memiliki password.",
    ],
    [password.wrongCurrentPassword, "Password saat ini salah."],
    [password.somethingWentWrong, "Terjadi kesalahan. Coba lagi beberapa saat."],
    [repost.refusals.repost_not_found, "Repost tidak ditemukan."],
    [repost.refusals.repost_already_taken_down, "Repost ini sudah diturunkan."],
    [repost.refusals.forbidden, "Anda tidak punya akses untuk mengubah repost ini."],
    [repost.requiredField, "Wajib diisi."],
    [repost.waitMinutes(2), "2 menit"],
    [repost.fieldOfBranch(2, "Nama"), "Cabang 2 · Nama"],
  ])("reads %s", (shown, expected) => {
    expect(shown).toBe(expected);
  });

  it("words no code that shows the message of the server", () => {
    expect(repost.serverWorded).toEqual({});
    expect(repost.draftOnly).toEqual({});
  });
});
