// How a platform fee RATE reads to a human, shared by every surface that shows one.
//
// Lifted out of the fee-rule admin route once a second segment needed it: the institution's own fee
// statement renders the rate that was snapshotted onto each accrual, and importing a helper across
// route segments couples two features that have no reason to know about each other.

import { DATE_LOCALES } from "@/lib/dates/date-format";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { SERVICE_FEE_WORDS } from "@/lib/language/words/service-fee-words";

// 250 basis points reads as "2,5%" in Indonesian and "2.5%" in English, with no trailing zero on a
// whole percent. The stored unit is basis points; this is the only place it becomes a percentage.
export const formatBasisPoints = (basisPoints: number, language: AppLanguage): string => {
  const percent = basisPoints / 100;

  return `${percent.toLocaleString(DATE_LOCALES[language], { maximumFractionDigits: 2 })}%`;
};

type DescribedFeeTerms = {
  basisPoints: number;
  flatAmount: number;
  minimumFeeAmount: number | null;
  maximumFeeAmount: number | null;
  currency: string;
};

// One line naming every part of a rule that is set: "2,5% + Rp 1.000, minimal Rp 5.000, maksimal
// Rp 50.000".
export const describeFeeTerms = (terms: DescribedFeeTerms, language: AppLanguage): string => {
  const words = wordsIn(SERVICE_FEE_WORDS, language).rateLine;
  const amountText = (amount: number) => formatRupiah(amount, terms.currency, language);
  let line = formatBasisPoints(terms.basisPoints, language);

  if (terms.flatAmount > 0) {
    line += ` + ${amountText(terms.flatAmount)}`;
  }
  if (terms.minimumFeeAmount !== null) {
    line += words.minimum(amountText(terms.minimumFeeAmount));
  }
  if (terms.maximumFeeAmount !== null) {
    line += words.maximum(amountText(terms.maximumFeeAmount));
  }

  return line;
};
