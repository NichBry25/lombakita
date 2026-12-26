import { describe, expect, it } from "vitest";
import { HOST_CHECK_QUEUE_WORDS } from "./host-check-queue-words";
import { TICK_QUEUE_WORDS } from "./tick-queue-words";

describe("the Indonesian side", () => {
  it("of the queue of organizer checks", () => {
    const words = HOST_CHECK_QUEUE_WORDS.id;

    expect(words.free).toBe("Gratis");
    expect(words.branchCount(3)).toBe("3 cabang");
    expect(words.schedule.eventStarts).toBe("Pelaksanaan mulai");
    expect(words.approval.title).toBe("Setujui dan tayangkan?");
    expect(words.approval.body("Esai")).toBe(
      "Akun ini menjadi tepercaya dan draf Esai langsung tayang.",
    );
    expect(words.turnDown.consequence("Esai", "Rina")).toBe(
      "Draf Esai dari Rina tidak tayang. Penyelenggara membaca pedoman dan catatan ini.",
    );
    expect(words.approvedAndPublished).toBe(
      "Disetujui. Akun ini kini tepercaya dan lombanya sudah tayang.",
    );
    expect(words.removedHostMatchLead.email).toBe(
      "Email akun ini sama dengan akun yang status tepercayanya dicabut pada",
    );
    expect(words.emptyTitle).toBe("Antrean sudah bersih");
    expect(words.refusals.operator_actor_is_target).toBe(
      "Anda tidak dapat memeriksa lomba akun Anda sendiri.",
    );
  });

  it("of the queues of the checkmark", () => {
    const words = TICK_QUEUE_WORDS.id;

    expect(words.queueConnectionFailed).toBe("Terjadi kesalahan.");
    expect(words.approvedTrusted).toBe(
      "Disetujui. Institusi ini kini mendapat centang dan pengirimnya tepercaya.",
    );
    expect(words.requireProofDone).toBe("Bukti nama diminta. Batasnya 28 hari dari sekarang.");
    expect(words.revoke.title("Aksara")).toBe("Cabut centang Aksara?");
    expect(words.nameOk.sentence).toBe(
      "Centang tetap ada, dan lomba berbayar institusi ini dapat tayang.",
    );
    expect(words.requestPaths.documents).toBe("Verifikasi lewat dokumen");
    expect(words.instagram.copyFailed).toBe("Tautan gagal disalin. Salin dengan tangan.");
    expect(words.requestsOf("aksara")).toBe("Permintaan centang dari aksara");
    expect(words.review.proposedName("Aksara")).toBe("Nama: “Aksara”");
    expect(words.ownerEmailDomainsLabel).toBe("Domain Email organisasi pemilik");
  });
});
