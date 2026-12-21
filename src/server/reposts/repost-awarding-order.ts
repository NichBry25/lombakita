// The order an awards date keeps against a repost's schedule, compared as WIB calendar dates
// written YYYY-MM-DD. The save and the reading of a post both ask it.

/** The dates an awards date may not come before, each null when it is not set. */
export type AwardingOrderDates = {
  resultDate: string | null;
  eventEndDate: string | null;
  eventStartDate: string | null;
  latestCloseDate: string | null;
};

/** The date of the schedule an awards date comes before, in the order the save names them. */
export type AwardingOrderBreak = "result" | "event_end" | "event_start" | "close";

/** The first date the awards date comes before, or null when it is in order. The same day is. */
export const awardingOrderBreakOf = (
  awardingDate: string,
  dates: AwardingOrderDates,
): AwardingOrderBreak | null => {
  if (dates.resultDate !== null && awardingDate < dates.resultDate) return "result";
  if (dates.eventEndDate !== null && awardingDate < dates.eventEndDate) return "event_end";
  if (dates.eventStartDate !== null && awardingDate < dates.eventStartDate) return "event_start";
  if (dates.latestCloseDate !== null && awardingDate < dates.latestCloseDate) return "close";
  return null;
};
