import { WIB_TIME_ZONE } from "@/lib/dates/date-format";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

// WIB is UTC+7 all year, so the offset is a constant.
const WIB_OFFSET = "+07:00";

export const END_OF_DAY_WIB = "23:59";
export const START_OF_DAY_WIB = "00:00";

/** True for a real calendar date written as YYYY-MM-DD. */
export const isCalendarDate = (value: string): boolean => {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

/**
 * The same day and month that many years later, or earlier for a negative number, as YYYY-MM-DD.
 * Null when that is not a real date.
 */
export const sameDayYearsLater = (date: string, years: number): string | null => {
  if (!DATE_PATTERN.test(date)) return null;
  const year = String(Number(date.slice(0, 4)) + years).padStart(4, "0");
  const shifted = `${year}${date.slice(4)}`;
  return isCalendarDate(shifted) ? shifted : null;
};

export const isClockTime = (value: string): boolean => TIME_PATTERN.test(value);

/** The instant of a WIB date and clock time. The caller has checked both with the helpers above. */
export const wibInstant = (date: string, time: string): Date =>
  new Date(`${date}T${time}:00${WIB_OFFSET}`);

/** The WIB clock time of an instant, as HH:mm. */
export const wibClockTimeOf = (instant: Date): string =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: WIB_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(instant);
