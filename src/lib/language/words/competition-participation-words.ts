import type { CompetitionParticipationState } from "@/lib/competitions/competition-participation";
import type { WordsByLanguage } from "../words";

type CompetitionParticipationWords = {
  state: Record<CompetitionParticipationState, string>;
  cancellationReason: {
    insufficientParticipants: string;
    fraud: string;
    allCabangCancelled: string;
  };
};

export const COMPETITION_PARTICIPATION_WORDS: WordsByLanguage<CompetitionParticipationWords> = {
  id: {
    state: {
      not_configured: "Tanpa minimum peserta",
      collecting_entries: "Mengumpulkan peserta",
      decision_due: "Menunggu keputusan",
      confirmed: "Terkonfirmasi",
      cancelled: "Dibatalkan",
    },
    cancellationReason: {
      insufficientParticipants: "Minimum peserta tidak tercapai.",
      fraud: "Dibatalkan oleh Lombakita karena melanggar pedoman lomba.",
      allCabangCancelled: "Semua cabang lomba dibatalkan.",
    },
  },
  en: {
    state: {
      not_configured: "No minimum participants",
      collecting_entries: "Gathering participants",
      decision_due: "Awaiting decision",
      confirmed: "Confirmed",
      cancelled: "Canceled",
    },
    cancellationReason: {
      insufficientParticipants: "The minimum number of participants was not reached.",
      fraud: "Canceled by Lombakita for breaking the competition guidelines.",
      allCabangCancelled: "All competition branches were canceled.",
    },
  },
};
