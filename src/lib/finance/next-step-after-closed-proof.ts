// What a payer does next after a proof of transfer was rejected or voided, as the notices and the
// payer's page word it.

import { formatWib } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { CANDIDATE_PAYMENT_WORDS } from "@/lib/language/words/candidate-payment-words";
import { PAYMENT_NOTICE_WORDS } from "@/lib/language/words/payment-notice-words";

export type ClosedProofFacts = {
  mayResubmit: boolean;
  deadline: string | null;
  competitionFrozen: boolean;
  now: Date;
  language: AppLanguage;
};

// How a sentence names the deadline it asks the payer to meet.
type NameDeadline = (deadline: string) => string;

const hasPassed = (deadline: string, now: Date): boolean =>
  new Date(deadline).getTime() <= now.getTime();

export const wordNextStepAfterClosedProof = (
  { mayResubmit, deadline, competitionFrozen, now, language }: ClosedProofFacts,
  nameDeadline: NameDeadline,
): string | null => {
  if (deadline === null) return null;

  const { byNewDeadline } = wordsIn(PAYMENT_NOTICE_WORDS, language);
  if (competitionFrozen) {
    return mayResubmit
      ? byNewDeadline.sendNewProofAfterCheck
      : byNewDeadline.contactOrganizerOrStaffDuringCheck;
  }
  if (hasPassed(deadline, now)) {
    return mayResubmit ? byNewDeadline.newProofTimePassed : byNewDeadline.noNewProofTimePassed;
  }

  const deadlineName = nameDeadline(deadline);
  return mayResubmit
    ? byNewDeadline.sendNewProofBefore(deadlineName)
    : byNewDeadline.contactOrganizerOrStaffBefore(deadlineName);
};

// A notice has no deadline row or payment instructions beside it, so it names the time with its
// zone, and a request to send a new proof by that time also says not to transfer a second time.
export const wordNoticeStepAfterClosedProof = (facts: ClosedProofFacts): string | null => {
  const nameByTime: NameDeadline = (deadline) =>
    `${formatWib(deadline, "longDateTime", facts.language)} WIB`;
  const step = wordNextStepAfterClosedProof(facts, nameByTime);
  const asksForNewProofByTime =
    facts.mayResubmit &&
    !facts.competitionFrozen &&
    facts.deadline !== null &&
    !hasPassed(facts.deadline, facts.now);
  if (!asksForNewProofByTime) return step;

  const { doNotTransferAgain } = wordsIn(CANDIDATE_PAYMENT_WORDS, facts.language);
  return `${step} ${doNotTransferAgain}`;
};
