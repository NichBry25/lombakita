import { describe, expect, it } from "vitest";
import { FEATURED_WORDS } from "./featured-words";
import { STAFF_FRAME_WORDS } from "./staff-frame-words";
import { STAFF_INSTITUTION_WORDS } from "./staff-institution-words";

describe("the Indonesian side", () => {
  it("of the staff frame", () => {
    const words = STAFF_FRAME_WORDS.id;

    expect(words.platformNavigation.queue).toBe("Antrean");
    expect(words.financeNavigation.disputes).toBe("Sengketa Pembayaran");
    expect(words.overview.featured.description).toBe(
      "Kurasi urutan lomba yang ditonjolkan ke publik.",
    );
    expect(words.queue.tabs.checkmark.runningProofs).toBe("Bukti nama berjalan");
    expect(words.queue.sectionRowName("Klaim")).toBe("Bagian Klaim");
    expect(words.waiting.overdueDays(11)).toBe("Terlambat 11 hari");
    expect(words.deadline.decisionDueLead).toBe("batas keputusan ");
    expect(words.emptyValueName).toBe("Belum diisi");
  });

  it("of the list of institutions, the domain watch and the removal log", () => {
    const words = STAFF_INSTITUTION_WORDS.id;

    expect(words.list.statusNames.under_review).toBe("Sedang Ditinjau");
    expect(words.list.countLine(3, "Aksara")).toBe("3 institusi untuk “Aksara”");
    expect(words.list.tickDecisions.give.confirmTitle("Aksara")).toBe("Beri centang Aksara?");
    expect(words.list.rename.refusals.institution_slug_reserved).toBe(
      "Alamat ini tidak dapat digunakan. Pilih alamat lain.",
    );
    expect(words.watch.emptyTitle).toBe("Pantauan sudah bersih");
    expect(words.removalLog.facts.newCaptain).toBe("Kapten baru");
    expect(words.removalLog.deletedAccount).toBe("Akun dihapus");
  });

  it("of the featured competitions", () => {
    const words = FEATURED_WORDS.id;

    expect(words.page.publishedCount(4)).toBe("4 terbit");
    expect(words.table.countLine(1, 3, "Esai")).toBe("1 dari 3 lomba untuk “Esai”");
    expect(words.table.columns.actions).toBe("Tindakan");
    expect(words.form.saved).toBe("Pengaturan unggulan disimpan.");
    expect(words.form.refusals.operator_actor_suspended).toBe(
      "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    );
  });
});
