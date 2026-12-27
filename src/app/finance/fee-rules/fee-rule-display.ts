// Presentation helpers for the fee-rule surface, shared by the server page's table and the client
// form's preview so a rate never reads one way in the list and another in the editor.

import { DATE_LOCALES } from "@/lib/dates/date-format";
import { CURRENCY_EXPONENTS, isSupportedCurrency } from "@/lib/finance/money";
import type { AppLanguage } from "@/lib/language/app-languages";

// Re-exported so the two fee-rule surfaces keep one import, while the shared definition lives
// where a second feature can reach it without importing across route segments.
export { formatBasisPoints } from "@/lib/finance/fee-display";

/**
 * A stored minor-unit amount as currency text.
 *
 * Reads the currency's exponent rather than assuming zero: an amount is meaningless without it
 * (see `@/lib/finance/money`), and hard-coding IDR's exponent here is exactly the drift that
 * convention exists to prevent.
 */
export const formatMinorUnits = (
  amount: number,
  currency: string,
  language: AppLanguage,
): string => {
  const exponent = isSupportedCurrency(currency) ? CURRENCY_EXPONENTS[currency] : 0;
  const major = amount / 10 ** exponent;

  return `${currency} ${major.toLocaleString(DATE_LOCALES[language], {
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
  })}`;
};
