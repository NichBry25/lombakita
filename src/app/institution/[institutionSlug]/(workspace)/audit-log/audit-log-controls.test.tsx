// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AuditLogControls } from "./audit-log-controls";
import { readAuditLogFilters } from "./audit-log-filters";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const PATH = "/institution/seed-academy/audit-log";
const EVENTS = [
  { value: "member_removed", label: "Anggota dikeluarkan" },
  { value: "result_published", label: "Hasil diumumkan" },
];

const renderControls = (address: Record<string, string>) =>
  render(
    <AuditLogControls
      path={PATH}
      filters={readAuditLogFilters(address)}
      events={EVENTS}
      actors={[]}
      matchCount={7}
    />,
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the audit log controls", () => {
  it("keeps the rows the reader chose through a filter change and opens page 1", () => {
    renderControls({ baris: "5", page: "3" });

    fireEvent.click(screen.getByRole("combobox", { name: /Peristiwa/ }));
    fireEvent.click(screen.getByRole("option", { name: "Hasil diumumkan" }));

    expect(push).toHaveBeenCalledWith(`${PATH}?peristiwa=result_published&baris=5`);
  });

  it("keeps the rows through a search", () => {
    renderControls({ baris: "10", page: "2" });

    fireEvent.change(screen.getByRole("combobox", { name: "Cari" }), {
      target: { value: "rina" },
    });
    fireEvent.submit(screen.getByRole("combobox", { name: "Cari" }).closest("form")!);

    expect(push).toHaveBeenCalledWith(`${PATH}?q=rina&baris=10`);
  });

  it("keeps the rows when Tampilkan semua clears the filters", () => {
    renderControls({ peristiwa: "member_removed", baris: "5" });

    fireEvent.click(screen.getByRole("button", { name: "Tampilkan semua" }));

    expect(push).toHaveBeenCalledWith(`${PATH}?baris=5`);
  });
});
