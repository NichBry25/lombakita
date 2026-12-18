import type { CandidateRegistrationListItem } from "@/server/candidate-registrations/candidate-registration-service";
import type { NotificationType } from "@/server/notifications/notification-types";

// The notices that point at a registration (DEC-0346, DEC-0358), named as the dashboard row shows them.
const LINKED_NOTICE_LABELS: Partial<Record<NotificationType, string>> = {
  result_published: "Hasil dipublikasikan",
  registration_document_requested: "Permintaan dokumen",
  registration_documents_requested: "Permintaan dokumen",
  registration_document_reviewed: "Dokumen ditinjau",
  payment_outcome: "Hasil pembayaran",
  participant_removed: "Dihapus penyelenggara",
  competition_cancelled: "Lomba dibatalkan",
  competition_event_start_moved: "Jadwal acara berubah",
  participant_removal_undone: "Penghapusan dibatalkan",
};

const OTHER_NOTICE_LABEL = "Pembaruan";

export type RegistrationActivity = { label: string; at: Date };

/**
 * The newest thing that happened to a registration: its newest linked notice, else its
 * cancellation or its confirmation, else nothing.
 */
export const registrationActivityOf = (
  registration: CandidateRegistrationListItem,
): RegistrationActivity | null => {
  const notice = registration.newestActivity;
  if (notice !== null) {
    return { label: LINKED_NOTICE_LABELS[notice.type] ?? OTHER_NOTICE_LABEL, at: notice.createdAt };
  }
  if (registration.registrationStatus === "cancelled" && registration.cancelledAt !== null) {
    return { label: "Pendaftaran dibatalkan", at: registration.cancelledAt };
  }
  if (registration.registrationStatus === "confirmed") {
    return { label: "Pendaftaran dikonfirmasi", at: registration.registeredAt };
  }
  return null;
};
