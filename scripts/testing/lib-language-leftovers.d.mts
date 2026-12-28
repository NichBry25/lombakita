/**
 * Types for lib-language-leftovers.mjs, so the TypeScript script that reads the word files and the
 * tests can use it. The .mjs file stays the implementation; this only describes its shape.
 */

/** The two sides of one text of the word files, and where it stands there. */
export type LanguagePair = { place: string; id: string; en: string };

export type Leftover = { place: string; english: string; texts: Set<string>; places: number };

export type SeedText = { page: string; text: string; reason: string };

export declare const VALUE_MARK: string;

export declare const singleSpaced: (text: string) => string;

export declare const markedPairsTooShortToCompare: (
  pairs: readonly LanguagePair[],
) => LanguagePair[];

export declare const indonesianPairFinder: (
  pairs: readonly LanguagePair[],
) => (text: string) => LanguagePair | null;

export declare const leftoversOf: (
  shownTexts: readonly string[],
  findPair: (text: string) => LanguagePair | null,
) => Leftover[];

export declare const withoutSeedTexts: (
  pageId: string,
  shownTexts: readonly string[],
  seedTexts: readonly SeedText[],
) => { kept: string[]; met: Set<SeedText> };

export declare function readShownTextsInPage(): { language: string; texts: string[] };
