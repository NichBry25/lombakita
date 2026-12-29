import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";

export const WIB_TIME_ZONE = "Asia/Jakarta";

type DateInput = Date | string | number;

type DateFormat = {
  options: Intl.DateTimeFormatOptions;
  withTime: boolean;
  // The words a language adds or changes in what its locale writes.
  finish?: Partial<Record<AppLanguage, (text: string) => string>>;
};

export const DATE_LOCALES: Record<AppLanguage, string> = { id: "id-ID", en: "en-GB" };

// The English locale can write "Sept" where every other short month has three letters. The word
// boundary leaves "September" whole.
const cutShortSeptember = (text: string) => text.replace(/\bSept\b/, "Sep");

export const spellShortMonth = (text: string, language: AppLanguage): string =>
  language === "en" ? cutShortSeptember(text) : text;

// The shapes the app shows dates in. A server component can hand a client component a name,
// never a function, so a site picks one of these instead of passing its own options.
const DATE_FORMATS = {
  numericDate: { options: {}, withTime: false },
  numericDateTime: { options: {}, withTime: true },
  shortDate: { options: { day: "numeric", month: "short", year: "numeric" }, withTime: false },
  shortDateTime: {
    options: {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    },
    withTime: true,
  },
  // A list, table or card writes "20 Nov 2026, 23.30" in Indonesian. A sentence or a detail row
  // writes "pukul", or "at" in English.
  shortDateTimeAt: {
    options: {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    },
    withTime: true,
    finish: {
      id: (text) => text.replace(", ", " pukul "),
      en: (text) => text.replace(", ", " at "),
    },
  },
  // The audit log keeps seconds so that events inside one minute stay in order.
  shortDateTimeSeconds: {
    options: {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    },
    withTime: true,
  },
  longDate: { options: { day: "numeric", month: "long", year: "numeric" }, withTime: false },
  longDateTime: {
    options: { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" },
    withTime: true,
  },
  dayMonth: { options: { day: "numeric", month: "long" }, withTime: false },
  // The time on its own, under a date shown large: "pukul 03.11" in Indonesian.
  timeOfDay: {
    options: { hour: "2-digit", minute: "2-digit" },
    withTime: true,
    finish: { id: (text) => `pukul ${text}`, en: (text) => `at ${text}` },
  },
  // The bare time, after a comma in a list row: "03.11" in Indonesian.
  clockTime: { options: { hour: "2-digit", minute: "2-digit" }, withTime: true },
  dayMonthShort: { options: { day: "2-digit", month: "short" }, withTime: false },
  dayMonthShortNumeric: { options: { day: "numeric", month: "short" }, withTime: false },
  yearOnly: { options: { year: "numeric" }, withTime: false },
  financeDateTime: {
    options: { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" },
    withTime: true,
    // A finance time is spelled out in full, never a relative phrase, because a transfer needs a
    // real date. Intl writes the separator in lower case. In Indonesian every other word the app
    // shows in a value position is capitalised, so this one is too. English keeps "at".
    finish: { id: (text) => text.replace(" pukul ", " Pukul ") },
  },
} satisfies Record<string, DateFormat>;

export type DateFormatName = keyof typeof DATE_FORMATS;

// timeZone undefined means the zone of the device the code runs on.
export const formatDateIn = (
  value: DateInput,
  format: DateFormatName,
  timeZone: string | undefined,
  language: AppLanguage = DEFAULT_APP_LANGUAGE,
): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const { options, withTime, finish } = DATE_FORMATS[format] as DateFormat;
  const zoned = { ...options, timeZone };
  const locale = DATE_LOCALES[language];
  const text = withTime
    ? date.toLocaleString(locale, zoned)
    : date.toLocaleDateString(locale, zoned);
  const spelled = spellShortMonth(text, language);
  const finishInLanguage = finish?.[language];
  return finishInLanguage ? finishInLanguage(spelled) : spelled;
};

// Emails, background jobs and file names have no reader's device to ask, so they use WIB.
export const formatWib = (
  value: DateInput,
  format: DateFormatName,
  language: AppLanguage = DEFAULT_APP_LANGUAGE,
): string => formatDateIn(value, format, WIB_TIME_ZONE, language);

export const formatWibDateStamp = (value: Date): string => {
  const stamp = new Intl.DateTimeFormat("en-CA", {
    timeZone: WIB_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
  // Intl writes a year below 1000 with fewer than four digits, which no date parser here reads.
  return stamp.padStart("YYYY-MM-DD".length, "0");
};
