import { isPaidCompetition } from "@/lib/competitions/paid-competition";
import { formatRupiah } from "@/lib/finance/payment-display";

export type CompetitionCardFeeFacts =
  | {
      kind: "cabang";
      // The lowest price any cabang states today, 0 for a free one, null when none states one.
      lowestPriceToday: number | null;
      everyCabangStatesPrice: boolean;
      statedPricesAllEqual: boolean;
    }
  | { kind: "hosted"; amount: number | null; currency: string | null };

// Cabang prices are stored in whole rupiah. A priced hosted competition that holds no cabang
// always carries a currency, so the fallback for a missing one is unreachable and matches the
// detail page.
const RUPIAH = "IDR";

const FREE_TEXT = "Gratis";

const cabangPriceText = (amount: number): string =>
  amount === 0 ? FREE_TEXT : formatRupiah(amount, RUPIAH);

const cabangFeeText = (facts: Extract<CompetitionCardFeeFacts, { kind: "cabang" }>): string => {
  if (facts.lowestPriceToday === null) return "Biaya tidak disebut";
  const priceText = cabangPriceText(facts.lowestPriceToday);
  if (facts.everyCabangStatesPrice && facts.statedPricesAllEqual) return priceText;
  return `Mulai ${priceText}`;
};

const hostedFeeText = (facts: Extract<CompetitionCardFeeFacts, { kind: "hosted" }>): string => {
  if (facts.amount === null || !isPaidCompetition(facts.amount)) return FREE_TEXT;
  return formatRupiah(facts.amount, facts.currency ?? RUPIAH);
};

/** The fee line of a listing card. */
export const competitionCardFeeText = (facts: CompetitionCardFeeFacts): string =>
  facts.kind === "cabang" ? cabangFeeText(facts) : hostedFeeText(facts);
