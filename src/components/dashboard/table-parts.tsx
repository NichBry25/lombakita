"use client";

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

/** The paging of a dashboard table: which rows are shown, the pages and the rows a page. It renders nothing when there are no rows. */
export function TablePaging({
  label,
  firstIndex,
  shownCount,
  total,
  page,
  totalPages,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: {
  label: string;
  // The position of the first shown row among all rows, from 0.
  firstIndex: number;
  shownCount: number;
  total: number;
  page: number;
  totalPages: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}) {
  if (total === 0) return null;

  return (
    <div className="registration-table-paging">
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
