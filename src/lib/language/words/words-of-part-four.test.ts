import { describe, expect, it } from "vitest";
import { COMPETITION_ACTION_WORDS } from "./competition-action-words";
import { COMPETITION_REQUEST_WORDS } from "./competition-request-words";

const { register, save, share, reviewForm, helpful } = COMPETITION_ACTION_WORDS.id;
const { report, takedown } = COMPETITION_REQUEST_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    [
      "the refusal of a rating out of range",
      reviewForm.invalidStars,
      "Pilih penilaian 0,5 sampai 5 bintang.",
    ],
    [
      "the refusal of a competition that cannot be saved",
      save.competitionNotSaveable,
      "Lomba ini sudah tidak tersedia.",
    ],
    [
      "the refusal of a report by the host",
      report.reportedByHost,
      "Penyelenggara tidak dapat melaporkan lombanya sendiri.",
    ],
    [
      "the refusal of an unknown contact",
      takedown.contactMismatch,
      "Kontak tidak ditemukan di lomba ini.",
    ],
    ["the helpful count", helpful.countName(5), "5 orang menilai ulasan ini membantu"],
    ["the fraud reason", report.reasons.penipuan, "Penipuan"],
    ["the false information reason", report.reasons.informasi_palsu, "Informasi palsu"],
    ["the inappropriate content reason", report.reasons.konten_tidak_pantas, "Konten tidak pantas"],
    ["the other reason", report.reasons.lainnya, "Lainnya"],
    ["the not yet open name", register.notOpenYetName, "Pendaftaran belum dibuka"],
    ["the file name of an untitled event", share.untitledCalendarFileName, "kompetisi"],
    [
      "the name of the calendar tick",
      share.addedToCalendar,
      "Sudah ditambahkan ke kalender. Tambahkan lagi",
    ],
    ["the removed notice", save.removed, "Lomba dihapus dari daftar tersimpan."],
    [
      "the lead of the report dialog",
      report.lead,
      "Laporan dibaca staf Lombakita. Penyelenggara tidak melihat siapa yang melapor.",
    ],
    [
      "the lead of the takedown dialog",
      takedown.lead,
      "Permintaan dibaca tim Lombakita. Kami membalas lewat email dan tidak menampilkan email Anda di halaman lomba.",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});
