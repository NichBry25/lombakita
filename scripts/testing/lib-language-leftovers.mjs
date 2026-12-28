/*
 * Which texts of an English page are Indonesian texts of the word files.
 *
 * Only a text that the word files hold counts, never a guess by Indonesian words, because the
 * people of the seeds write in Indonesian too.
 */

/** Stands in the text of a word function wherever a value goes. */
export const VALUE_MARK = "\uE000";

// A shorter fixed piece does not tell one sentence from another.
const MINIMUM_FIXED_LETTERS_AND_DIGITS = 12;

export const singleSpaced = (text) => text.replace(/\s+/g, " ").trim();

const lettersAndDigitsIn = (text) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;

const escapedForPattern = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The whole shape of a text with marks, or null when its fixed pieces are too short. */
const shapeOf = (markedText) => {
  const fixedPieces = markedText.split(VALUE_MARK);
  const longest = Math.max(...fixedPieces.map(lettersAndDigitsIn));
  if (longest < MINIMUM_FIXED_LETTERS_AND_DIGITS) return null;
  return new RegExp(`^${fixedPieces.map(escapedForPattern).join(".*?")}$`, "su");
};

const englishTextsOf = (pairs) => new Set(pairs.map((pair) => singleSpaced(pair.en)));

/** The pairs whose text with marks is compared with no page, its fixed pieces being too short. */
export const markedPairsTooShortToCompare = (pairs) => {
  const englishTexts = englishTextsOf(pairs);
  return pairs.filter((pair) => {
    const indonesian = singleSpaced(pair.id);
    if (!indonesian.includes(VALUE_MARK) || englishTexts.has(indonesian)) return false;
    return shapeOf(indonesian) === null;
  });
};

/**
 * Returns a function that gives the pair whose Indonesian side a single-spaced text is, or null.
 * A text that stands on an English side of any pair is English. Where several places hold the same
 * Indonesian text, the first pair wins.
 */
export const indonesianPairFinder = (pairs) => {
  const englishTexts = englishTextsOf(pairs);
  const wholeTexts = new Map();
  const shapes = [];

  for (const pair of pairs) {
    const indonesian = singleSpaced(pair.id);
    if (englishTexts.has(indonesian)) continue;
    if (!indonesian.includes(VALUE_MARK)) {
      if (!wholeTexts.has(indonesian)) wholeTexts.set(indonesian, pair);
      continue;
    }
    const shape = shapeOf(indonesian);
    if (shape) shapes.push({ shape, pair });
  }

  return (text) => {
    if (englishTexts.has(text)) return null;
    const whole = wholeTexts.get(text);
    if (whole) return whole;
    return shapes.find(({ shape }) => shape.test(text))?.pair ?? null;
  };
};

/** One entry for each place in the word files, with how many places of the page show its text. */
export const leftoversOf = (shownTexts, findPair) => {
  const byPlace = new Map();

  for (const shownText of shownTexts) {
    const text = singleSpaced(shownText);
    const pair = findPair(text);
    if (!pair) continue;
    if (!byPlace.has(pair.place)) {
      byPlace.set(pair.place, { place: pair.place, english: pair.en, texts: new Set(), places: 0 });
    }
    const leftover = byPlace.get(pair.place);
    leftover.texts.add(text);
    leftover.places += 1;
  }

  return [...byPlace.values()];
};

/** Takes out the texts that a list names for this page, and says which entries were met. */
export const withoutSeedTexts = (pageId, shownTexts, seedTexts) => {
  const entriesOfPage = seedTexts.filter((entry) => entry.page === pageId);
  const met = new Set();

  const kept = shownTexts.filter((shownText) => {
    const text = singleSpaced(shownText);
    const entry = entriesOfPage.find((candidate) => candidate.text === text);
    if (!entry) return true;
    met.add(entry);
    return false;
  });

  return { kept, met };
};

/**
 * Runs inside the page, so it reads nothing from this module. Gives the language of the document and
 * every text the page shows or speaks, once for each place that carries it.
 */
export function readShownTextsInPage() {
  const isRendered = (target, styled) =>
    target.getClientRects().length > 0 && getComputedStyle(styled).visibility !== "hidden";
  const range = document.createRange();
  const texts = [];

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!node.textContent.trim() || parent.closest("script, style, noscript, template")) continue;
    // An option has no box of its own, so its select stands for it.
    const select = parent.closest("select");
    range.selectNodeContents(node);
    const shown = select ? isRendered(select, select) : isRendered(range, parent);
    if (shown) texts.push(node.textContent);
  }

  const attributes = ["aria-label", "placeholder", "title", "alt"];
  const selector = attributes.map((name) => `body [${name}]`).join(", ");
  for (const element of document.querySelectorAll(selector)) {
    const box = element.closest("select") ?? element;
    if (!isRendered(box, box)) continue;
    for (const name of attributes) {
      const value = element.getAttribute(name);
      if (value) texts.push(value);
    }
  }

  texts.push(document.title);
  return { language: document.documentElement.lang, texts };
}
