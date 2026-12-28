/*
 * Prints one JSON object: every pair of an Indonesian and an English text of the word files, the
 * places whose word function gave no text, and the pages that have no English.
 *
 * The walk of the English pages runs this as a process of its own, because a file that runs through
 * tsx carries extra names into the functions it hands to the browser.
 *
 *   node --import tsx scripts/testing/print-language-pairs.ts
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PUBLIC_PAGES_WITHOUT_ENGLISH } from "../../src/lib/language/english-address";
import { VALUE_MARK, type LanguagePair } from "./lib-language-leftovers.mjs";

export type CollectedPairs = { pairs: LanguagePair[]; placesWithoutText: string[] };

const WORDS_FOLDER = "src/lib/language/words";
const WORD_FILE_ENDING = "-words.ts";

// A number that no page shows by chance, however a word function groups its digits.
const NUMBER_MARK = 7_777_777;
const WRITTEN_NUMBER_MARK = /7(?:[.,\u00a0 ]?7){6}/g;

const MARKS_BY_KIND: readonly unknown[] = [
  VALUE_MARK,
  [VALUE_MARK],
  NUMBER_MARK,
  new Proxy({}, { get: () => VALUE_MARK }),
];

// What a function writes when it was handed a value of the wrong kind.
const SIGN_OF_A_WRONG_VALUE = /undefined|NaN|\[object |Invalid Date/;

const textOfCall = (wordFunction: (...values: unknown[]) => unknown, mark: unknown) => {
  try {
    const values = Array.from({ length: wordFunction.length }, () => mark);
    const written = wordFunction(...values);
    if (typeof written !== "string" || SIGN_OF_A_WRONG_VALUE.test(written)) return null;
    return written.replace(WRITTEN_NUMBER_MARK, VALUE_MARK);
  } catch {
    return null;
  }
};

/** The text of a word entry, with a mark in place of each value, or null when it gives none. */
const textOf = (entry: unknown): string | null => {
  if (typeof entry === "string") return entry;
  if (typeof entry !== "function") return null;

  for (const mark of MARKS_BY_KIND) {
    const written = textOfCall(entry as (...values: unknown[]) => unknown, mark);
    if (written !== null) return written;
  }
  return null;
};

const addPairs = (
  indonesian: unknown,
  english: unknown,
  place: string,
  collected: CollectedPairs,
): void => {
  if (typeof indonesian === "string" || typeof indonesian === "function") {
    const id = textOf(indonesian);
    const en = textOf(english);
    if (id === null || en === null) collected.placesWithoutText.push(place);
    else collected.pairs.push({ place, id, en });
    return;
  }
  if (typeof indonesian !== "object" || indonesian === null) return;

  const englishEntries = english as Record<string, unknown>;
  for (const [key, entry] of Object.entries(indonesian)) {
    addPairs(entry, englishEntries[key], `${place}.${key}`, collected);
  }
};

const isWordObject = (value: unknown): value is { id: unknown; en: unknown } =>
  typeof value === "object" && value !== null && "id" in value && "en" in value;

/** The pairs of every word object among the exports of one word file. */
export const pairsOfExports = (
  fileName: string,
  exported: Record<string, unknown>,
): CollectedPairs => {
  const collected: CollectedPairs = { pairs: [], placesWithoutText: [] };
  const fileStem = fileName.replace(/\.ts$/, "");

  for (const [exportName, value] of Object.entries(exported)) {
    if (!isWordObject(value)) continue;
    addPairs(value.id, value.en, `${fileStem}:${exportName}`, collected);
  }

  if (collected.pairs.length === 0) {
    throw new Error(`${fileName} gives no pair of texts, so nothing of it would be compared`);
  }
  return collected;
};

/** Reads the folder, so that a new word file is covered on the day it lands. */
export const pairsOfFolder = async (folder: string): Promise<CollectedPairs> => {
  const collected: CollectedPairs = { pairs: [], placesWithoutText: [] };
  const fileNames = readdirSync(folder).filter((name) => name.endsWith(WORD_FILE_ENDING));

  for (const fileName of fileNames.sort()) {
    const fileUrl = pathToFileURL(join(folder, fileName)).href;
    const loaded = await import(fileUrl);
    // Under plain tsx the named exports of a word file can arrive under `default` only.
    const exported = { ...loaded.default, ...loaded };
    const ofFile = pairsOfExports(fileName, exported);
    collected.pairs.push(...ofFile.pairs);
    collected.placesWithoutText.push(...ofFile.placesWithoutText);
  }

  return collected;
};

async function printLanguagePairs(): Promise<void> {
  const collected = await pairsOfFolder(join(process.cwd(), WORDS_FOLDER));
  const printed = { ...collected, pagesWithoutEnglish: PUBLIC_PAGES_WITHOUT_ENGLISH };
  process.stdout.write(JSON.stringify(printed));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) void printLanguagePairs();
