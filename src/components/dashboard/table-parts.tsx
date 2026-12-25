"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Pagination, SelectField, Spinner } from "@/components/ui";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import { PAGE_SIZE_CHOICES, pageCountOf } from "@/lib/pagination/page-size";
import { pagingHref, type PagingAddress } from "@/lib/pagination/paging-address";

export const DEFAULT_PAGE_SIZE = 10;

/** The filter above a dashboard table: one pressed button per group of rows, each with its count. */
export function SegmentedCountFilter<Id extends string>({
  label,
  options,
  counts,
  selected,
  onChange,
}: {
  label: string;
  options: readonly { id: Id; label: string }[];
  counts: Record<Id, number>;
  selected: Id;
  onChange: (id: Id) => void;
}) {
  return (
    <div className="segmented-filter" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={selected === option.id}
          onClick={() => onChange(option.id)}
        >
          {option.label}
          <span className="data-text">{counts[option.id]}</span>
        </button>
      ))}
    </div>
  );
}

type TablePagingBase = {
  label: string;
  className?: string;
  // The position of the first shown row among all rows, from 0.
  firstIndex: number;
  shownCount: number;
  total: number;
  page: number;
  totalPages: number;
  pageSize: number;
  // A read of another page is running while the bar keeps the rows and the arrows on screen.
  isReading?: boolean;
};

type TablePagingCallbacks = {
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
};

/** The paging values a list hands to TablePaging, with its callbacks, and the label left to the caller. */
export type TablePagingValues = Omit<TablePagingBase, "label"> & TablePagingCallbacks;

// A client list steps through callbacks. A page of the server steps through its own address.
export type TablePagingProps = TablePagingBase &
  (
    | (TablePagingCallbacks & { address?: never })
    | { address: PagingAddress; onPageChange?: never; onPageSizeChange?: never }
  );

function PageSizeChoice({
  pageSize,
  onChange,
}: {
  pageSize: number;
  onChange: (pageSize: number) => void;
}) {
  const words = useWords(UI_WORDS).tablePaging;

  return (
    <SelectField
      className="registration-table-page-size"
      label={words.rowsPerPageLabel}
      options={PAGE_SIZE_CHOICES.map((size) => ({
        value: String(size),
        label: words.rowsChoice(size),
      }))}
      value={String(pageSize)}
      onChange={(value) => onChange(Number(value))}
    />
  );
}

// Out of the flow of the bar, so that showing it moves nothing beside it.
function PagingWait() {
  const words = useWords(UI_WORDS).tablePaging;

  return (
    <span className="registration-table-paging-wait">
      <Spinner size="sm" />
      <span className="sr-only" role="status">
        {words.readingStatus}
      </span>
    </span>
  );
}

function AddressPageSizeChoice({
  address,
  pageSize,
}: {
  address: PagingAddress;
  pageSize: number;
}) {
  const router = useRouter();
  const [isOpeningPage, startOpeningPage] = useTransition();
  return (
    <>
      <PageSizeChoice
        pageSize={pageSize}
        onChange={(size) => startOpeningPage(() => router.push(pagingHref(address, 1, size)))}
      />
      {isOpeningPage ? <PagingWait /> : null}
    </>
  );
}

/**
 * The paging of a list of records: which rows are shown, the pages and the rows a page. It renders
 * nothing when there are no rows. A choice of rows from an address opens page 1 under the new number.
 */
export function TablePaging({
  label,
  className,
  firstIndex,
  shownCount,
  total,
  page,
  totalPages,
  pageSize,
  isReading = false,
  address,
  onPageChange,
  onPageSizeChange,
}: TablePagingProps) {
  const language = useLanguage();
  const words = useWords(UI_WORDS).tablePaging;

  if (total === 0) return null;

  return (
    <div
      className={className ? `registration-table-paging ${className}` : "registration-table-paging"}
    >
      <span className="record-meta data-text">
        {words.shownRange(firstIndex + 1, firstIndex + shownCount, total)}
      </span>
      {address ? (
        <Pagination
          page={page}
          totalPages={totalPages}
          label={label}
          language={language}
          hrefFor={(target) => pagingHref(address, target, pageSize)}
        />
      ) : (
        <Pagination
          page={page}
          totalPages={totalPages}
          label={label}
          language={language}
          onPageChange={onPageChange}
        />
      )}
      {address ? (
        <AddressPageSizeChoice address={address} pageSize={pageSize} />
      ) : (
        <PageSizeChoice pageSize={pageSize} onChange={onPageSizeChange} />
      )}
      {isReading ? <PagingWait /> : null}
    </div>
  );
}

/** The bar under a paged table: the paging centred in the table's frame. */
export function TablePagingFooter(props: TablePagingProps) {
  return (
    <div className="registration-table-footer">
      <div />
      <TablePaging {...props} />
      <div />
    </div>
  );
}

/**
 * The page and the rows a page of a list the server pages, and the paging values of the list once
 * a total is known. Changing the rows returns to page 1. A caller whose read is running passes
 * null as the loaded total. The bar then keeps the last total it was given, holds the page where
 * it is and counts the range from the page and the rows a page, because the rows on screen are
 * not the rows of that page. When an answered read shows that the page is past the last one, the
 * page steps back to the last page before anything is drawn from it.
 */
export function useServerPagedRows(initialPageSize: number, loadedTotal: number | null = null) {
  const [requestedPage, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [lastKnownTotal, setLastKnownTotal] = useState(0);

  if (loadedTotal !== null && loadedTotal !== lastKnownTotal) setLastKnownTotal(loadedTotal);
  const total = loadedTotal ?? lastKnownTotal;
  const totalPages = pageCountOf(total, pageSize);
  const lastPage = Math.max(1, totalPages);
  const isReading = loadedTotal === null;
  const page = isReading ? requestedPage : Math.min(requestedPage, lastPage);
  if (page !== requestedPage) setPage(page);

  const changePageSize = (size: number) => {
    setPageSize(size);
    setPage(1);
  };

  const pagingPropsFor = (shownCount: number): TablePagingValues => {
    const firstIndex = (page - 1) * pageSize;
    const rowsLeftFromFirst = Math.max(0, total - firstIndex);
    const rowsOfThisPage = isReading ? pageSize : shownCount;
    return {
      firstIndex,
      shownCount: Math.min(rowsOfThisPage, rowsLeftFromFirst),
      total,
      page,
      totalPages,
      pageSize,
      isReading,
      onPageChange: setPage,
      onPageSizeChange: changePageSize,
    };
  };

  return { page, setPage, pageSize, pagingPropsFor };
}

/**
 * The page and the rows a page of one list. It starts at the first page with DEFAULT_PAGE_SIZE rows
 * unless the list names its own, keeps the page inside the list when the list gets shorter, and
 * returns to page 1 when the size changes.
 */
export function usePagedRows<Row>(allRows: readonly Row[], initialPageSize = DEFAULT_PAGE_SIZE) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);

  const totalPages = Math.max(1, pageCountOf(allRows.length, pageSize));
  const currentPage = Math.min(page, totalPages);
  const firstIndex = (currentPage - 1) * pageSize;
  const pageRows = allRows.slice(firstIndex, firstIndex + pageSize);

  const returnToFirstPage = () => setPage(1);

  const changePageSize = (size: number) => {
    setPageSize(size);
    setPage(1);
  };

  const pagingProps: TablePagingValues = {
    firstIndex,
    shownCount: pageRows.length,
    total: allRows.length,
    page: currentPage,
    totalPages,
    pageSize,
    onPageChange: setPage,
    onPageSizeChange: changePageSize,
  };

  return { pageRows, pagingProps, returnToFirstPage };
}
