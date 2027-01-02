import { isBody } from "@/server/reposts/repost-body-readers";
import {
  completeDate,
  inDayOrder,
  objectsOf,
  positiveIntegerOf,
  type CalendarMonth,
  type JsonObject,
} from "@/server/reposts/repost-reading-proposal";

const isFreeRow = (row: JsonObject): boolean => row.amount_idr === 0;

const isPaidRow = (row: JsonObject): boolean => positiveIntegerOf(row.amount_idr) !== null;

// The last day of a price row, as the answer printed it and as the date it completes to.
type LastDay = { until: unknown; date: string };

const latestLastDayOf = (
  rows: readonly JsonObject[],
  yearReference: CalendarMonth,
): LastDay | null => {
  const lastDays = rows.flatMap(({ until }): LastDay[] => {
    const date = completeDate(until, yearReference);
    return date === null ? [] : [{ until, date }];
  });
  return inDayOrder(lastDays, ({ date }) => date).at(-1) ?? null;
};

const withCabangCloseOfLastWay = (cabang: unknown, yearReference: CalendarMonth): unknown => {
  if (!isBody(cabang)) return cabang;
  const rows = objectsOf(cabang.fee_waves);
  if (!rows.some(isFreeRow) || !rows.some(isPaidRow)) return cabang;
  const close = completeDate(cabang.registration_close, yearReference);
  const last = latestLastDayOf(rows, yearReference);
  if (close === null || last === null || last.date <= close) return cabang;
  return { ...cabang, registration_close: last.until, registration_close_time: "" };
};

/**
 * A copy of the model's answer where a cabang with a free and a paid way closes on the latest last
 * day of its prices, when that day is after its close. A date without a year is completed against
 * `yearReference`. The given answer is not changed.
 */
export const withCloseOfLastWay = (answer: unknown, yearReference: CalendarMonth): unknown => {
  if (!isBody(answer) || !Array.isArray(answer.cabang)) return answer;
  const cabang = answer.cabang.map((one) => withCabangCloseOfLastWay(one, yearReference));
  return { ...answer, cabang };
};
