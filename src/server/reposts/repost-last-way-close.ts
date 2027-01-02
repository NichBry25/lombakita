import { isBody } from "@/server/reposts/repost-body-readers";
import {
  completeDate,
  inDayOrder,
  objectsOf,
  positiveIntegerOf,
  printedYearOf,
  type CalendarMonth,
  type JsonObject,
} from "@/server/reposts/repost-reading-proposal";
import { sameDayYearsLater } from "@/server/reposts/repost-wib";

const isFreeRow = (row: JsonObject): boolean => row.amount_idr === 0;

const isPaidRow = (row: JsonObject): boolean => positiveIntegerOf(row.amount_idr) !== null;

// The last day of a price row, as the answer printed it and as the date it completes to.
type LastDay = { until: unknown; date: string };

const lastDaysOf = (rows: readonly JsonObject[], yearReference: CalendarMonth): LastDay[] =>
  rows.flatMap(({ until }): LastDay[] => {
    const date = completeDate(until, yearReference);
    return date === null ? [] : [{ until, date }];
  });

const timeBetween = (date: string, otherDate: string): number =>
  Math.abs(Date.parse(date) - Date.parse(otherDate));

// A day without a printed year can be completed to the year after the one it was meant for.
const isOfYearBefore = ({ until, date }: LastDay, close: string): boolean => {
  if (printedYearOf(until) !== null) return false;
  const yearBefore = sameDayYearsLater(date, -1);
  if (yearBefore === null) return false;
  return timeBetween(yearBefore, close) < timeBetween(date, close);
};

const withCabangCloseOfLastWay = (cabang: unknown, yearReference: CalendarMonth): unknown => {
  if (!isBody(cabang)) return cabang;
  const rows = objectsOf(cabang.fee_waves);
  if (!rows.some(isFreeRow) || !rows.some(isPaidRow)) return cabang;
  const close = completeDate(cabang.registration_close, yearReference);
  if (close === null) return cabang;
  const lastDays = lastDaysOf(rows, yearReference).filter((day) => !isOfYearBefore(day, close));
  const last = inDayOrder(lastDays, ({ date }) => date).at(-1);
  if (last === undefined || last.date <= close) return cabang;
  return { ...cabang, registration_close: last.until, registration_close_time: "" };
};

/**
 * A copy of the model's answer where a cabang with a free and a paid way closes on the latest last
 * day of its prices, when that day is after its close. A date without a year is completed against
 * `yearReference`, and a last day without one that lies nearer to the close a year earlier counts
 * for nothing. The given answer is not changed.
 */
export const withCloseOfLastWay = (answer: unknown, yearReference: CalendarMonth): unknown => {
  if (!isBody(answer) || !Array.isArray(answer.cabang)) return answer;
  const cabang = answer.cabang.map((one) => withCabangCloseOfLastWay(one, yearReference));
  return { ...answer, cabang };
};
