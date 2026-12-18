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
      ),
    ).toEqual({ label: "Dokumen ditinjau", at: AT });
    expect(
      registrationActivityOf(
        registration({ newestActivity: { type: "result_published", createdAt: AT } }),
      ),
    ).toEqual({ label: "Hasil dipublikasikan", at: AT });
  });

  it("names an undone removal", () => {
    expect(
      registrationActivityOf(
        registration({ newestActivity: { type: "participant_removal_undone", createdAt: AT } }),
      ),
    ).toEqual({ label: "Penghapusan dibatalkan", at: AT });
  });

  it("falls back to the cancellation, then the confirmation", () => {
    expect(
      registrationActivityOf(registration({ registrationStatus: "cancelled", cancelledAt: AT })),
    ).toEqual({ label: "Pendaftaran dibatalkan", at: AT });
    expect(registrationActivityOf(registration({}))).toEqual({
      label: "Pendaftaran dikonfirmasi",
      at: new Date("2026-12-01T00:00:00.000Z"),
    });
    expect(
      registrationActivityOf(registration({ registrationStatus: "pending_payment" })),
    ).toBeNull();
  });
});
