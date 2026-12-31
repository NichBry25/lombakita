// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { OpsPaymentActions, type OpsCompetitionView } from "./ops-payment-actions";

const PATH = "/finance/payments/tertahan";

const COMPETITION: OpsCompetitionView = {
  competitionId: "comp_1",
  title: "Lomba Robotik",
  institutionName: "Universitas Contoh",
  institutionSlug: "universitas-contoh",
  slug: "lomba-robotik",
  status: "published",
  proofs: [
    {
      proofId: "proof_1",
      status: "pending_review",
      submittedAt: "2026-11-01T00:00:00.000Z",
      attempt: 0,
      owedAmount: 150_000,
      currency: "IDR",
      dueAt: null,
      payerDisplayName: "Dewi Lestari",
      sentByDisplayName: "Dewi Lestari",
      voidable: true,
    },
  ],
};

const BARRED = {
  proofId: "proof_2",
  submittedAt: "2026-11-02T00:00:00.000Z",
  attempt: 1,
  rejectionReason: null,
  owedAmount: 150_000,
  currency: "IDR",
  dueAt: null,
  payerDisplayName: "Budi Hartono",
  sentByDisplayName: "Budi Hartono",
  competitionTitle: "Lomba Robotik",
  institutionName: "Universitas Contoh",
  institutionSlug: "universitas-contoh",
};

describe("the institution of a held payment", () => {
  it("shows the institution name in the group head and in the barred card, with the address kept", () => {
    const { container } = render(
      <UIPrimitivesProvider>
        <OpsPaymentActions
          competitions={[COMPETITION]}
          barredProofs={[BARRED]}
          clearSearchHref={PATH}
        />
      </UIPrimitivesProvider>,
    );

    const head = container.querySelector(".ops-payment-group-head") as HTMLElement;
    expect(head.querySelector("p")?.textContent).toBe("Universitas Contoh");
    expect(head.querySelector("p.record-meta")?.textContent).toBe("universitas-contoh");
    const metaLines = Array.from(container.querySelectorAll(".queue-card-meta")).map(
      (meta) => meta.textContent,
    );
    expect(
      metaLines.some((line) => line?.includes("Universitas Contoh (universitas-contoh)")),
    ).toBe(true);
  });
});

describe("a search that finds no held payment", () => {
  it("offers Bersihkan filter back to the list without the search", () => {
    render(
      <UIPrimitivesProvider>
        <OpsPaymentActions
          competitions={[]}
          barredProofs={[]}
          searchedFor="tidak ada"
          clearSearchHref={PATH}
        />
      </UIPrimitivesProvider>,
    );

    const action = screen.getByRole("link", { name: "Bersihkan filter" });
    expect(action.getAttribute("href")).toBe("/finance/payments/tertahan");
  });

  it("sends Bersihkan filter to the address the page gives, which keeps the rows", () => {
    render(
      <UIPrimitivesProvider>
        <OpsPaymentActions
          competitions={[]}
          barredProofs={[]}
          searchedFor="tidak ada"
          clearSearchHref={`${PATH}?baris=5&barredBaris=10`}
        />
      </UIPrimitivesProvider>,
    );

    const action = screen.getByRole("link", { name: "Bersihkan filter" });
    expect(action.getAttribute("href")).toBe(`${PATH}?baris=5&barredBaris=10`);
  });
});

describe("what an operator can do on a blocked competition", () => {
  it("offers the bukti transfer void and no competition cancellation", () => {
    render(
      <UIPrimitivesProvider>
        <OpsPaymentActions competitions={[COMPETITION]} barredProofs={[]} clearSearchHref={PATH} />
      </UIPrimitivesProvider>,
    );

    expect(screen.getByRole("button", { name: "Batalkan bukti transfer" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Batalkan lomba" })).toBeNull();
  });

  it("offers no competition cancellation on a competition that is no longer published", () => {
    render(
      <UIPrimitivesProvider>
        <OpsPaymentActions
          competitions={[{ ...COMPETITION, status: "draft" }]}
          barredProofs={[]}
          clearSearchHref={PATH}
        />
      </UIPrimitivesProvider>,
    );

    expect(screen.getByText("Tidak terbit")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Batalkan lomba" })).toBeNull();
  });

  it("folds a competition's proofs away and opens them again", () => {
    render(
      <UIPrimitivesProvider>
        <OpsPaymentActions competitions={[COMPETITION]} barredProofs={[]} clearSearchHref={PATH} />
      </UIPrimitivesProvider>,
    );

    const toggle = screen.getByRole("button", { name: "Tutup Lomba Robotik" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Batalkan bukti transfer" })).toBeTruthy();

    fireEvent.click(toggle);

    const reopen = screen.getByRole("button", { name: "Buka Lomba Robotik" });
    expect(reopen.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Batalkan bukti transfer" })).toBeNull();

    fireEvent.click(reopen);

    expect(screen.getByRole("button", { name: "Batalkan bukti transfer" })).toBeTruthy();
  });
});

describe("the pop-up that voids a proof on an Indonesian page", () => {
  it("states what voiding a waiting proof does", () => {
    render(
      <UIPrimitivesProvider>
        <OpsPaymentActions competitions={[COMPETITION]} barredProofs={[]} clearSearchHref={PATH} />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Batalkan bukti transfer" }));

    expect(
      within(screen.getByRole("dialog")).getByText(
        "Bukti transfer ini akan dibatalkan tanpa keputusan apa pun mengenai dananya. Selama pendaftarannya masih aktif, peserta mendapat waktu 24 jam untuk mengirim bukti baru dengan biaya yang sama, paling lambat sampai acara dimulai. Selama lomba dibekukan, bukti tidak dapat dikirim dan batas waktu pembayaran tidak berjalan. Jika tidak ada bukti baru yang dikirim sampai batas waktu pembayaran, pendaftaran dibatalkan otomatis dalam waktu sekitar satu jam, meskipun peserta sudah membayar. Jika acara sudah dimulai, peserta tidak punya waktu lagi untuk mengirim bukti baru. Tidak ada catatan keuangan yang ditulis. Bukti ini tidak lagi menghalangi penyelenggara menarik lomba.",
      ),
    ).toBeTruthy();
  });

  it("states what voiding a barred proof does", () => {
    render(
      <UIPrimitivesProvider>
        <OpsPaymentActions competitions={[]} barredProofs={[BARRED]} clearSearchHref={PATH} />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Batalkan bukti transfer" }));

    expect(
      within(screen.getByRole("dialog")).getByText(
        "Penyelenggara menolak bukti ini dan melarang pengiriman ulang, sehingga peserta tidak dapat berbuat apa pun. Jika bukti ini dibatalkan dan pendaftarannya masih aktif, peserta mendapat waktu 24 jam untuk mengirim bukti baru dengan biaya yang sama, paling lambat sampai acara dimulai. Selama lomba dibekukan, bukti tidak dapat dikirim dan batas waktu pembayaran tidak berjalan. Jika tidak ada bukti baru yang dikirim sampai batas waktu pembayaran, pendaftaran dibatalkan otomatis dalam waktu sekitar satu jam, meskipun peserta sudah membayar. Jika acara sudah dimulai, peserta tidak punya waktu lagi untuk mengirim bukti baru. Tidak ada catatan keuangan yang ditulis dan tidak ada keputusan atas dananya.",
      ),
    ).toBeTruthy();
  });
});
