import { formatWib } from "@/lib/dates/date-format";

// The bulk publish of results opens once the event has ended. The page line and the server refusal
// read the same comparison and the same sentence from here.

// The boundary of deriveCompetitionPhase: at the very instant of the end the event has not ended.
export const hasEventEnded = (eventEndAt: Date | string | null, now: Date): boolean => {
  if (eventEndAt === null) return false;
  return now.getTime() > new Date(eventEndAt).getTime();
};

export const bulkPublishWaitMessageOf = (eventEndAt: Date | string | null): string => {
  if (eventEndAt === null) {
    return "Semua hasil dapat diterbitkan sekaligus setelah acara berakhir.";
  }
  return `Semua hasil dapat diterbitkan sekaligus setelah acara berakhir pada ${formatWib(eventEndAt, "longDateTime")}.`;
};
