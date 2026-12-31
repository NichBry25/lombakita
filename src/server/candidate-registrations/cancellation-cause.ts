import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/candidate-registrations/cancellation-cause");

import { INSUFFICIENT_PARTICIPANTS_REASON } from "@/lib/competitions/competition-participation";
import {
  PAYMENT_EXPIRY_CANCELLATION_REASON,
  REMOVED_BY_HOST_CANCELLATION_REASON,
} from "@/lib/finance/registration-cancellation";
import { INSTITUTION_CANCELLATION_REASON } from "@/server/competitions/competition-lifecycle";
import { TEAM_BELOW_MINIMUM_CANCELLATION_REASON } from "@/server/teams/team-close-check-service";

export const CANCELLATION_CAUSES = [
  "withdrawn",
  "removed_by_organizer",
  "not_paid_in_time",
  "competition_cancelled",
  "too_few_participants",
  "team_too_small",
] as const;

export type CancellationCause = (typeof CANCELLATION_CAUSES)[number];

// A Map, so that a typed text such as "constructor" finds nothing.
const CAUSE_OF_PLATFORM_REASON = new Map<string, CancellationCause>([
  [REMOVED_BY_HOST_CANCELLATION_REASON, "removed_by_organizer"],
  [PAYMENT_EXPIRY_CANCELLATION_REASON, "not_paid_in_time"],
  [INSTITUTION_CANCELLATION_REASON, "competition_cancelled"],
  [INSUFFICIENT_PARTICIPANTS_REASON, "too_few_participants"],
  [TEAM_BELOW_MINIMUM_CANCELLATION_REASON, "team_too_small"],
]);

/**
 * Who or what ended a registration, from its stored reason. Every text that the platform does not
 * write itself was typed by a person, and only the word "withdrawn" is given for it.
 */
export const cancellationCauseOf = (reason: string | null): CancellationCause | null => {
  if (reason === null) return null;
  return CAUSE_OF_PLATFORM_REASON.get(reason) ?? "withdrawn";
};
