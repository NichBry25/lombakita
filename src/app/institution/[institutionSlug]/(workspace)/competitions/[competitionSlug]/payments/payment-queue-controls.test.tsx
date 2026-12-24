// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PaymentQueueControls } from "./payment-queue-controls";
import { readPaymentQueueFilters } from "./payment-queue-filters";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const PATH = "/institution/seed-academy/competitions/lomba/payments";

const renderControls = (address: Record<string, string>) =>
  render(
    <PaymentQueueControls path={PATH} cabang="cat_1" filters={readPaymentQueueFilters(address)} />,
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the payment queue controls", () => {
  it("keeps the rows the organizer chose through a status change and opens page 1", () => {
    renderControls({ baris: "5", page: "3" });

    fireEvent.click(screen.getByRole("button", { name: /Status/ }));
    fireEvent.click(screen.getByRole("option", { name: "Diverifikasi" }));

    expect(push).toHaveBeenCalledWith(`${PATH}?cabang=cat_1&status=verified&baris=5`);
  });

  it("keeps the rows through a search", () => {
    renderControls({ baris: "10", page: "2" });

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "bela" } });
    fireEvent.submit(screen.getByRole("search"));

    expect(push).toHaveBeenCalledWith(`${PATH}?cabang=cat_1&q=bela&baris=10`);
  });
});
