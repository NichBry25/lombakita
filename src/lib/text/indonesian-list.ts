// The separators of a list. Indonesian: "A", "A dan B", "A, B, dan C". English: "A", "A and B",
// "A, B and C". Client-safe.
import type { AppLanguage } from "@/lib/language/app-languages";

/** The text that goes before the item at index of a list of count items. */
export const separatorBefore = (index: number, count: number, language: AppLanguage): string => {
  if (index === 0) return "";
  if (index < count - 1) return ", ";
  if (language === "en") return " and ";
  return count === 2 ? " dan " : ", dan ";
};
