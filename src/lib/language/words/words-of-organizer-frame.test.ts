import { describe, expect, it } from "vitest";
import { HOST_CHECK_WORDS } from "./host-check-words";
import { HOST_STATUS_WORDS } from "./host-status-words";
import { INSTITUTION_FRAME_WORDS } from "./institution-frame-words";
import { ORGANIZER_DASHBOARD_WORDS } from "./organizer-dashboard-words";

describe("the Indonesian side", () => {
  it("of the organizer dashboard", () => {
    const words = ORGANIZER_DASHBOARD_WORDS.id;

    expect(words.taskCount(3)).toBe("3 hal");
    expect(words.taskCountTail(3)).toBe(" menunggu Anda.");
    expect(words.nearestLead).toBe("Paling dekat: ");
    expect(words.tasks.transferProofs(4)).toBe("4 bukti transfer menunggu keputusan");
    expect(words.tasks.documents(2)).toBe("2 dokumen peserta menunggu diperiksa");
    expect(words.tasks.cabangSubject("Lomba Esai", "Puisi")).toBe("Lomba Esai · Cabang Puisi");
    expect(words.tasks.showMore(2)).toBe("Tampilkan 2 lainnya");
    expect(words.institutions.memberCount(1)).toBe("1 anggota");
    expect(words.competitionStatuses.archived).toBe("Diarsipkan");
    expect(words.table.noMatchTitle).toBe("Tidak ada lomba dengan status ini");
  });

  it("of the host status card", () => {
    const words = HOST_STATUS_WORDS.id;

    expect(words.quietLineLead).toBe("Status penyelenggara:");
    expect(words.trusted).toBe("Akun Anda tepercaya. Lomba yang Anda terbitkan langsung tayang.");
    expect(words.pendingWithTitle("Esai")).toBe(
      'Lomba "Esai" sedang diperiksa staf Lombakita. Perkiraan 1x24 jam pada hari kerja.',
    );
    expect(words.trustRemoved).toBe(
      "Status tepercaya akun Anda dicabut staf. Lomba berikutnya diperiksa staf sebelum tayang.",
    );
  });

  it("of the sections and the form that creates an institution", () => {
    const words = INSTITUTION_FRAME_WORDS.id;

    expect(words.sections.fees.label).toBe("Biaya layanan tercatat");
    expect(words.publicViewLink).toBe("Lihat halaman publik");
    expect(words.create.refusals.recruiter_institution_limit_reached).toBe(
      "Satu akun hanya dapat memiliki 3 institusi.",
    );
    expect(words.create.notSent).toBe("Gagal mengirim permintaan karena gangguan koneksi.");
  });

  it("of the check request", () => {
    const words = HOST_CHECK_WORDS.id;

    expect(words.withdrawButton).toBe("Tarik Permintaan");
    expect(words.withdrawn).toBe("Permintaan ditarik. Draf bisa diubah lagi.");
  });
});
