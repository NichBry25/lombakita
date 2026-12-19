// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import {
  FeaturedCompetitionsTable,
  type FeaturedCompetitionRow,
} from "./featured-competitions-table";

vi.mock("./featured-row-form", () => ({ FeaturedRowForm: () => null }));

afterEach(cleanup);

const ROWS: FeaturedCompetitionRow[] = [
  {
    id: "c1",
    title: "Olimpiade Sains",
    isFeatured: true,
    featuredOrder: 1,
    institutionSlug: "universitas-indonesia",
    institutionName: "Universitas Indonesia",
  },
  {
    id: "c2",
    title: "Lomba Esai",
    isFeatured: false,
    featuredOrder: null,
    institutionSlug: "institut-teknologi-indonesia",
    institutionName: "Institut Teknologi Indonesia",
  },
  {
    id: "c3",
    title: "Hackathon Nusantara",
    isFeatured: false,
    featuredOrder: null,
    institutionSlug: "juara-nusantara",
    institutionName: "Juara Nusantara",
  },
];

const mount = () =>
  render(
    <UIPrimitivesProvider>
      <FeaturedCompetitionsTable rows={ROWS} />
    </UIPrimitivesProvider>,
  );

const field = () => screen.getByRole("combobox", { name: "Cari lomba atau institusi" });
const shownTitles = () =>
  ["Olimpiade Sains", "Lomba Esai", "Hackathon Nusantara"].filter(
    (title) => screen.queryByText(title, { selector: "td *, td, th *, th" }) !== null,
  );
const optionLabels = () =>
  within(screen.getByRole("listbox", { hidden: true }))
    .queryAllByRole("option")
    .map((option) => option.textContent);

describe("the institution cell", () => {
  it("shows the institution name with its address as the second line", () => {
    mount();

    const row = screen.getByText("Olimpiade Sains").closest("tr") as HTMLElement;
    const cell = row.querySelector('td[data-label="Institusi"]') as HTMLElement;
    expect(cell.textContent).toBe("Universitas Indonesiauniversitas-indonesia");
    expect(cell.querySelector(".ui-table-sub")?.textContent).toBe("universitas-indonesia");
  });
});

describe("the featured competitions search", () => {
  it("suggests every institution with the typed word, then the competitions, from a name or a slug", () => {
    mount();

    fireEvent.change(field(), { target: { value: "Indonesia" } });

    expect(optionLabels()).toEqual([
      "InstitusiUniversitas Indonesiauniversitas-indonesia",
      "InstitusiInstitut Teknologi Indonesiainstitut-teknologi-indonesia",
      "LombaOlimpiade SainsUniversitas Indonesia",
      "LombaLomba EsaiInstitut Teknologi Indonesia",
    ]);
  });

  it("keeps the rows of a picked institution, then all of them again with Tampilkan semua", () => {
    mount();
    fireEvent.change(field(), { target: { value: "juara-nus" } });

    fireEvent.click(screen.getByRole("option", { name: /^Institusi.*Juara Nusantara/ }));
    const afterPick = shownTitles();
    const line = screen.getByRole("status").textContent;
    fireEvent.click(screen.getByRole("button", { name: "Tampilkan semua" }));

    expect({ afterPick, line, afterReset: shownTitles() }).toEqual({
      afterPick: ["Hackathon Nusantara"],
      line: "1 dari 3 lomba untuk “Juara Nusantara”Tampilkan semua",
      afterReset: ["Olimpiade Sains", "Lomba Esai", "Hackathon Nusantara"],
    });
  });

  it("searches a title and an institution typed together", () => {
    mount();
    fireEvent.change(field(), { target: { value: "esai teknologi" } });

    fireEvent.submit(field().closest("form") as HTMLFormElement);

    expect(shownTitles()).toEqual(["Lomba Esai"]);
  });
});
