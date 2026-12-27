// @vitest-environment node

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { ParticipantRemovalNames } from "@/server/institution-workspace/audit-log-query";
import { auditEventName, auditEventSummary } from "./audit-event-display";

const summaryText = (
  language: AppLanguage,
  action: string,
  metadata: unknown,
  participantRemoval: ParticipantRemovalNames | null = null,
): string => {
  const summary = auditEventSummary(action, metadata, participantRemoval, language);
  const html = renderToStaticMarkup(
    <LanguageProvider language={language}>{summary}</LanguageProvider>,
  );
  return html.replace(/<[^>]+>/g, "");
};

describe("every event name in both languages", () => {
  it.each([
    ["member.role_changed", "Peran anggota diubah", "Member role changed"],
    ["member.removed", "Anggota dihapus", "Member removed"],
    ["participant.removed", "Peserta dihapus", "Participant removed"],
    ["participant.removal_undone", "Penghapusan peserta dibatalkan", "Participant removal undone"],
    ["result_published", "Hasil dipublikasikan", "Result published"],
    ["result_unpublished", "Publikasi hasil dibatalkan", "Result unpublished"],
    ["review_status_changed", "Catatan diperbarui", "Notes updated"],
    ["submission.file_accessed", "Berkas karya dibuka", "Submission file opened"],
    ["payment_proof.file_accessed", "Bukti pembayaran dibuka", "Proof of transfer opened"],
    ["document_request.created", "Permintaan dokumen dibuat", "Document request created"],
    ["document_request.reviewed", "Permintaan dokumen ditinjau", "Document request reviewed"],
    [
      "document_request.deadline_extended",
      "Tenggat permintaan diperpanjang",
      "Request deadline extended",
    ],
    ["document_request.cancelled", "Permintaan dokumen dibatalkan", "Document request canceled"],
    [
      "document_request.file_accessed",
      "Berkas permintaan dokumen dibuka",
      "Document request file opened",
    ],
    ["repost.created", "Repost dibuat", "Repost created"],
    ["repost.updated", "Repost diubah", "Repost changed"],
    ["repost.published", "Repost ditayangkan", "Repost published"],
    ["repost.taken_down", "Repost diturunkan", "Repost taken down"],
    ["repost.draft_deleted", "Draf repost dihapus", "Repost draft deleted"],
    ["repost.image_attached", "Gambar repost ditambahkan", "Repost image added"],
    ["repost.image_removed", "Gambar repost dihapus", "Repost image deleted"],
    ["repost.images_reordered", "Urutan gambar repost diubah", "Order of repost images changed"],
    ["repost.guidebook_attached", "Buku panduan repost ditambahkan", "Repost guidebook added"],
    ["institution.archived", "Institution archived", "Institution archived"],
  ])("names %s", (action, indonesian, english) => {
    expect(auditEventName(action, "id")).toBe(indonesian);
    expect(auditEventName(action, "en")).toBe(english);
  });
});

const REMOVAL = { removedNames: ["Citra", "Andi"], competitionTitle: "Lomba Esai" };

describe("every sentence of a change in both languages", () => {
  it.each([
    [
      "member.role_changed",
      { from: "institution_staff", to: "institution_owner" },
      "Staf menjadi Pemilik",
      "Staff to Owner",
    ],
    [
      "member.role_changed",
      { from: "institution_owner", to: "institution_member" },
      "Pemilik menjadi Anggota",
      "Owner to Member",
    ],
    [
      "member.removed",
      { removedRole: "institution_staff" },
      "Peran saat dihapus: Staf",
      "Role when removed: Staff",
    ],
    ["result_published", { resultLabel: "Juara 2" }, "Hasil: Juara 2", "Result: Juara 2"],
    ["review_status_changed", { newStatus: null }, "Catatan diperbarui", "Notes updated"],
    [
      "review_status_changed",
      { newStatus: "pending_review" },
      "Status baru: Menunggu tinjauan",
      "New status: Waiting for review",
    ],
    [
      "review_status_changed",
      { newStatus: "under_review" },
      "Status baru: Sedang ditinjau",
      "New status: Under review",
    ],
    [
      "review_status_changed",
      { newStatus: "shortlisted" },
      "Status baru: Masuk daftar pendek",
      "New status: Shortlisted",
    ],
    [
      "review_status_changed",
      { newStatus: "rejected" },
      "Status baru: Ditolak",
      "New status: Rejected",
    ],
    [
      "review_status_changed",
      { newStatus: "future_status" },
      "Status baru: Future status",
      "New status: Future status",
    ],
    [
      "submission.file_accessed",
      { fileName: "karya-andi.pdf", version: 2 },
      "karya-andi.pdf, versi 2",
      "karya-andi.pdf, version 2",
    ],
    ["payment_proof.file_accessed", { attempt: 0 }, "Percobaan 1", "Attempt 1"],
    ["document_request.created", { title: "Kartu pelajar" }, "Kartu pelajar", "Kartu pelajar"],
    ["document_request.reviewed", { verdict: "accept" }, "Diterima", "Accepted"],
    ["document_request.reviewed", { verdict: "reject" }, "Ditolak", "Rejected"],
    ["document_request.reviewed", { verdict: "future_verdict" }, "", ""],
    [
      "document_request.deadline_extended",
      { dueAt: "2026-11-20T16:30:00.000Z" },
      "Tenggat baru 20 Nov 2026, 23.30",
      "New deadline 20 Nov 2026, 23:30",
    ],
  ])("reads %s with %j", (action, metadata, indonesian, english) => {
    expect(summaryText("id", action, metadata)).toBe(indonesian);
    expect(summaryText("en", action, metadata)).toBe(english);
  });

  it.each(["participant.removed", "participant.removal_undone"])(
    "reads the names and the competition of %s",
    (action) => {
      expect(summaryText("id", action, {}, REMOVAL)).toBe("Citra, Andi dari Lomba Esai");
      expect(summaryText("en", action, {}, REMOVAL)).toBe("Citra, Andi from Lomba Esai");
    },
  );

  it.each(["participant.removed", "participant.removal_undone"])(
    "words a deleted account beside a present one in %s",
    (action) => {
      const removal = { removedNames: ["Akun dihapus", "Andi"], competitionTitle: "Lomba Esai" };

      expect(summaryText("id", action, {}, removal)).toBe("Akun dihapus, Andi dari Lomba Esai");
      expect(summaryText("en", action, {}, removal)).toBe("Deleted account, Andi from Lomba Esai");
    },
  );
});
