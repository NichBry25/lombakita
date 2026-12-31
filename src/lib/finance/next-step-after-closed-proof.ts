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

const hasPassed = (deadline: string, now: Date): boolean =>
  new Date(deadline).getTime() <= now.getTime();

export const wordNextStepAfterClosedProof = ({
  mayResubmit,
  deadline,
  competitionFrozen,
  now,
  language,
}: ClosedProofFacts): string | null => {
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

  const time = formatWib(deadline, "longDateTime", language);
  return mayResubmit
    ? byNewDeadline.sendNewProofBefore(time)
    : byNewDeadline.contactOrganizerOrStaffBefore(time);
};

// A notice has no payment instructions beside it, so a request to send a new proof by a time also
// says not to transfer a second time.
export const wordNoticeStepAfterClosedProof = (facts: ClosedProofFacts): string | null => {
  const step = wordNextStepAfterClosedProof(facts);
  const asksForNewProofByTime =
    facts.mayResubmit &&
    !facts.competitionFrozen &&
    facts.deadline !== null &&
    !hasPassed(facts.deadline, facts.now);
  if (!asksForNewProofByTime) return step;

  const { doNotTransferAgain } = wordsIn(CANDIDATE_PAYMENT_WORDS, facts.language);
  return `${step} ${doNotTransferAgain}`;
};
