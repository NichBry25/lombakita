// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { StaffRepostListView } from "@/server/reposts/repost-staff-list-query";
import { StaffRepostListControls } from "./staff-repost-list-controls";
import { readStaffRepostListFilters } from "./staff-repost-list-filters";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const renderControls = (view: StaffRepostListView, address: Record<string, string>) =>
  render(
    <StaffRepostListControls view={view} filters={readStaffRepostListFilters(address, view)} />,
  );

const searchFor = (typed: string) => {
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: typed } });
  fireEvent.submit(screen.getByRole("search"));
};

const choose = (dropdown: RegExp, option: string) => {
  fireEvent.click(screen.getByRole("button", { name: dropdown }));
  fireEvent.click(screen.getByRole("option", { name: option }));
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the controls of the staff repost list", () => {
  it("sends a search to page 1 and keeps the filters and the rows", () => {
    renderControls("all", { status: "tayang", asal: "staf", baris: "5", page: "3" });

    searchFor("biologi");

    expect(push).toHaveBeenCalledWith("/admin/reposts?q=biologi&status=tayang&asal=staf&baris=5");
  });

  it("keeps the text, the other filter and the rows through a choice", () => {
    renderControls("all", { q: "biologi", asal: "instagram", baris: "10", page: "2" });

    choose(/Status/, "Ditutup");

    expect(push).toHaveBeenCalledWith(
      "/admin/reposts?q=biologi&status=ditutup&asal=instagram&baris=10",
    );
  });

  it("takes the status out of the address on Semua status", () => {
    renderControls("all", { status: "tayang", asal: "staf" });

    choose(/Status/, "Semua status");

    expect(push).toHaveBeenCalledWith("/admin/reposts?asal=staf");
  });

  it("offers each status and each origin by name", () => {
    renderControls("all", {});

    fireEvent.click(screen.getByRole("button", { name: /Status/ }));
    const statusNames = screen.getAllByRole("option").map((option) => option.textContent);
    fireEvent.click(screen.getByRole("button", { name: /Asal/ }));
    const optionNames = screen.getAllByRole("option").map((option) => option.textContent);

    expect(statusNames).toEqual([
      "Semua status",
      "Draf",
      "Tayang",
      "Ditutup",
      "Diturunkan",
      "Diklaim",
    ]);
    expect(optionNames).toEqual(expect.arrayContaining(["Dari Instagram", "Diisi staf"]));
  });

  it.each(["Status", "Asal"])("opens the %s menu towards the left", (name) => {
    renderControls("all", {});

    fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));

    expect(screen.getByRole("listbox", { name }).getAttribute("data-align")).toBe("end");
  });

  it("submits to the view with the filters and rows when no script runs", () => {
    renderControls("all", { status: "draf", asal: "instagram", baris: "5" });

    const form = screen.getByRole("search") as HTMLFormElement;
    const sent = new URLSearchParams(new FormData(form) as unknown as Record<string, string>);

    expect(form.getAttribute("action")).toBe("/admin/reposts");
    expect(form.method).toBe("get");
    expect(sent.toString()).toBe("q=&status=draf&asal=instagram&baris=5");
    expect(screen.getByRole("searchbox").getAttribute("maxlength")).toBe("100");
  });

  it.each(["awaiting_review", "incomplete"] as const)("has no dropdown in the view %s", (view) => {
    renderControls(view, { status: "tayang", asal: "staf" });

    expect(screen.queryByRole("button", { name: /Status/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Asal/ })).toBeNull();
    expect(screen.getByRole("searchbox")).not.toBeNull();
  });

  it("searches inside the view it stands in", () => {
    renderControls("incomplete", {});

    searchFor("sains");

    expect(push).toHaveBeenCalledWith("/admin/reposts/kurang-lengkap?q=sains");
  });
});
