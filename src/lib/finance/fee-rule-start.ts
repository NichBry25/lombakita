import { formatWib, formatWibDateStamp } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wibClockTimeOf } from "@/server/reposts/repost-wib";

export const FEE_RULE_NOTICE_DAYS = 14;

export const FEE_RULE_START_TOO_EARLY_MESSAGE =
  "Aturan biaya baru berlaku paling cepat 14 hari setelah disimpan, agar penyelenggara sempat menyetujui.";

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/** The first instant a rule saved at `now` may start: exactly 14 times 24 hours later. */
export const earliestFeeRuleStart = (now: Date): Date =>
  new Date(now.getTime() + FEE_RULE_NOTICE_DAYS * DAY_MS);

/**
 * The earliest start a date-time field can offer. The field has no seconds, so the instant above
 * is rounded up to the next whole minute: a minute rounded down would be refused.
 */
export const earliestFeeRuleStartMinute = (now: Date): Date => {
  const exact = earliestFeeRuleStart(now).getTime();
  const intoMinute = exact % MINUTE_MS;
  return new Date(intoMinute === 0 ? exact : exact - intoMinute + MINUTE_MS);
};

/** The WIB wall clock of an instant as a date-time field value, YYYY-MM-DDTHH:mm. */
export const wibDateTimeInputValue = (instant: Date): string =>
  `${formatWibDateStamp(instant)}T${wibClockTimeOf(instant)}`;

/** A start as a sentence shows it, for example "3 Januari 2027 pukul 15.00 WIB". */
export const formatFeeRuleStart = (start: Date | string, language: AppLanguage): string =>
  `${formatWib(start, "longDateTime", language)} WIB`;

/** A start as a table cell shows it, for example "3 Jan 2027, 15.00 WIB". */
export const formatFeeRuleStartShort = (start: Date | string, language: AppLanguage): string =>
  `${formatWib(start, "shortDateTime", language)} WIB`;

/** The refusal of a start that is too early, naming the earliest start a save at `now` allows. */
export const feeRuleStartTooEarlyMessage = (now: Date): string => {
  const earliest = formatFeeRuleStart(earliestFeeRuleStartMinute(now), "id");
  return `${FEE_RULE_START_TOO_EARLY_MESSAGE} Paling cepat sekarang ${earliest}.`;
};
