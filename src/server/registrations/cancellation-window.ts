import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/registrations/cancellation-window");

import { isParticipantCancellationClosedByRegistrationClose } from "@/lib/competitions/competition-participation";

const DAY_MS = 24 * 60 * 60 * 1000;

export type CancellationPolicy = {
  eventStartAt: Date | null;
  cancellationCutoffDays: number | null;
  frozenAt: Date | null;
};

export type CancellationWindowClosedReason = "registration_closed" | "no_window" | "cutoff_passed";

export type CancellationWindow =
  | { isOpen: true; until: Date }
  | { isOpen: false; reason: CancellationWindowClosedReason };

// The dates alone. Who may cancel, and what else refuses a cancel, is decided by the caller.
export const readCancellationWindow = (
  { eventStartAt, cancellationCutoffDays, frozenAt }: CancellationPolicy,
  cabangClose: Date | null,
  now: Date,
): CancellationWindow => {
  if (isParticipantCancellationClosedByRegistrationClose(cabangClose, now)) {
    return { isOpen: false, reason: "registration_closed" };
  }
  if (!eventStartAt || cancellationCutoffDays === null) {
    return { isOpen: false, reason: "no_window" };
  }
  // During a freeze only the days-before-the-event cutoff is lifted, so the window ends at the
  // event start. The arms above still refuse.
  const effectiveCutoffDays = frozenAt === null ? cancellationCutoffDays : 0;
  const cutoffAt = new Date(eventStartAt.getTime() - effectiveCutoffDays * DAY_MS);
  if (now.getTime() > cutoffAt.getTime()) return { isOpen: false, reason: "cutoff_passed" };

  const closesFirst = cabangClose !== null && cabangClose.getTime() < cutoffAt.getTime();
  return { isOpen: true, until: closesFirst ? cabangClose : cutoffAt };
};
