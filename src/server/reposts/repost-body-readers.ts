import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import { cleanRepostLink } from "@/server/reposts/repost-link-key";
import { isCalendarDate, isClockTime } from "@/server/reposts/repost-wib";

export type Body = Record<string, unknown>;

/** The request key a refusal is filed under, and the words the form prints for that field. */
export type FieldRef = { key: string; label: string };

export type DateAndTime = { date: string; time: string | null };

const MAX_URL_LENGTH = 2048;

const SENTENCES = REPOST_VALUE_WORDS.id;

export const isBody = (value: unknown): value is Body =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The database cannot store this character in a text.
export const assertNoNulCharacter = (text: string, ref: FieldRef): void => {
  if (!text.includes("\u0000")) return;
  throw invalidRepostValue(ref.key, SENTENCES.notValid(ref.label));
};

export const readText = (
  source: Body,
  property: string,
  ref: FieldRef,
  maxLength: number,
): string | null => {
  const raw = source[property];
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") throw invalidRepostValue(ref.key, `${ref.label} harus berupa teks.`);
  assertNoNulCharacter(raw, ref);
  const trimmed = raw.trim();
  if (trimmed.length > maxLength) {
    throw invalidRepostValue(ref.key, SENTENCES.limited.too_long(ref.label, maxLength), {
      reason: "too_long",
      limit: maxLength,
    });
  }
  return trimmed === "" ? null : trimmed;
};

export const readLink = (source: Body, property: string, ref: FieldRef): string | null => {
  const text = readText(source, property, ref, MAX_URL_LENGTH);
  if (text === null) return null;
  const link = cleanRepostLink(text);
  if (link === null) {
    throw invalidRepostValue(ref.key, SENTENCES.named.not_a_web_link(ref.label), {
      reason: "not_a_web_link",
    });
  }
  return link;
};

/** The link readLink gives for this text, or null when it refuses it. */
export const acceptedLinkOf = (text: string): string | null => {
  try {
    return readLink({ link: text }, "link", { key: "link", label: "Tautan" });
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    return null;
  }
};

export const readDate = (source: Body, property: string, ref: FieldRef): string | null => {
  const text = readText(source, property, ref, 10);
  if (text === null) return null;
  if (!isCalendarDate(text)) {
    throw invalidRepostValue(ref.key, SENTENCES.named.not_a_date(ref.label), {
      reason: "not_a_date",
    });
  }
  return text;
};

export const readWholeNumber = (
  source: Body,
  property: string,
  ref: FieldRef,
  max: number,
): number | null => {
  const raw = source[property];
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > max) {
    throw invalidRepostValue(ref.key, SENTENCES.named.not_a_whole_number(ref.label), {
      reason: "not_a_whole_number",
    });
  }
  return raw;
};

export const readChoice = <T extends string>(
  source: Body,
  property: string,
  ref: FieldRef,
  allowed: readonly T[],
): T | null => {
  const raw = source[property];
  if (raw === null || raw === undefined || raw === "") return null;
  const choice = allowed.find((candidate) => candidate === raw);
  if (choice === undefined) {
    throw invalidRepostValue(ref.key, `${ref.label} bukan pilihan yang tersedia.`);
  }
  return choice;
};

/** A date with an optional clock time, as { date, time }. No date reads as no value. */
export const readDateAndTime = (
  source: Body,
  property: string,
  ref: FieldRef,
): DateAndTime | null => {
  const raw = source[property];
  if (raw === null || raw === undefined) return null;
  if (!isBody(raw)) throw invalidRepostValue(ref.key, `${ref.label} tidak valid.`);
  const date = readDate(raw, "date", ref);
  if (date === null) return null;
  const time = readText(raw, "time", ref, 5);
  if (time !== null && !isClockTime(time)) {
    throw invalidRepostValue(ref.key, SENTENCES.named.not_a_time(ref.label), {
      reason: "not_a_time",
    });
  }
  return { date, time };
};
