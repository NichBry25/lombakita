"use client";

import type { ReactNode } from "react";
import { useLanguage } from "@/components/language/language-context";
import { wordsIn, type WordsByLanguage } from "@/lib/language/words";

// A string is shown as it is. A pair holds one name per language.
export type SkeletonName = string | WordsByLanguage<string>;

/**
 * The main element of a page skeleton, with its accessible name. A loading file cannot wait for the
 * language of the request, so the name is chosen here, where the language is already known.
 */
export function NamedSkeletonMain({
  name,
  className,
  children,
}: {
  name: SkeletonName | undefined;
  className: string;
  children: ReactNode;
}) {
  const language = useLanguage();
  const shownName = typeof name === "object" ? wordsIn(name, language) : name;

  return (
    <main className={className} aria-busy="true" aria-label={shownName}>
      {children}
    </main>
  );
}
