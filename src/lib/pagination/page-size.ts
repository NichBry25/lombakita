export const PAGE_SIZE_CHOICES = [5, 10, 20, 50] as const;

// The address key and the request key that carry the rows a page shows.
export const ROWS_KEY = "baris";

type RawRows = string | readonly string[] | null | undefined;

/** The rows a page shows, from the raw value of an address: one of the four choices, else the caller's default. */
export const pageSizeOf = (raw: RawRows, fallback: number): number => {
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  const choice = PAGE_SIZE_CHOICES.find((size) => String(size) === value);
  return choice ?? fallback;
};

/** The raw value of an address when it is one of the four choices, as text, and "" for anything else. */
export const chosenRowsText = (raw: RawRows): string => {
  const size = pageSizeOf(raw, 0);
  return size === 0 ? "" : String(size);
};

/** How many pages a list of this many entries fills at this many rows to a page. An empty list fills none. */
export const pageCountOf = (total: number, pageSize: number): number => Math.ceil(total / pageSize);
