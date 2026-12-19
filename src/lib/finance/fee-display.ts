// How a platform fee RATE reads to a human, shared by every surface that shows one.
//
// Lifted out of the fee-rule admin route once a second segment needed it: the institution's own fee
// statement renders the rate that was snapshotted onto each accrual, and importing a helper across
// route segments couples two features that have no reason to know about each other.

import { formatRupiah } from "@/lib/finance/payment-display";

// 250 basis points reads as "2,5%": Indonesian decimal comma, and no trailing ",0" on a whole
// percent. The stored unit is basis points; this is the only place it becomes a percentage.
export const formatBasisPoints = (basisPoints: number): string => {
  const percent = basisPoints / 100;

  return `${percent.toLocaleString("id-ID", { maximumFractionDigits: 2 })}%`;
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
export const describeFeeTerms = (terms: DescribedFeeTerms): string => {
  let line = formatBasisPoints(terms.basisPoints);

  if (terms.flatAmount > 0) {
    line += ` + ${formatRupiah(terms.flatAmount, terms.currency)}`;
  }
  if (terms.minimumFeeAmount !== null) {
    line += `, minimal ${formatRupiah(terms.minimumFeeAmount, terms.currency)}`;
  }
  if (terms.maximumFeeAmount !== null) {
    line += `, maksimal ${formatRupiah(terms.maximumFeeAmount, terms.currency)}`;
  }

  return line;
};
