import { formatWibDateStamp } from "@/lib/dates/date-format";

const MINIMUM_LEGAL_VERSION = { major: 2, minor: 0 };
const ADULT_AGE_IN_YEARS = 18;
const VERSION_PATTERN = /^(\d+)\.(\d+)(\.\d+)*$/;
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2}-\d{2})$/;

export const legalVersionCoversPublicWinners = (version: string | null): boolean => {
  if (version === null) return false;
  const match = VERSION_PATTERN.exec(version);
  if (!match) return false;

  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major !== MINIMUM_LEGAL_VERSION.major) return major > MINIMUM_LEGAL_VERSION.major;
  return minor >= MINIMUM_LEGAL_VERSION.minor;
};

const firstWordOf = (fullName: string): string => fullName.trim().split(/\s+/)[0] ?? "";

const isAdultOnWibDay = (dateOfBirth: string, wibDay: string): boolean => {
  const match = DATE_ONLY_PATTERN.exec(dateOfBirth);
  if (!match) return false;

  const eighteenthBirthday = `${Number(match[1]) + ADULT_AGE_IN_YEARS}-${match[2]}`;
  return wibDay >= eighteenthBirthday;
};

// A null time fails closed to the first name, because the age cannot be placed without it.
export const publicWinnerNameFor = (
  fullName: string,
  dateOfBirth: string,
  firstPublishedAt: Date | null,
): string => {
  if (firstPublishedAt === null) return firstWordOf(fullName);

  const wibDay = formatWibDateStamp(firstPublishedAt);
  if (isAdultOnWibDay(dateOfBirth, wibDay)) return fullName;
  return firstWordOf(fullName);
};
