// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { TableColumn, TableRowData } from "@/components/ui";
import { PagedTable } from "./paged-table";

const COLUMNS: TableColumn[] = [{ key: "name", header: "Nama", kind: "name" }];

const rowsOf = (count: number): TableRowData[] =>
  Array.from({ length: count }, (_, index) => ({
    key: `row-${index + 1}`,
    cells: { name: `Baris ${index + 1}` },
  }));

const renderTable = (count: number) =>
  render(
    <PagedTable
      label="Contoh"
      pagingLabel="Halaman contoh"
      columns={COLUMNS}
      rows={rowsOf(count)}
    />,
  );

describe("the paged table", () => {
  it("shows 10 of 11 rows with a paging control that has its label", () => {
    renderTable(11);

    expect(screen.getByText("Baris 10")).toBeTruthy();
    expect(screen.queryByText("Baris 11")).toBeNull();
    expect(screen.getByRole("navigation", { name: "Halaman contoh" })).toBeTruthy();
    expect(screen.getByText("1–10 dari 11")).toBeTruthy();
  });

  it("shows no paging when there are no rows", () => {
    renderTable(0);

    expect(screen.queryByRole("navigation", { name: "Halaman contoh" })).toBeNull();
    expect(screen.queryByText(/dari/)).toBeNull();
  });
});
