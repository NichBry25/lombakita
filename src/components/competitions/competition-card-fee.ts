import { isPaidCompetition } from "@/lib/competitions/paid-competition";
import { formatRupiah } from "@/lib/finance/payment-display";
import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_CARD_WORDS } from "@/lib/language/words/competition-card-words";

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

const cabangPriceText = (amount: number, language: AppLanguage): string =>
  amount === 0
    ? wordsIn(COMPETITION_CARD_WORDS, language).free
    : formatRupiah(amount, RUPIAH, language);

const cabangFeeText = (
  facts: Extract<CompetitionCardFeeFacts, { kind: "cabang" }>,
  language: AppLanguage,
): string => {
  const words = wordsIn(COMPETITION_CARD_WORDS, language);
  if (facts.lowestPriceToday === null) return words.feeNotStated;
  const priceText = cabangPriceText(facts.lowestPriceToday, language);
  if (facts.everyCabangStatesPrice && facts.statedPricesAllEqual) return priceText;
  return words.lowestPrice(priceText);
};

const hostedFeeText = (
  facts: Extract<CompetitionCardFeeFacts, { kind: "hosted" }>,
  language: AppLanguage,
): string => {
  if (facts.amount === null || !isPaidCompetition(facts.amount)) {
    return wordsIn(COMPETITION_CARD_WORDS, language).free;
  }
  return formatRupiah(facts.amount, facts.currency ?? RUPIAH, language);
};

/** The fee line of a listing card. */
export const competitionCardFeeText = (
  facts: CompetitionCardFeeFacts,
  language: AppLanguage = DEFAULT_APP_LANGUAGE,
): string =>
  facts.kind === "cabang" ? cabangFeeText(facts, language) : hostedFeeText(facts, language);
