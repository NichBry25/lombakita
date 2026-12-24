import { redirect } from "next/navigation";
import { pageCountOf } from "./page-size";
import { pagingHref, type PagingAddress } from "./paging-address";

type ListView = { page: number; total: number; pageSize: number };

/** The address of the last page when a list that has entries is asked for a page past it, else null. */
export const lastPageHrefWhenPastEnd = (
  address: PagingAddress,
  { page, total, pageSize }: ListView,
): string | null => {
  if (total === 0) return null;
  const lastPage = pageCountOf(total, pageSize);
  if (page <= lastPage) return null;
  return pagingHref(address, lastPage, pageSize);
};

/** Redirects a server page to its last page, every other value of the address kept, when the page asked for is past it. */
export const redirectPastLastPage = (address: PagingAddress, view: ListView): void => {
  const lastPageHref = lastPageHrefWhenPastEnd(address, view);
  if (lastPageHref) redirect(lastPageHref);
};
