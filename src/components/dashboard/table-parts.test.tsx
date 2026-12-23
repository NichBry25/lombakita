// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TablePaging, usePagedRows } from "./table-parts";

const rowsOf = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `Baris ${index + 1}`);

function PagedNames({ names }: { names: string[] }) {
  const { pageRows, pagingProps } = usePagedRows(names);
  return (
    <>
      <ul>
        {pageRows.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
      <TablePaging label="Halaman nama" {...pagingProps} />
    </>
  );
}

const shownCount = (): number => screen.queryAllByRole("listitem").length;

describe("the paged rows hook", () => {
  it("shows 10 of 11 rows with the range, the page label and the rows choice", () => {
    render(<PagedNames names={rowsOf(11)} />);

    expect(shownCount()).toBe(10);
    expect(screen.getByText("1–10 dari 11")).toBeTruthy();
    expect(screen.getByText("Halaman 1 dari 2")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Halaman nama" })).toBeTruthy();
  });

  it("shows the last row after the next arrow", () => {
    render(<PagedNames names={rowsOf(11)} />);

    fireEvent.click(screen.getByRole("button", { name: /Selanjutnya/i }));

    expect(shownCount()).toBe(1);
    expect(screen.getByText("Baris 11")).toBeTruthy();
    expect(screen.getByText("11–11 dari 11")).toBeTruthy();
  });

  it("changes the count with the rows choice and returns to page 1", () => {
    render(<PagedNames names={rowsOf(30)} />);
    fireEvent.click(screen.getByRole("button", { name: /Selanjutnya/i }));
    expect(screen.getByText("Halaman 2 dari 3")).toBeTruthy();

    fireEvent.click(screen.getByRole("combobox", { name: /Baris per halaman/ }));
    fireEvent.click(screen.getByRole("option", { name: "20 baris" }));

    expect(shownCount()).toBe(20);
    expect(screen.getByText("Halaman 1 dari 2")).toBeTruthy();
  });

  it("never shows an empty page when the list gets shorter", () => {
    const { rerender } = render(<PagedNames names={rowsOf(25)} />);
    fireEvent.click(screen.getByRole("button", { name: /Selanjutnya/i }));
    fireEvent.click(screen.getByRole("button", { name: /Selanjutnya/i }));
    expect(screen.getByText("Halaman 3 dari 3")).toBeTruthy();

    rerender(<PagedNames names={rowsOf(11)} />);

    expect(shownCount()).toBe(1);
    expect(screen.getByText("Halaman 2 dari 2")).toBeTruthy();
  });

  it("shows no paging for a list with no rows", () => {
    render(<PagedNames names={[]} />);

    expect(shownCount()).toBe(0);
    expect(screen.queryByRole("navigation", { name: "Halaman nama" })).toBeNull();
  });
});
