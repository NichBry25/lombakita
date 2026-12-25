import { describe, expect, it } from "vitest";
import type { CandidateRegistrationListItem } from "@/server/candidate-registrations/candidate-registration-service";
import { registrationActivityOf } from "./registration-activity";

const AT = new Date("2026-12-08T02:00:00.000Z");

const registration = (
  overrides: Partial<CandidateRegistrationListItem>,
): CandidateRegistrationListItem =>
  ({
    registrationStatus: "confirmed",
    registeredAt: new Date("2026-12-01T00:00:00.000Z"),
    cancelledAt: null,
    newestActivity: null,
    unseen: false,
    ...overrides,
  }) as CandidateRegistrationListItem;

describe("registrationActivityOf", () => {
  it("names the newest linked notice", () => {
    expect(
      registrationActivityOf(
        registration({ newestActivity: { type: "registration_document_reviewed", createdAt: AT } }),
        "id",
      ),
    ).toEqual({ label: "Dokumen ditinjau", at: AT });
    expect(
      registrationActivityOf(
        registration({ newestActivity: { type: "result_published", createdAt: AT } }),
        "id",
      ),
    ).toEqual({ label: "Hasil dipublikasikan", at: AT });
  });

  it("names an undone removal", () => {
    expect(
      registrationActivityOf(
        registration({ newestActivity: { type: "participant_removal_undone", createdAt: AT } }),
        "id",
      ),
    ).toEqual({ label: "Penghapusan dibatalkan", at: AT });
  });

  it("falls back to the cancellation, then the confirmation", () => {
    expect(
      registrationActivityOf(
        registration({ registrationStatus: "cancelled", cancelledAt: AT }),
        "id",
      ),
    ).toEqual({ label: "Pendaftaran dibatalkan", at: AT });
    expect(registrationActivityOf(registration({}), "id")).toEqual({
      label: "Pendaftaran dikonfirmasi",
      at: new Date("2026-12-01T00:00:00.000Z"),
    });
    expect(
      registrationActivityOf(registration({ registrationStatus: "pending_payment" }), "id"),
    ).toBeNull();
  });
});

describe("registrationActivityOf in each language", () => {
  const noticeSentences = [
    ["result_published", "Hasil dipublikasikan", "Results published"],
    ["registration_document_requested", "Permintaan dokumen", "Document request"],
    ["registration_documents_requested", "Permintaan dokumen", "Document request"],
    ["registration_document_reviewed", "Dokumen ditinjau", "Document reviewed"],
    ["payment_outcome", "Hasil pembayaran", "Payment outcome"],
    ["participant_removed", "Dihapus penyelenggara", "Removed by the organizer"],
    ["competition_cancelled", "Lomba dibatalkan", "Competition canceled"],
    ["competition_event_start_moved", "Jadwal acara berubah", "Event schedule changed"],
    ["participant_removal_undone", "Penghapusan dibatalkan", "Removal undone"],
    // A notice type the dashboard has no name for.
    ["competition_edited", "Pembaruan", "Update"],
  ] as const;

  it.each(noticeSentences)("names the notice %s", (type, indonesian, english) => {
    const noticed = registration({ newestActivity: { type, createdAt: AT } });

    expect(registrationActivityOf(noticed, "id")?.label).toBe(indonesian);
    expect(registrationActivityOf(noticed, "en")?.label).toBe(english);
  });

  it("names a cancellation", () => {
    const cancelled = registration({ registrationStatus: "cancelled", cancelledAt: AT });

    expect(registrationActivityOf(cancelled, "id")?.label).toBe("Pendaftaran dibatalkan");
    expect(registrationActivityOf(cancelled, "en")?.label).toBe("Registration canceled");
  });

  it("names a confirmation", () => {
    const confirmed = registration({});

    expect(registrationActivityOf(confirmed, "id")?.label).toBe("Pendaftaran dikonfirmasi");
    expect(registrationActivityOf(confirmed, "en")?.label).toBe("Registration confirmed");
  });
});
