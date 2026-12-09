// A staff queue section shows 20 entries to a page (ruled with the feature notes).
export const QUEUE_PAGE_SIZE = 20;

/** The page a query string asks for: a whole number from 1, and 1 for anything else. */
export const queuePageOf = (raw: string | null | undefined): number => {
  const page = Number.parseInt(raw ?? "", 10);
  return Number.isNaN(page) || page < 1 ? 1 : page;
};

/** The entries of one page of a list read in full, and how many the list holds. */
export const sliceToQueuePage = <T>(
  entries: readonly T[],
  page: number,
): { entries: T[]; total: number } => ({
  entries: entries.slice((page - 1) * QUEUE_PAGE_SIZE, page * QUEUE_PAGE_SIZE),
  total: entries.length,
});

export const queuePageCountOf = (total: number): number => Math.ceil(total / QUEUE_PAGE_SIZE);
