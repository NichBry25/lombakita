import { ROWS_KEY } from "./page-size";

export const PAGE_KEY = "page";

/** A server page's own address, as plain data so a server page can hand it to the paging control. */
export type PagingAddress = {
  path: string;
  // The other values of the address, kept when the page or the rows change. A key may repeat.
  kept: readonly (readonly [string, string])[];
  // The rows a page shows when the address names none. It stays out of the address.
  defaultPageSize: number;
  // Where a page holds two paged lists, each list has its own keys.
  pageKey?: string;
  rowsKey?: string;
};

type RawAddressValues = Record<string, string | string[] | undefined>;

/** Every value of the address except the named keys, in the order the address holds them. */
export const keptAddressValues = (
  values: RawAddressValues,
  droppedKeys: readonly string[],
): (readonly [string, string])[] =>
  Object.entries(values).flatMap(([key, raw]) => {
    if (droppedKeys.includes(key) || raw === undefined) return [];
    const texts = Array.isArray(raw) ? raw : [raw];
    return texts.map((text) => [key, text] as const);
  });

/** The address of one page of a list with this many rows. Page 1 and the default rows stay out of it. */
export const pagingHref = (address: PagingAddress, page: number, pageSize: number): string => {
  const query = new URLSearchParams();
  for (const [key, value] of address.kept) query.append(key, value);
  if (pageSize !== address.defaultPageSize)
    query.set(address.rowsKey ?? ROWS_KEY, String(pageSize));
  if (page > 1) query.set(address.pageKey ?? PAGE_KEY, String(page));
  const text = query.toString();
  return text ? `${address.path}?${text}` : address.path;
};
