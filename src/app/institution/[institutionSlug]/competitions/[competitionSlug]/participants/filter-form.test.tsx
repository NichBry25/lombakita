// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ParticipantsFilterForm } from "./filter-form";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

const P = "/institution/i/competitions/c/participants";

const renderForm = (overrides: Partial<Parameters<typeof ParticipantsFilterForm>[0]> = {}) =>
  render(
    <ParticipantsFilterForm
      path={P}
      cabang="cat_4"
      status="all"
      type="all"
      q=""
      payment="all"
      documents="all"
      reviewStatus="all"
      cabangIsPaid
      {...overrides}
    />,
  );

beforeEach(() => {
  push.mockClear();
});

afterEach(cleanup);

describe("ParticipantsFilterForm", () => {
  it("searches the cabang and keeps its filters", async () => {
    renderForm({ payment: "unpaid" });

    fireEvent.change(screen.getByRole("searchbox", { name: "Cari peserta" }), {
      target: { value: "garuda" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cari" }));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(`${P}?cabang=cat_4&bayar=unpaid&q=garuda`, {
        scroll: false,
      }),
    );
  });

  it("offers the payment filter only on a paid cabang", () => {
    renderForm({ cabangIsPaid: false });
    expect(screen.queryByRole("button", { name: "Pembayaran" })).toBeNull();

    cleanup();
    renderForm({ cabangIsPaid: true, payment: "all" });
    fireEvent.click(screen.getByRole("button", { name: "Pembayaran" }));

    const listbox = screen.getByRole("listbox", { name: "Pembayaran" });
    for (const name of ["Semua", "Sudah bayar", "Belum bayar"]) {
      expect(within(listbox).getByRole("option", { name })).toBeTruthy();
    }
  });

  it("filters missing documents and keeps the search", () => {
    renderForm({ q: "garuda" });

    fireEvent.click(screen.getByRole("button", { name: "Dokumen" }));
    fireEvent.click(screen.getByRole("option", { name: "Dokumen kurang" }));

    expect(push).toHaveBeenCalledWith(`${P}?cabang=cat_4&dokumen=missing&q=garuda`, {
      scroll: false,
    });
  });

  it("offers the four statuses the organizer sets under Status catatan", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Status catatan" }));

    const listbox = screen.getByRole("listbox", { name: "Status catatan" });
    const names = within(listbox)
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(names).toEqual([
      "Semua",
      "Menunggu tinjauan",
      "Sedang ditinjau",
      "Masuk daftar pendek",
      "Ditolak",
    ]);
  });

  it("filters on the status the organizer set and keeps the other filters", () => {
    renderForm({ documents: "missing" });

    fireEvent.click(screen.getByRole("button", { name: "Status catatan" }));
    fireEvent.click(screen.getByRole("option", { name: "Masuk daftar pendek" }));

    expect(push).toHaveBeenCalledWith(`${P}?cabang=cat_4&dokumen=missing&catatan=shortlisted`, {
      scroll: false,
    });
  });
});
