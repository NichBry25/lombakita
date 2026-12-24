"use client";

import type { ReactElement } from "react";
import { TablePaging, usePagedRows } from "@/components/dashboard/table-parts";

type PagedListProps = {
  pagingLabel: string;
  // The class of the list, so the list keeps the look it has when it is not paged.
  listClassName: string;
  // One keyed element for each row of the list.
  items: readonly ReactElement[];
};

/** A list of cards a server page already holds, shown a page at a time with the paging below it. */
export function PagedList({ pagingLabel, listClassName, items }: PagedListProps) {
  const { pageRows, pagingProps } = usePagedRows(items);

  return (
    <>
      <ul className={listClassName}>{pageRows}</ul>
      <TablePaging label={pagingLabel} className="card-list-paging" {...pagingProps} />
    </>
  );
}
