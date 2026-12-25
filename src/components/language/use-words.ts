"use client";

import { wordsIn, type WordsByLanguage } from "@/lib/language/words";
import { useLanguage } from "./language-context";

export function useWords<Words>(words: WordsByLanguage<Words>): Words {
  const language = useLanguage();
  return wordsIn(words, language);
}
