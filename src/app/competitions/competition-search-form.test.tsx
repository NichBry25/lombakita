// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { CompetitionSearchForm } from "./competition-search-form";
import { readCompetitionSearchParams } from "./search-params";

const { mockPush } = vi.hoisted(() => ({ mockPush: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the listing search form", () => {
  it("keeps its own button word and field id", () => {
    render(<CompetitionSearchForm params={{}} />);

    expect(screen.getByRole("button", { name: "Cari" })).toBeTruthy();
    expect(document.getElementById("competition-search")).not.toBeNull();
  });
});

describe("a search on the listing", () => {
  it("keeps the rows the reader chose and opens page 1", () => {
    const params = readCompetitionSearchParams({ q: "lama", baris: "5", page: "4" });
    render(<CompetitionSearchForm params={params} />);

    fireEvent.change(screen.getByRole("searchbox", { name: "Cari lomba" }), {
      target: { value: "robot" },
    });
    fireEvent.submit(screen.getByRole("search"));

    expect(mockPush).toHaveBeenCalledWith("/competitions?q=robot&baris=5");
  });

  it("keeps the rows on the public page of an institution", () => {
    const params = readCompetitionSearchParams({ baris: "10", page: "2" });
    render(<CompetitionSearchForm params={params} listing={{ path: "/institution/acme" }} />);

    fireEvent.change(screen.getByRole("searchbox", { name: "Cari lomba" }), {
      target: { value: "robot" },
    });
    fireEvent.submit(screen.getByRole("search"));

    expect(mockPush).toHaveBeenCalledWith("/institution/acme?q=robot&baris=10");
  });

  it("carries the rows in a hidden field for a search sent without scripting", () => {
    const params = readCompetitionSearchParams({ baris: "5" });
    render(<CompetitionSearchForm params={params} />);

    const hidden = document.querySelector<HTMLInputElement>('input[type="hidden"][name="baris"]');
    expect(hidden?.value).toBe("5");
  });
});

describe("the home search form", () => {
  it("is a search form to the competition list with a field named q", () => {
    render(<CompetitionSearchForm params={{}} variant="home" />);

    const form = screen.getByRole("search");
    expect(form.getAttribute("action")).toBe("/competitions");
    const field = document.getElementById("home-search") as HTMLInputElement;
    expect(field.name).toBe("q");
    expect(screen.getByLabelText("Cari lomba")).toBe(field);
    expect(screen.getByRole("button", { name: "Mulai mencari" })).toBeTruthy();
  });

  it("names the field through aria-label and shows no visible label above the placeholder", () => {
    const { container } = render(<CompetitionSearchForm params={{}} variant="home" />);

    const field = document.getElementById("home-search") as HTMLInputElement;
    expect(field.getAttribute("aria-label")).toBe("Cari lomba");
    expect(field.placeholder).toBe("Cari judul atau kata kunci…");
    expect(container.querySelector("label")).toBeNull();
    expect(screen.queryByText("Cari lomba")).toBeNull();
  });

  it("opens the list with the typed term", () => {
    render(<CompetitionSearchForm params={{}} variant="home" />);

    const field = document.getElementById("home-search") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "hack" } });
    fireEvent.submit(screen.getByRole("search"));

    expect(mockPush).toHaveBeenCalledWith("/competitions?q=hack");
  });

  it("opens the plain list when the field is empty", () => {
    render(<CompetitionSearchForm params={{}} variant="home" />);

    fireEvent.submit(screen.getByRole("search"));

    expect(mockPush).toHaveBeenCalledWith("/competitions");
  });
});

describe("the search form in English", () => {
  it("shows the placeholder and the button", () => {
    render(
      <LanguageProvider language="en">
        <CompetitionSearchForm params={{}} />
      </LanguageProvider>,
    );

    const field = screen.getByRole("searchbox", { name: "Search competitions" });
    expect(field.getAttribute("placeholder")).toBe("Search by title or keyword…");
    expect(screen.getByRole("button", { name: "Search" })).toBeTruthy();
  });

  it("opens a search at the English address of the listing it was handed", () => {
    render(
      <LanguageProvider language="en">
        <CompetitionSearchForm params={{}} listing={{ path: "/en/competitions" }} />
      </LanguageProvider>,
    );

    fireEvent.change(screen.getByRole("searchbox", { name: "Search competitions" }), {
      target: { value: "robot" },
    });
    fireEvent.submit(screen.getByRole("search"));

    expect(mockPush).toHaveBeenCalledWith("/en/competitions?q=robot");
  });
});

describe("the length of a typed search", () => {
  it.each([["listing" as const], ["home" as const]])(
    "stops at 100 characters in the %s box",
    (variant) => {
      render(<CompetitionSearchForm params={{}} variant={variant} />);

      const field = screen.getByRole("searchbox", { name: "Cari lomba" });
      expect(field.getAttribute("maxlength")).toBe("100");
    },
  );
});
