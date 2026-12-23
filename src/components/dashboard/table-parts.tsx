"use client";

import { useState } from "react";
import { Pagination, SelectField } from "@/components/ui";

const PAGE_SIZE_OPTIONS = [5, 10, 20, 50];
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

export type TablePagingProps = {
  label: string;
  className?: string;
  // The position of the first shown row among all rows, from 0.
  firstIndex: number;
  shownCount: number;
  total: number;
  page: number;
  totalPages: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
};

/** The paging of a list of records: which rows are shown, the pages and the rows a page. It renders nothing when there are no rows. */
export function TablePaging({
  label,
  className,
  firstIndex,
  shownCount,
  total,
  page,
  totalPages,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: TablePagingProps) {
  if (total === 0) return null;

  return (
    <div
      className={className ? `registration-table-paging ${className}` : "registration-table-paging"}
    >
      <span className="record-meta data-text">
        {`${firstIndex + 1}–${firstIndex + shownCount} dari ${total}`}
      </span>
      <Pagination page={page} totalPages={totalPages} label={label} onPageChange={onPageChange} />
      <SelectField
        className="registration-table-page-size"
        label="Baris per halaman"
        options={PAGE_SIZE_OPTIONS.map((size) => ({ value: String(size), label: `${size} baris` }))}
        value={String(pageSize)}
        onChange={(value) => onPageSizeChange(Number(value))}
      />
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
 * The page and the rows a page of one list. It starts at the first page with DEFAULT_PAGE_SIZE rows,
 * keeps the page inside the list when the list gets shorter, and returns to page 1 when the size changes.
 */
export function usePagedRows<Row>(allRows: readonly Row[]) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const totalPages = Math.max(1, Math.ceil(allRows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const firstIndex = (currentPage - 1) * pageSize;
  const pageRows = allRows.slice(firstIndex, firstIndex + pageSize);

  const returnToFirstPage = () => setPage(1);

  const changePageSize = (size: number) => {
    setPageSize(size);
    setPage(1);
  };

  const pagingProps: Omit<TablePagingProps, "label"> = {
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
