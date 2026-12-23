import { pageSizeOf, ROWS_KEY } from "./page-size";

// A staff queue section shows 20 entries to a page unless its request names another choice.
export const QUEUE_PAGE_SIZE = 20;

/** The entries a queue page holds, from the raw value of the request's rows key. */
export const queuePageSizeOf = (raw: string | null | undefined): number =>
  pageSizeOf(raw, QUEUE_PAGE_SIZE);

/** The page a query string asks for: a whole number from 1, and 1 for anything else. */
export const queuePageOf = (raw: string | null | undefined): number => {
  const page = Number.parseInt(raw ?? "", 10);
  return Number.isNaN(page) || page < 1 ? 1 : page;
};

/** The query values of a queue read: the page, and the rows only when they are not the default. */
export const queuePageParamsOf = (page: number, pageSize: number): Record<string, string> =>
  pageSize === QUEUE_PAGE_SIZE
    ? { page: String(page) }
    : { page: String(page), [ROWS_KEY]: String(pageSize) };

/** The entries of one page of a list read in full, and how many the list holds. */
export const sliceToQueuePage = <T>(
  entries: readonly T[],
  page: number,
  pageSize: number = QUEUE_PAGE_SIZE,
): { entries: T[]; total: number } => ({
  entries: entries.slice((page - 1) * pageSize, page * pageSize),
  total: entries.length,
});

export const queuePageCountOf = (total: number, pageSize: number = QUEUE_PAGE_SIZE): number =>
  Math.ceil(total / pageSize);
