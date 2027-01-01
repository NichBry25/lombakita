import { readSearchTextParam } from "@/app/competitions/search-params";
import type { RepostListStatusKey } from "@/lib/language/words/repost-list-words";
import { ROWS_KEY, pageSizeOf } from "@/lib/pagination/page-size";
import type {
  StaffRepostListView,
  StaffRepostOrigin,
} from "@/server/reposts/repost-staff-list-query";

// The search, status, origin and page size of the staff repost list, read from the address so a
// filtered page can be shared and reloaded. A value the page cannot use counts as no filter.

export const STAFF_REPOST_PAGE_SIZE = 20;

export const STAFF_REPOST_LIST_PATHS: Record<StaffRepostListView, string> = {
  all: "/admin/reposts",
  awaiting_review: "/admin/reposts/perlu-ditinjau",
  incomplete: "/admin/reposts/kurang-lengkap",
};

// The value of each filter in the address, in the order its dropdown offers them.
export const STATUS_ADDRESS_VALUES: Record<RepostListStatusKey, string> = {
  draft: "draf",
  live: "tayang",
  closed: "ditutup",
  takenDown: "diturunkan",
  claimed: "diklaim",
};

export const ORIGIN_ADDRESS_VALUES: Record<StaffRepostOrigin, string> = {
  instagram: "instagram",
  staff: "staf",
};

export type StaffRepostListFilters = {
  q: string;
  status: RepostListStatusKey | "";
  origin: StaffRepostOrigin | "";
  pageSize: number;
};

type RawParams = Record<string, string | string[] | undefined>;

const firstValue = (value: string | string[] | undefined): string =>
  (Array.isArray(value) ? value[0] : value)?.trim() ?? "";

const filterOfAddressValue = <Filter extends string>(
  addressValues: Record<Filter, string>,
  value: string,
): Filter | "" => {
  const filters = Object.keys(addressValues) as Filter[];
  return filters.find((filter) => addressValues[filter] === value) ?? "";
};

/** Status and origin are read for the whole list only, the other views hold one kind of row. */
export function readStaffRepostListFilters(
  params: RawParams,
  view: StaffRepostListView,
): StaffRepostListFilters {
  const isWholeList = view === "all";
  const status = isWholeList ? firstValue(params.status) : "";
  const origin = isWholeList ? firstValue(params.asal) : "";
  return {
    q: readSearchTextParam(firstValue(params.q)) ?? "",
    status: filterOfAddressValue(STATUS_ADDRESS_VALUES, status),
    origin: filterOfAddressValue(ORIGIN_ADDRESS_VALUES, origin),
    pageSize: pageSizeOf(params[ROWS_KEY], STAFF_REPOST_PAGE_SIZE),
  };
}

/** The address entries of the chosen status, origin and rows. Defaults stay out. */
export function staffRepostListEntriesBesideText(
  filters: StaffRepostListFilters,
): [string, string][] {
  const entries: [string, string][] = [];
  if (filters.status) entries.push(["status", STATUS_ADDRESS_VALUES[filters.status]]);
  if (filters.origin) entries.push(["asal", ORIGIN_ADDRESS_VALUES[filters.origin]]);
  if (filters.pageSize !== STAFF_REPOST_PAGE_SIZE) {
    entries.push([ROWS_KEY, String(filters.pageSize)]);
  }
  return entries;
}

/** The address of the first page of a view under these filters. */
export function staffRepostListHref(
  view: StaffRepostListView,
  filters: StaffRepostListFilters,
): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  for (const [key, value] of staffRepostListEntriesBesideText(filters)) params.set(key, value);
  const path = STAFF_REPOST_LIST_PATHS[view];
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export const hasStaffRepostListFilters = (filters: StaffRepostListFilters): boolean =>
  filters.q !== "" || filters.status !== "" || filters.origin !== "";
