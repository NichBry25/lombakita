import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { CANDIDATE_DASHBOARD_WORDS } from "@/lib/language/words/candidate-dashboard-words";
import type { CandidateRegistrationListItem } from "@/server/candidate-registrations/candidate-registration-service";
import type { NotificationType } from "@/server/notifications/notification-types";

export type RegistrationActivity = { label: string; at: Date };

/**
 * The newest thing that happened to a registration: its newest linked notice, else its
 * cancellation or its confirmation, else nothing.
 */
export const registrationActivityOf = (
  registration: CandidateRegistrationListItem,
  language: AppLanguage,
): RegistrationActivity | null => {
  const words = wordsIn(CANDIDATE_DASHBOARD_WORDS, language).activity;
  const notice = registration.newestActivity;
  if (notice !== null) {
    const linkedLabels: Partial<Record<NotificationType, string>> = words.linkedNotices;
    return { label: linkedLabels[notice.type] ?? words.otherNotice, at: notice.createdAt };
  }
  if (registration.registrationStatus === "cancelled" && registration.cancelledAt !== null) {
    return { label: words.registrationCanceled, at: registration.cancelledAt };
  }
  if (registration.registrationStatus === "confirmed") {
    return { label: words.registrationConfirmed, at: registration.registeredAt };
  }
  return null;
};
