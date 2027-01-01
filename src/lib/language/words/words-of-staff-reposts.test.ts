import { describe, expect, it } from "vitest";
import { CLAIM_QUEUE_WORDS } from "./claim-queue-words";
import { REPORT_QUEUE_WORDS } from "./report-queue-words";
import { STAFF_REPOST_LIST_WORDS } from "./staff-repost-list-words";
import { TAKEDOWN_QUEUE_WORDS } from "./takedown-queue-words";

describe("the Indonesian side", () => {
  it("of the queue of reports", () => {
    const words = REPORT_QUEUE_WORDS.id;

    expect(words.noReports).toBe("Tidak ada laporan yang menunggu.");
    expect(words.close.title(1)).toBe("Tutup laporan ini?");
    expect(words.freeze.done).toBe("Lomba dibekukan.");
    expect(words.fraud.title).toBe("Batalkan lomba karena penipuan?");
    expect(words.frozenWithFraudOf("Esai")).toBe("Ikut dibekukan karena penipuan pada “Esai”.");
  });

  it("of the queue of takedown requests", () => {
    const words = TAKEDOWN_QUEUE_WORDS.id;

    expect(words.noRequests).toBe("Tidak ada permintaan penurunan yang menunggu.");
    expect(words.removeContact.title).toBe("Hapus kontak ini?");
    expect(words.done.restored).toBe("Repost dipulihkan.");
    expect(words.content.branchDescription("Esai")).toBe("Deskripsi cabang: Esai");
    expect(words.refusals.repost_not_restorable).toBe("Repost ini tidak bisa dipulihkan.");
  });

  it("of the queue of claims", () => {
    const words = CLAIM_QUEUE_WORDS.id;

    expect(words.noPending).toBe("Tidak ada klaim yang menunggu keputusan.");
    expect(words.overturn.title).toBe("Batalkan klaim pertama?");
    expect(words.documents.numberedName(2)).toBe("Lihat dokumen 2");
    expect(words.moveToLead).toBe("Pindahkan ke ");
    expect(words.refusals.repost_claim_not_open).toBe(
      "Klaim ini sudah diputuskan. Muat ulang halaman untuk melihat antrean terbaru.",
    );
  });

  it("of the staff list of reposts", () => {
    const words = STAFF_REPOST_LIST_WORDS.id;

    expect(words.filterName).toBe("Saring repost");
    expect(words.columns.missing).toBe("Bacaan kurang");
    expect(words.withCount(words.views.incomplete, 2)).toBe("Kurang lengkap (2)");
    expect(words.banner("22 Desember 2026 pukul 09.00", words.bannerCauses.token_refused)).toBe(
      "Pembaca Instagram berhenti sejak 22 Desember 2026 pukul 09.00 WIB: token Instagram ditolak. Draf baru tidak masuk sampai ini selesai.",
    );
    expect(words.takenDown.noStoredReason).toBe("Tidak ada alasan yang tersimpan.");
  });
});

describe("the search, the filters and the pages of the staff list of reposts", () => {
  it("has its words in Indonesian", () => {
    const words = STAFF_REPOST_LIST_WORDS.id;

    expect(words.search).toEqual({
      label: "Cari repost",
      placeholder: "Cari judul, cabang atau penyelenggara…",
      button: "Cari",
    });
    expect(words.statusFilter).toEqual({ name: "Status", all: "Semua status" });
    expect(words.originFilter).toEqual({
      name: "Asal",
      all: "Semua asal",
      origins: { instagram: "Dari Instagram", staff: "Diisi staf" },
    });
    expect(words.noMatch).toEqual({
      title: "Tidak ada repost yang cocok",
      wholeListDescription: "Coba kata lain atau pilih filter lain.",
      viewDescription: "Coba kata lain.",
      clearAction: "Bersihkan filter",
    });
    expect(words.pagingName).toBe("Halaman repost");
    expect(words.matchCount(1)).toBe("1 repost cocok");
    expect(words.matchCount(3)).toBe("3 repost cocok");
  });

  it("has its words in English", () => {
    const words = STAFF_REPOST_LIST_WORDS.en;

    expect(words.search).toEqual({
      label: "Search reposts",
      placeholder: "Search title, branch or organizer…",
      button: "Search",
    });
    expect(words.statusFilter).toEqual({ name: "Status", all: "All statuses" });
    expect(words.originFilter).toEqual({
      name: "Origin",
      all: "All origins",
      origins: { instagram: "From Instagram", staff: "Typed by staff" },
    });
    expect(words.noMatch).toEqual({
      title: "No matching reposts",
      wholeListDescription: "Try another word or choose another filter.",
      viewDescription: "Try another word.",
      clearAction: "Clear filters",
    });
    expect(words.pagingName).toBe("Repost pages");
    expect(words.matchCount(1)).toBe("1 repost matches");
    expect(words.matchCount(3)).toBe("3 reposts match");
  });
});
