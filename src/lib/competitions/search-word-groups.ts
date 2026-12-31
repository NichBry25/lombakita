// The words a competition search reads as meaning the same in Indonesian and English. The words of a
// group are written in small letters and hold letters and spaces only, because a database search
// makes patterns of them. A term may stand in more than one group: "student" means both a "siswa"
// and a "mahasiswa", which do not mean each other.

// Every listing is a competition, so these words say nothing about which one is looked for.
const COMPETITION_SEARCH_WORDS: readonly string[] = [
  "competition",
  "competitions",
  "contest",
  "lomba",
  "kompetisi",
  "perlombaan",
];

// These words only join the words of a phrase, or announce the level that the word beside them
// names, so a listing can answer a query without holding them.
const FILLER_SEARCH_WORDS: readonly string[] = [
  "tingkat",
  "untuk",
  "dan",
  "di",
  "yang",
  "dengan",
  "dari",
  "pada",
  "for",
  "and",
  "of",
  "the",
  "in",
  "with",
  "level",
];

export const GENERAL_SEARCH_WORDS: readonly string[] = [
  ...COMPETITION_SEARCH_WORDS,
  ...FILLER_SEARCH_WORDS,
];

export const SEARCH_WORD_GROUPS: readonly (readonly string[])[] = [
  ["debate", "debat"],
  ["essay", "essays", "esai"],
  ["scientific paper", "scientific writing", "paper", "karya tulis ilmiah", "karya tulis", "kti"],
  ["olympiad", "olimpiade"],
  ["quiz", "quizzes", "quiz bowl", "kuis", "cerdas cermat"],
  ["speech", "public speaking", "pidato"],
  ["storytelling", "story telling", "bercerita", "mendongeng", "dongeng"],
  ["poetry", "poem", "puisi"],
  ["short story", "cerpen", "cerita pendek"],
  ["writing", "menulis", "penulisan"],
  ["singing", "menyanyi", "nyanyi"],
  ["dance", "dancing", "tari", "menari"],
  ["music", "musik"],
  ["photography", "photo", "fotografi", "foto"],
  ["drawing", "menggambar"],
  ["painting", "melukis", "lukis"],
  ["animation", "animasi"],
  ["design", "desain"],
  ["digital art", "seni digital"],
  ["performing arts", "seni pertunjukan"],
  ["infographic", "infographics", "infografis"],
  ["business", "bisnis"],
  ["business plan", "rencana bisnis"],
  ["business case", "kasus bisnis", "studi kasus"],
  ["entrepreneurship", "kewirausahaan"],
  ["marketing", "pemasaran"],
  ["finance", "keuangan"],
  ["accounting", "akuntansi"],
  ["economics", "ekonomi"],
  ["law", "hukum"],
  ["engineering", "teknik"],
  ["programming", "coding", "pemrograman"],
  ["product management", "manajemen produk"],
  ["research", "riset", "penelitian"],
  ["innovation", "inovasi"],
  ["science", "sains"],
  ["math", "maths", "mathematics", "matematika"],
  ["physics", "fisika"],
  ["chemistry", "kimia"],
  ["biology", "biologi"],
  ["health", "kesehatan"],
  ["robotics", "robotik", "robotika"],
  ["sports", "olahraga"],
  ["chess", "catur"],
  ["religious", "keagamaan"],
  ["presentation", "presentasi"],
  ["student", "students", "siswa", "pelajar"],
  ["student", "students", "mahasiswa"],
  ["school", "sekolah"],
  ["university", "universitas", "kampus"],
  ["national", "nasional"],
  ["international", "internasional"],
  ["free", "gratis"],
  ["online", "daring"],
  ["coloring", "colouring", "mewarnai"],
  ["english", "bahasa inggris", "inggris"],
  ["art", "arts", "seni"],
  ["fine arts", "fine art", "seni rupa"],
  ["creative writing", "penulisan kreatif", "menulis kreatif"],
  ["technology", "teknologi"],
  ["education", "pendidikan"],
  ["environment", "lingkungan"],
  ["high school", "sma"],
  ["cooking", "memasak"],
];

export type SearchTerm = {
  typed: string;
  // The term as the word list writes it, without the capitals and the end signs that were typed.
  // Null when it stands in no group or the query has too many words to expand.
  listedTerm: string | null;
  // The other words of the listed term's groups, none without a listed term.
  otherWords: readonly string[];
  isGeneral: boolean;
};

// Each term adds conditions to the database query, and the search of the site takes any number of
// words. A general word beside another word adds none, so it is not counted.
const MAX_EXPANDED_SPECIFIC_WORD_COUNT = 5;

// A control character separates words too, because Postgres text cannot hold a NUL.
const WORD_SEPARATOR_PATTERN = /[\s\p{Cc}]+/u;

const SIGNS_AT_WORD_ENDS_PATTERN = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

// The words of every group that holds the term, each once.
const readWordsOfGroupsHolding = (listedTerm: string): readonly string[] => {
  const groupsHoldingTerm = SEARCH_WORD_GROUPS.filter((group) => group.includes(listedTerm));
  return [...new Set(groupsHoldingTerm.flat())];
};

const groupWordsByListedTerm = new Map(
  SEARCH_WORD_GROUPS.flat().map(
    (listedTerm) => [listedTerm, readWordsOfGroupsHolding(listedTerm)] as const,
  ),
);

const LONGEST_LISTED_TERM_WORD_COUNT = Math.max(
  ...[...groupWordsByListedTerm.keys()].map((listedTerm) => listedTerm.split(" ").length),
);

// A query with no letters or digits (e.g. only punctuation like ";") carries no searchable
// term. Meilisearch normalizes it to an empty query and runs a placeholder search that returns
// the entire catalog — so such queries must never reach the search path, and must match no
// competition on the DB path.
export const hasSearchableQuery = (q: string | undefined): boolean =>
  Boolean(q && /[\p{L}\p{N}]/u.test(q));

/** The words of a typed query, without the pieces that hold no letter and no digit. */
export const splitSearchWords = (query: string): string[] =>
  query.split(WORD_SEPARATOR_PATTERN).filter(hasSearchableQuery);

const toComparedWord = (typedWord: string): string =>
  typedWord.toLowerCase().replace(SIGNS_AT_WORD_ENDS_PATTERN, "");

// The number of words in the longest listed term that begins at `start`, one when none does.
const readTermWordCount = (comparedWords: readonly string[], start: number): number => {
  const wordsLeft = comparedWords.length - start;
  const longestPossible = Math.min(LONGEST_LISTED_TERM_WORD_COUNT, wordsLeft);
  for (let wordCount = longestPossible; wordCount > 1; wordCount -= 1) {
    const candidate = comparedWords.slice(start, start + wordCount).join(" ");
    if (groupWordsByListedTerm.has(candidate)) return wordCount;
  }
  return 1;
};

/**
 * The terms of a typed query in order: a listed term of several words is one term, and every other
 * word is its own. A query of too many words to expand gives each word alone, with no other words.
 */
export const readSearchTerms = (query: string): SearchTerm[] => {
  const typedWords = splitSearchWords(query);
  const comparedWords = typedWords.map(toComparedWord);
  const specificWords = comparedWords.filter((word) => !GENERAL_SEARCH_WORDS.includes(word));
  const isExpandable = specificWords.length <= MAX_EXPANDED_SPECIFIC_WORD_COUNT;

  const terms: SearchTerm[] = [];
  let start = 0;
  while (start < typedWords.length) {
    const wordCount = isExpandable ? readTermWordCount(comparedWords, start) : 1;
    const typed = typedWords.slice(start, start + wordCount).join(" ");
    const compared = comparedWords.slice(start, start + wordCount).join(" ");
    const groupWords = isExpandable ? groupWordsByListedTerm.get(compared) : undefined;
    const listedTerm = groupWords ? compared : null;
    const otherWords = (groupWords ?? []).filter((word) => word !== compared);
    const isGeneral = GENERAL_SEARCH_WORDS.includes(compared);
    terms.push({ typed, listedTerm, otherWords, isGeneral });
    start += wordCount;
  }
  return terms;
};

/** True when a term of the query is also found by the other words of its groups. */
export const isExpandedQuery = (query: string): boolean =>
  readSearchTerms(query).some((term) => term.otherWords.length > 0);

/** The terms without the general words, or all of them when the query holds only general words. */
export const requiredSearchTerms = (terms: readonly SearchTerm[]): readonly SearchTerm[] => {
  const specificTerms = terms.filter((term) => !term.isGeneral);
  return specificTerms.length > 0 ? specificTerms : terms;
};
