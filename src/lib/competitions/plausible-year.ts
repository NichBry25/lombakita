export const EARLIEST_PLAUSIBLE_YEAR = 2000;
export const LATEST_PLAUSIBLE_YEAR = 2100;

const isPlausibleYear = (year: number): boolean =>
  year >= EARLIEST_PLAUSIBLE_YEAR && year <= LATEST_PLAUSIBLE_YEAR;

/** Judges a typed date or datetime value by the digits before its first hyphen. Empty passes. */
export const hasImplausibleTypedYear = (value: string): boolean => {
  if (value === "") return false;
  const [year] = value.split("-");
  return !isPlausibleYear(Number(year));
};

/** Judges an instant by its UTC year. */
export const hasImplausibleUtcYear = (moment: Date): boolean =>
  !isPlausibleYear(moment.getUTCFullYear());
