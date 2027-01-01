// The order an awards date keeps against a repost's schedule, compared as WIB calendar dates
// written YYYY-MM-DD. The reading of a post asks it.

/** The dates an awards date may not come before, each null when it is not set. */
export type AwardingOrderDates = {
  resultDate: string | null;
  latestStageDay: string | null;
  latestCloseDate: string | null;
};

/** The date of the schedule an awards date comes before, in the order they are checked. */
export type AwardingOrderBreak = "result" | "stage" | "close";

/** The first date the awards date comes before, or null when it is in order. The same day is. */
export const awardingOrderBreakOf = (
  awardingDate: string,
  dates: AwardingOrderDates,
): AwardingOrderBreak | null => {
  if (dates.resultDate !== null && awardingDate < dates.resultDate) return "result";
  if (dates.latestStageDay !== null && awardingDate < dates.latestStageDay) return "stage";
  if (dates.latestCloseDate !== null && awardingDate < dates.latestCloseDate) return "close";
  return null;
};
