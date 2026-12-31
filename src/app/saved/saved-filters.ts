import { readSearchTextParam } from "@/app/competitions/search-params";
import { ROWS_KEY, pageSizeOf } from "@/lib/pagination/page-size";
import type { SavedRegistrationWindow } from "@/server/saved-competitions/saved-competition-service";

// The saved page's search, status and page size, read from the address so a filtered page can be
// shared and reloaded. A value the page cannot use falls back to its default.

export type SavedFilters = {
  q: string;
  status: SavedRegistrationWindow | "";
  pageSize: number;
  // The rows the list shows when the address names none, given by the page that owns the list.
  defaultPageSize: number;
};

const STATUS_VALUES: readonly SavedRegistrationWindow[] = ["open", "closing", "closed"];

type RawParams = Record<string, string | string[] | undefined>;

const firstValue = (value: string | string[] | undefined): string =>
  (Array.isArray(value) ? value[0] : value)?.trim() ?? "";

export function readSavedFilters(params: RawParams, defaultPageSize: number): SavedFilters {
  const status = firstValue(params.status);
  return {
    q: readSearchTextParam(firstValue(params.q)) ?? "",
    status: STATUS_VALUES.includes(status as SavedRegistrationWindow)
      ? (status as SavedRegistrationWindow)
      : "",
    pageSize: pageSizeOf(params[ROWS_KEY], defaultPageSize),
    defaultPageSize,
  };
}

/** The address of a page of the saved list under these filters. Defaults stay out of it. */
export function savedHref(filters: SavedFilters, page = 1): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.status) params.set("status", filters.status);
  if (filters.pageSize !== filters.defaultPageSize) params.set(ROWS_KEY, String(filters.pageSize));
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/saved?${query}` : "/saved";
}

export const hasSavedFilters = (filters: SavedFilters): boolean =>
  filters.q !== "" || filters.status !== "";
