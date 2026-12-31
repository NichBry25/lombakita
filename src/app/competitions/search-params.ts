import { parseAudienceFilterParam } from "@/lib/competitions/audiences";
import { isCompetitionLocation } from "@/lib/competitions/locations";
import { isCompetitionTopic } from "@/lib/competitions/topics";
import {
  FEE_HIGHEST,
  FEE_LOWEST,
  FULL_FEE_RANGE,
  readFeeRange,
  type FeeRange,
} from "@/lib/competitions/fee-range";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_LIST_WORDS } from "@/lib/language/words/competition-list-words";
import { chosenRowsText } from "@/lib/pagination/page-size";
import type { PublicListingFilters } from "@/server/competitions/competition-public-service";
import type { CompetitionAudience, CompetitionTopic } from "@/server/db/schema";
import {
  FULL_TEAM_RANGE,
  TEAM_SIZE_HIGHEST,
  TEAM_SIZE_LOWEST,
  readTeamRange,
  type TeamRange,
} from "@/lib/competitions/team-range";

/**
 * The listing's query string, in one place.
 *
 * The page reads these on the server, the filter row writes them from the client, and the search
 * form carries them through a submit. Three readers of one shape is exactly where a silently
 * dropped parameter comes from, so the shape and the link builder live together here.
 */
export type CompetitionSearchParams = {
  q?: string;
  // The picked topics in the order picked, from a repeated `topic` parameter. Only known tokens.
  topic?: CompetitionTopic[];
  mode?: string;
  status?: string;
  teamSize?: string;
  teamMin?: string;
  teamMax?: string;
  location?: string;
  audience?: string;
  feeMin?: string;
  feeMax?: string;
  sort?: string;
  page?: string;
  // The rows a page shows. A search or a filter keeps it and drops the page.
  baris?: string;
};

/**
 * What Next actually hands a page, before anything narrows it.
 *
 * A repeated query parameter (`?q=a&q=b`) arrives as an ARRAY, not a string, and nothing in the
 * type system says so unless the page says so: declaring the fields as `string` compiles and then
 * hands an array to code that calls `.trim()` on it. The route handler at `/api/v1/competitions`
 * never had this problem because `URLSearchParams.get` returns the first value and drops the rest.
 * This is the same shape `institution/[institutionSlug]/(workspace)/audit-log/page.tsx` already declares.
 */
export type RawCompetitionSearchParams = Record<string, string | string[] | undefined>;

/** The first value of a repeated parameter — what `URLSearchParams.get` returns on the API path. */
const firstValue = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

// Each word of the search for programs adds a condition to the query.
export const SEARCH_TEXT_MAX_LENGTH = 100;

export const readSearchTextParam = (value: string | string[] | undefined): string | undefined => {
  const text = firstValue(value);
  if (text === undefined || text.length <= SEARCH_TEXT_MAX_LENGTH) return text;
  const cutText = text.slice(0, SEARCH_TEXT_MAX_LENGTH);
  // The first half of a surrogate pair is no character by itself.
  return cutText.replace(/[\uD800-\uDBFF]$/, "");
};

/** Every known topic token of a repeated `topic` parameter, once each, in the order given. */
const readTopicParam = (value: string | string[] | undefined): CompetitionTopic[] => {
  const values = Array.isArray(value) ? value : [value];
  const known = values.filter(isCompetitionTopic);
  return [...new Set(known)];
};

/**
 * Narrows the raw query string to the shape the rest of the page is written against.
 *
 * One place widens, one place narrows. Every consumer below — the filter row, the link builder,
 * the search form — keeps working with plain strings and cannot be handed an array by surprise.
 */
export const readCompetitionSearchParams = (
  raw: RawCompetitionSearchParams,
): CompetitionSearchParams => ({
  q: readSearchTextParam(raw.q),
  topic: readTopicParam(raw.topic),
  mode: firstValue(raw.mode),
  status: firstValue(raw.status),
  teamSize: firstValue(raw.teamSize),
  teamMin: firstValue(raw.teamMin),
  teamMax: firstValue(raw.teamMax),
  location: firstValue(raw.location),
  audience: firstValue(raw.audience),
  feeMin: firstValue(raw.feeMin),
  feeMax: firstValue(raw.feeMax),
  sort: firstValue(raw.sort),
  page: firstValue(raw.page),
  baris: chosenRowsText(raw.baris) || undefined,
});

/** Every value a search carries except the search term, which the search form owns through its own input. */
export const CARRIED_FILTERS = [
  "topic",
  "mode",
  "status",
  "teamSize",
  "teamMin",
  "teamMax",
  "location",
  "audience",
  "feeMin",
  "feeMax",
  "sort",
  "baris",
] as const;

/**
 * Where a listing lives: its path, and the parameters its address always carries beside the
 * filters. An organizer's public page is a listing too, and keeps `tampilan=publik` while its
 * owner previews it.
 */
export type ListingAddress = { path: string; fixedParams?: Record<string, string> };

export const COMPETITIONS_LISTING: ListingAddress = { path: "/competitions" };

/**
 * The query string for `params` with `overrides` applied, without the leading question mark.
 *
 * An override set to `undefined` removes the parameter, which is how a filter is cleared and how a
 * filter change drops the page number it invalidated.
 */
const competitionsQuery = (
  params: CompetitionSearchParams,
  overrides: Partial<CompetitionSearchParams>,
  fixedParams: Record<string, string>,
): string => {
  const merged = { ...params, ...overrides };
  const query = new URLSearchParams(fixedParams);

  for (const [key, value] of Object.entries(merged)) {
    if (Array.isArray(value)) {
      for (const item of value) query.append(key, item);
    } else if (value) {
      query.set(key, value);
    }
  }

  return query.toString();
};

/** The listing URL for `params` with `overrides` applied. */
export const competitionsHref = (
  params: CompetitionSearchParams,
  overrides: Partial<CompetitionSearchParams> = {},
  listing: ListingAddress = COMPETITIONS_LISTING,
): string => {
  const serialized = competitionsQuery(params, overrides, listing.fixedParams ?? {});
  return serialized ? `${listing.path}?${serialized}` : listing.path;
};

/** The listing URL with the search and every filter cleared. The rows the reader chose stay, the page goes. */
export const clearedListingHref = (
  params: CompetitionSearchParams,
  listing: ListingAddress = COMPETITIONS_LISTING,
): string => competitionsHref({ baris: params.baris }, {}, listing);

/** What the listing service is asked for by an address: every filter, and the page it names. */
export const listingFiltersOf = (params: CompetitionSearchParams): PublicListingFilters => ({
  q: params.q,
  topics: params.topic,
  mode: params.mode,
  status: params.status,
  teamSize: params.teamSize,
  teamMin: params.teamMin,
  teamMax: params.teamMax,
  feeMin: params.feeMin,
  feeMax: params.feeMax,
  location: params.location,
  audience: params.audience,
  sort: params.sort,
  page: params.page ? Number.parseInt(params.page, 10) : 1,
});

/** The address parameters for a range. An end at the end of the track is left out. */
export const teamRangeToParams = (
  range: TeamRange,
): Pick<CompetitionSearchParams, "teamMin" | "teamMax"> => ({
  teamMin: range.min > TEAM_SIZE_LOWEST ? String(range.min) : undefined,
  teamMax: range.max < TEAM_SIZE_HIGHEST ? String(range.max) : undefined,
});

const describeTeamRangeStart = (size: number, language: AppLanguage): string =>
  size === TEAM_SIZE_LOWEST ? wordsIn(COMPETITION_LIST_WORDS, language).individual : String(size);

const describeTeamSizeEnd = (size: number): string =>
  size === TEAM_SIZE_HIGHEST ? `${TEAM_SIZE_HIGHEST}+` : String(size);

/** What a screen reader says for one handle: "Individu" on 1, "10 atau lebih" at the end of the track. */
export const describeTeamSizeForSpeech = (size: number, language: AppLanguage): string => {
  const words = wordsIn(COMPETITION_LIST_WORDS, language);
  if (size === TEAM_SIZE_LOWEST) return words.individual;
  return size === TEAM_SIZE_HIGHEST ? words.orMore(String(TEAM_SIZE_HIGHEST)) : String(size);
};

/** "Individu" when both ends sit on 1, "Individu sampai 5" from 1, otherwise "2 sampai 4". */
export const describeTeamRange = (range: TeamRange, language: AppLanguage): string => {
  const words = wordsIn(COMPETITION_LIST_WORDS, language);
  if (range.min === TEAM_SIZE_LOWEST && range.max === TEAM_SIZE_LOWEST) return words.individual;
  const start = describeTeamRangeStart(range.min, language);
  const end = describeTeamSizeEnd(range.max);
  return words.range(start, end);
};

/** The address parameters that clear the fee range. */
export const CLEAR_FEE_PARAMS: Partial<CompetitionSearchParams> = {
  feeMin: undefined,
  feeMax: undefined,
};

/** The address parameters for a fee range. An end at the end of the track is left out. */
export const feeRangeToParams = (
  range: FeeRange,
): Pick<CompetitionSearchParams, "feeMin" | "feeMax"> => ({
  feeMin: range.min > FEE_LOWEST ? String(range.min) : undefined,
  feeMax: range.max < FEE_HIGHEST ? String(range.max) : undefined,
});

/** "Gratis" at 0, "Rp 250.000+" at the end of the track, where it means this amount or more. */
export const describeFeeAmount = (amount: number, language: AppLanguage): string => {
  if (amount === FEE_LOWEST) return wordsIn(COMPETITION_LIST_WORDS, language).free;
  const rupiah = formatRupiah(amount, "IDR", language);
  return amount === FEE_HIGHEST ? `${rupiah}+` : rupiah;
};

/** What a screen reader says for one handle: "Gratis" on 0, "Rp 250.000 atau lebih" at the end of the track. */
export const describeFeeForSpeech = (amount: number, language: AppLanguage): string => {
  const words = wordsIn(COMPETITION_LIST_WORDS, language);
  if (amount === FEE_LOWEST) return words.free;
  const rupiah = formatRupiah(amount, "IDR", language);
  return amount === FEE_HIGHEST ? words.orMore(rupiah) : rupiah;
};

/** "Gratis" when both ends sit on 0, "Gratis sampai Rp 100.000" from 0, otherwise "Rp 50.000 sampai Rp 250.000+". */
export const describeFeeRange = (range: FeeRange, language: AppLanguage): string => {
  const words = wordsIn(COMPETITION_LIST_WORDS, language);
  if (range.min === FEE_LOWEST && range.max === FEE_LOWEST) return words.free;
  const start = describeFeeAmount(range.min, language);
  const end = describeFeeAmount(range.max, language);
  return words.range(start, end);
};

export const DEFAULT_SORT = "created_desc";

/** The filters a reader sets on the phone sheet, held together until they are applied. */
export type FilterSelection = {
  topic: CompetitionTopic[];
  status: string;
  sort: string;
  teamRange: TeamRange;
  // "" when no location is chosen.
  location: string;
  // The ticked levels. Umum is always shown ticked and is never held here.
  audience: CompetitionAudience[];
  feeRange: FeeRange;
};

const readLocationParam = (raw: string | undefined): string =>
  isCompetitionLocation(raw) ? raw : "";

export const readFilterSelection = (params: CompetitionSearchParams): FilterSelection => ({
  topic: params.topic ?? [],
  status: params.status ?? "",
  sort: params.sort ?? DEFAULT_SORT,
  teamRange: readTeamRange(params),
  location: readLocationParam(params.location),
  audience: parseAudienceFilterParam(params.audience),
  feeRange: readFeeRange(params),
});

export const DEFAULT_FILTER_SELECTION: FilterSelection = {
  topic: [],
  status: "",
  sort: DEFAULT_SORT,
  teamRange: FULL_TEAM_RANGE,
  location: "",
  audience: [],
  feeRange: FULL_FEE_RANGE,
};

/** The address parameter for ticked levels, "mahasiswa,smp", or nothing when none are ticked. */
export const audienceToParam = (levels: readonly CompetitionAudience[]): string | undefined =>
  levels.length > 0 ? levels.join(",") : undefined;

/** The old team parameters an address drops the moment a team range is written to it. */
export const DROPPED_TEAM_PARAMS: Partial<CompetitionSearchParams> = {
  mode: undefined,
  teamSize: undefined,
};

/**
 * The address parameters for a selection. It writes only teamMin and teamMax and removes `mode`
 * and `teamSize`, so an old link's filter does not linger beside the range. The default sort is
 * left out, so applying an unchanged selection does not add a sort parameter to the address.
 */
export const selectionToParams = (
  selection: FilterSelection,
): Partial<CompetitionSearchParams> => ({
  topic: selection.topic.length > 0 ? selection.topic : undefined,
  status: selection.status || undefined,
  sort: selection.sort === DEFAULT_SORT ? undefined : selection.sort,
  location: selection.location || undefined,
  audience: audienceToParam(selection.audience),
  ...DROPPED_TEAM_PARAMS,
  ...teamRangeToParams(selection.teamRange),
  ...feeRangeToParams(selection.feeRange),
});

/** The address parameters that clear the team range, old ones included. */
export const CLEAR_TEAM_RANGE_PARAMS: Partial<CompetitionSearchParams> = {
  ...DROPPED_TEAM_PARAMS,
  teamMin: undefined,
  teamMax: undefined,
};
