"use client";

import { useSyncExternalStore } from "react";
import { useLanguage } from "@/components/language/language-context";
import { formatDateIn, formatWib, type DateFormatName } from "@/lib/dates/date-format";

const subscribeToNothing = () => () => {};

// The server cannot know the reader's zone, so the server HTML and hydration show WIB, and the
// browser then shows the device's own time. useSyncExternalStore makes that switch without a
// hydration mismatch.
export function LocalDate({ value, format }: { value: Date | string; format: DateFormatName }) {
  const language = useLanguage();
  const date = new Date(value);
  const isValid = !Number.isNaN(date.getTime());
  const text = useSyncExternalStore(
    subscribeToNothing,
    () => formatDateIn(date, format, undefined, language),
    () => formatWib(date, format, language),
  );
  if (!isValid) return <>—</>;
  return <time dateTime={date.toISOString()}>{text}</time>;
}

// A day with no clock time, shown as that day in WIB for every reader.
export function WibDate({ value, format }: { value: Date | string; format: DateFormatName }) {
  const language = useLanguage();
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return <>—</>;
  return <time dateTime={date.toISOString()}>{formatWib(date, format, language)}</time>;
}

// "30 Sep 2026 pukul 19.46", as the competition detail page writes a date and its time.
export function ShortDateWithTime({ value }: { value: Date | string }) {
  return (
    <>
      <LocalDate value={value} format="shortDate" /> <LocalDate value={value} format="timeOfDay" />
    </>
  );
}
