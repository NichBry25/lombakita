"use client";

import { TablePagingFooter, usePagedRows } from "@/components/dashboard/table-parts";
import { Table, type TableColumn, type TableRowData } from "@/components/ui";

type PagedTableProps = {
  label: string;
  pagingLabel: string;
  columns: readonly TableColumn[];
  rows: readonly TableRowData[];
  stacked?: boolean;
  flat?: boolean;
};

/** A table of rows a server page already holds, shown a page at a time with the paging as its footer. */
export function PagedTable({ pagingLabel, rows, ...tableProps }: PagedTableProps) {
  const { pageRows, pagingProps } = usePagedRows(rows);

  return (
    <Table
      {...tableProps}
      rows={pageRows}
      footer={<TablePagingFooter label={pagingLabel} {...pagingProps} />}
    />
  );
}
