// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { PagingAddress } from "@/lib/pagination/paging-address";
import { TablePaging, usePagedRows, useServerPagedRows } from "./table-parts";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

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

describe("the paging of a page of the server", () => {
  const address: PagingAddress = {
    path: "/list",
    kept: [["q", "bela"]],
    defaultPageSize: 20,
  };

  const renderAddressPaging = () =>
    render(
      <TablePaging
        label="Halaman daftar"
        firstIndex={10}
        shownCount={5}
        total={40}
        page={3}
        totalPages={8}
        pageSize={5}
        address={address}
      />,
    );

  const chooseRows = (name: string) => {
    fireEvent.click(screen.getByRole("combobox", { name: /Baris per halaman/ }));
    fireEvent.click(screen.getByRole("option", { name }));
  };

  it("opens page 1 with the new number of rows and keeps the other values of the address", () => {
    renderAddressPaging();

    chooseRows("10 baris");

    expect(push).toHaveBeenCalledWith("/list?q=bela&baris=10");
  });

  it("leaves the rows out of the address when the choice is the default", () => {
    renderAddressPaging();

    chooseRows("20 baris");

    expect(push).toHaveBeenCalledWith("/list?q=bela");
  });

  it("shows that it waits while the address opens", async () => {
    push.mockReturnValue(new Promise(() => {}));
    renderAddressPaging();
    expect(screen.queryByRole("status")).toBeNull();

    chooseRows("10 baris");

    expect((await screen.findByRole("status")).textContent).toBe("Memuat daftar...");
  });
});

function ServerPagedHarness({ loadedTotal }: { loadedTotal: number | null }) {
  const { page, setPage, pagingPropsFor } = useServerPagedRows(20, loadedTotal);
  const paging = pagingPropsFor(3);
  return (
    <>
      <p data-testid="state">{`page ${page} of ${paging.totalPages} from ${paging.firstIndex}`}</p>
      <p data-testid="range">{`${paging.firstIndex + 1}-${paging.firstIndex + paging.shownCount} of ${paging.total}`}</p>
      <button type="button" onClick={() => setPage(3)}>
        ke halaman 3
      </button>
      <button type="button" onClick={() => setPage(2)}>
        ke halaman 2
      </button>
    </>
  );
}

const stateText = (): string | null => screen.getByTestId("state").textContent;
const rangeText = (): string | null => screen.getByTestId("range").textContent;

describe("the paged rows of a list the server pages", () => {
  it("steps back to the last page when a read shows the page is past it", () => {
    const { rerender } = render(<ServerPagedHarness loadedTotal={100} />);
    fireEvent.click(screen.getByRole("button", { name: "ke halaman 3" }));
    expect(stateText()).toBe("page 3 of 5 from 40");

    rerender(<ServerPagedHarness loadedTotal={25} />);

    expect(stateText()).toBe("page 2 of 2 from 20");
  });

  it("steps back to page 1 when the list goes empty", () => {
    const { rerender } = render(<ServerPagedHarness loadedTotal={100} />);
    fireEvent.click(screen.getByRole("button", { name: "ke halaman 3" }));

    rerender(<ServerPagedHarness loadedTotal={0} />);

    expect(stateText()).toBe("page 1 of 0 from 0");
  });

  it("does not step while no read has answered, nor while the page exists", () => {
    const { rerender } = render(<ServerPagedHarness loadedTotal={null} />);
    fireEvent.click(screen.getByRole("button", { name: "ke halaman 3" }));
    expect(stateText()).toBe("page 3 of 0 from 40");

    rerender(<ServerPagedHarness loadedTotal={41} />);

    expect(stateText()).toBe("page 3 of 3 from 40");
  });

  it("keeps the last total and the page while a read is in progress", () => {
    const { rerender } = render(<ServerPagedHarness loadedTotal={100} />);
    fireEvent.click(screen.getByRole("button", { name: "ke halaman 3" }));

    rerender(<ServerPagedHarness loadedTotal={null} />);

    expect(stateText()).toBe("page 3 of 5 from 40");
    expect(rangeText()).toBe("41-60 of 100");
  });

  it("counts the range of the page that is being read, not of the rows still on screen, and says what it said before once the read answers", () => {
    const { rerender } = render(<ServerPagedHarness loadedTotal={41} />);
    fireEvent.click(screen.getByRole("button", { name: "ke halaman 3" }));
    rerender(<ServerPagedHarness loadedTotal={null} />);

    fireEvent.click(screen.getByRole("button", { name: "ke halaman 2" }));

    expect(stateText()).toBe("page 2 of 3 from 20");
    expect(rangeText()).toBe("21-40 of 41");

    rerender(<ServerPagedHarness loadedTotal={41} />);

    expect(rangeText()).toBe("21-23 of 41");
  });

  it("holds back the step to the last page while a read is in progress and takes it when the read answers", () => {
    const { rerender } = render(<ServerPagedHarness loadedTotal={100} />);
    fireEvent.click(screen.getByRole("button", { name: "ke halaman 3" }));

    rerender(<ServerPagedHarness loadedTotal={null} />);
    expect(stateText()).toBe("page 3 of 5 from 40");

    rerender(<ServerPagedHarness loadedTotal={25} />);
    expect(stateText()).toBe("page 2 of 2 from 20");
  });

  it("never draws a range that runs past the total while the rows of the earlier page stand", () => {
    const { rerender } = render(<ServerPagedHarness loadedTotal={41} />);
    fireEvent.click(screen.getByRole("button", { name: "ke halaman 3" }));

    rerender(<ServerPagedHarness loadedTotal={null} />);

    expect(rangeText()).toBe("41-41 of 41");
  });
});

function ServerPagedBar({ loadedTotal }: { loadedTotal: number | null }) {
  const { pagingPropsFor } = useServerPagedRows(20, loadedTotal);
  return <TablePaging label="Halaman daftar" {...pagingPropsFor(20)} />;
}

describe("the bar of a list the server pages", () => {
  it("shows that it waits while a read runs and stops when the read answers", () => {
    const { rerender } = render(<ServerPagedBar loadedTotal={100} />);
    expect(screen.queryByRole("status")).toBeNull();

    rerender(<ServerPagedBar loadedTotal={null} />);
    expect(screen.getByRole("status").textContent).toBe("Memuat daftar...");

    rerender(<ServerPagedBar loadedTotal={100} />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps the focus on the arrow that was pressed while the read runs", () => {
    const { rerender } = render(<ServerPagedBar loadedTotal={100} />);
    const next = screen.getByRole("button", { name: /Selanjutnya/i });
    next.focus();
    fireEvent.click(next);

    rerender(<ServerPagedBar loadedTotal={null} />);

    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Selanjutnya/i }));
    expect(document.activeElement).toBe(next);
  });
});

describe("the table paging in English", () => {
  it("words the rows choice, the range and the two arrows", () => {
    render(
      <LanguageProvider language="en">
        <PagedNames names={rowsOf(11)} />
      </LanguageProvider>,
    );

    expect(screen.getByRole("combobox", { name: "Rows per page: 10 rows" })).toBeTruthy();
    expect(screen.getByText("1–10 of 11")).toBeTruthy();
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Previous" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next" })).toBeTruthy();
  });
});
