// What staff and the poster are told to check in a proposal that is otherwise filled in.

import { formatWibDateStamp } from "@/lib/dates/date-format";
import { isClosedBefore } from "@/server/instagram-worker/instagram-post-checks";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";

/**
 * The last day of the prices of a cabang whose every price has ended before today in WIB while its
 * registration is still open, or null.
 */
export const pricesOverSince = (category: RepostCabangInput, now: Date): string | null => {
  if (category.feeState !== "stated" || isClosedBefore(category, now)) return null;
  const today = formatWibDateStamp(now);
  const isPastDay = (day: string | null): day is string => day !== null && day < today;
  const lastDays = category.feeWaves.map((wave) => wave.endsOn);
  if (!lastDays.every(isPastDay)) return null;
  return lastDays.sort().at(-1) ?? null;
};

/** cabangTitle is null when the proposal has one cabang, and lastDay is YYYY-MM-DD. */
export type PricesOver = { cabangTitle: string | null; lastDay: string };

export const pricesOverOf = (categories: readonly RepostCabangInput[], now: Date): PricesOver[] =>
  categories.flatMap((category) => {
    const lastDay = pricesOverSince(category, now);
    if (lastDay === null) return [];
    const cabangTitle = categories.length > 1 ? category.title : null;
    return [{ cabangTitle, lastDay }];
  });

// "harapan" is a rank only behind "juara" or in front of a number, because alone it means a hope.
const RANK_GROUPS = [
  {
    word: "harapan",
    printed:
      /(?<![\p{L}\p{N}])(?:juara[ \t\u00a0]+harapan|harapan[ \t\u00a0]*\d+|harapan[ \t\u00a0]+(?:III|II|I|satu|dua|tiga)(?![\p{L}\p{N}]))/iu,
  },
  { word: "favorit", printed: /(?<![\p{L}\p{N}])juara[ \t\u00a0]+favorit/iu },
] as const;

/**
 * The Harapan and Favorit ranks of the caption that no prize row of any cabang names, each group
 * once, as the caption prints it first.
 */
export const ranksNotInPrizes = (
  caption: string,
  categories: readonly RepostCabangInput[],
): string[] => {
  const rows = categories.flatMap(({ prizes }) => prizes ?? []);
  const rowTexts = rows.map(({ title, description }) => `${title} ${description}`.toLowerCase());
  return RANK_GROUPS.flatMap(({ word, printed }) => {
    if (rowTexts.some((text) => text.includes(word))) return [];
    const [firstMatch] = printed.exec(caption) ?? [];
    return firstMatch === undefined ? [] : [firstMatch];
  });
};
