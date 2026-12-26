import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PARTICIPATION_WORDS } from "@/lib/language/words/competition-participation-words";

// Client-safe participation-threshold rules. The threshold counts competition entries:
// one individual registration is one entry and one submitted team is one entry, regardless of
// how many members the team contains.

export const INSUFFICIENT_PARTICIPANTS_REASON = "insufficient_participants" as const;
export const FRAUD_CANCELLATION_REASON = "fraud" as const;
export const ALL_CABANG_CANCELLED_REASON = "all_cabang_cancelled" as const;

export type CompetitionParticipationState =
  | "not_configured"
  | "collecting_entries"
  | "decision_due"
  | "confirmed"
  | "cancelled";

export type CompetitionParticipationInput = {
  minimumParticipantEntries: number | null;
  registrationEndAt: Date | string | null;
  participationConfirmedAt: Date | string | null;
  eventStartAt: Date | string | null;
  cancelledAt: Date | string | null;
  participantEntryCount: number;
};

const toTime = (value: Date | string | null): number | null => {
  if (value === null) return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
};

export const hasMinimumParticipationRule = (
  input: Pick<CompetitionParticipationInput, "minimumParticipantEntries" | "registrationEndAt">,
): boolean =>
  input.minimumParticipantEntries !== null &&
  input.minimumParticipantEntries >= 1 &&
  toTime(input.registrationEndAt) !== null;

export const deriveCompetitionParticipationState = (
  input: CompetitionParticipationInput,
  now: Date = new Date(),
): CompetitionParticipationState => {
  if (toTime(input.cancelledAt) !== null) return "cancelled";
  if (!hasMinimumParticipationRule(input)) return "not_configured";
  if (toTime(input.participationConfirmedAt) !== null) return "confirmed";

  const registrationEndTime = toTime(input.registrationEndAt)!;
  const currentTime = now.getTime();
  if (currentTime < registrationEndTime) return "collecting_entries";

  if (input.participantEntryCount >= input.minimumParticipantEntries!) return "confirmed";

  const eventStartTime = toTime(input.eventStartAt);
  if (eventStartTime !== null && currentTime >= eventStartTime) return "confirmed";

  return "decision_due";
};

export const canCancelCompetitionForInsufficientParticipation = (
  input: CompetitionParticipationInput,
  now: Date = new Date(),
): boolean => deriveCompetitionParticipationState(input, now) === "decision_due";

export const canConfirmCompetitionWillProceed = (
  input: CompetitionParticipationInput,
  now: Date = new Date(),
): boolean => deriveCompetitionParticipationState(input, now) === "decision_due";

export const isParticipantCancellationClosedByRegistrationClose = (
  registrationEndAt: Date | string | null,
  now: Date = new Date(),
): boolean => {
  const registrationEndTime = toTime(registrationEndAt);
  return registrationEndTime !== null && now.getTime() >= registrationEndTime;
};

export const getCompetitionParticipationStateLabel = (
  state: CompetitionParticipationState,
  language: AppLanguage = DEFAULT_APP_LANGUAGE,
): string => wordsIn(COMPETITION_PARTICIPATION_WORDS, language).state[state];

// A competition with one cabang is one competition to everyone, so when its only cabang was
// cancelled the reason reads as the cabang's own: the minimum was not reached.
export const getCompetitionCancellationReasonLabel = (
  reason: string | null,
  cabangCount?: number,
  language: AppLanguage = DEFAULT_APP_LANGUAGE,
): string | null => {
  const words = wordsIn(COMPETITION_PARTICIPATION_WORDS, language).cancellationReason;
  if (reason === INSUFFICIENT_PARTICIPANTS_REASON) return words.insufficientParticipants;
  if (reason === FRAUD_CANCELLATION_REASON) return words.fraud;
  if (reason === ALL_CABANG_CANCELLED_REASON) {
    return cabangCount === 1 ? words.insufficientParticipants : words.allCabangCancelled;
  }
  return null;
};

// Staff found the organizer to be a fraud, so the notice names Lombakita and tells a payer what
// Lombakita knows of the money. DEC-0130 points a payer at the organizer and is not used here.
export const fraudCancellationNoticeOpening = (competitionTitle: string): string =>
  `"${competitionTitle}" dibatalkan oleh Lombakita karena melanggar pedoman lomba.`;

export const FRAUD_CANCELLATION_MONEY_NOTICE =
  "Uang yang Anda transfer masuk ke dalam rekening penyelenggara, tidak ditangani oleh Lombakita. Simpan bukti transfer dan laporkan transfer ini ke bank Anda. Jika Anda butuh bantuan, hubungi staf Lombakita lewat halaman Kontak.";

export const cabangCancellationNoticeOpening = (
  categoryTitle: string,
  competitionTitle: string,
): string =>
  `Cabang "${categoryTitle}" di "${competitionTitle}" dibatalkan oleh penyelenggara. Alasan: ${getCompetitionCancellationReasonLabel(INSUFFICIENT_PARTICIPANTS_REASON, undefined, "id")}`;

// DEC-0130: the transfer went to the organizer's account, so the notice points a payer at the
// organizer and promises nothing of the platform.
export const CABANG_CANCELLATION_REFUND_NOTICE = "Hubungi penyelenggara untuk pengembalian dana.";
