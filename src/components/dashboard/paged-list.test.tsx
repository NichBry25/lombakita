// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PagedList } from "./paged-list";

const itemsOf = (count: number) =>
  Array.from({ length: count }, (_, index) => <li key={index}>{`Kartu ${index + 1}`}</li>);

const renderList = (count: number) =>
  render(<PagedList pagingLabel="Halaman kartu" listClassName="kartu" items={itemsOf(count)} />);

describe("the paged list", () => {
  it("shows 10 of 11 cards with a paging control that has its label, below the list", () => {
    const { container } = renderList(11);

    expect(screen.getByText("Kartu 10")).toBeTruthy();
    expect(screen.queryByText("Kartu 11")).toBeNull();
    expect(screen.getByRole("navigation", { name: "Halaman kartu" })).toBeTruthy();
    const list = container.querySelector("ul.kartu");
    expect(list?.nextElementSibling?.classList.contains("card-list-paging")).toBe(true);
  });

  it("shows no paging when there are no cards", () => {
    renderList(0);

    expect(screen.queryByRole("navigation", { name: "Halaman kartu" })).toBeNull();
    expect(screen.queryByText(/dari/)).toBeNull();
  });
});
