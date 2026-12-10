// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { CabangDashboardCard, type CabangDashboardCardView } from "./cabang-dashboard-card";

const FISIKA: CabangDashboardCardView = {
  id: "cat_4",
  position: 3,
  title: "Fisika",
  registrationEndAt: "2027-03-15T16:59:00.000Z",
  isPaid: true,
  feeWaves: [{ position: 0, amount: 60000, endDate: null }],
  participationState: "collecting_entries",
  entrantCount: 2,
  unpaidCount: 1,
  missingDocumentCount: 1,
  resultPublishedCount: 0,
};

const valueOf = (term: string): string | null | undefined =>
  screen.getByText(term).nextElementSibling?.textContent;

afterEach(cleanup);

describe("CabangDashboardCard", () => {
  it("shows a paid cabang's four counts and its link", () => {
    render(<CabangDashboardCard card={FISIKA} href="/x" showsTitle />);

    expect(screen.getByRole("article", { name: "Fisika" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Fisika" })).toBeTruthy();
    expect(screen.getByText("Mengumpulkan peserta")).toBeTruthy();
    expect(screen.getByText("Pendaftaran ditutup")).toBeTruthy();
    expect(valueOf("Pendaftar")).toBe("2");
    expect(valueOf("Belum bayar")).toBe("1");
    expect(valueOf("Dokumen kurang")).toBe("1");
    expect(valueOf("Hasil terbit")).toBe("0");
    expect(screen.getByRole("link", { name: "Kelola cabang" }).getAttribute("href")).toBe("/x");
  });

  it("leaves out Belum bayar on a free cabang", () => {
    render(
      <CabangDashboardCard
        card={{ ...FISIKA, isPaid: false, unpaidCount: null }}
        href="/x"
        showsTitle
      />,
    );

    expect(screen.queryByText("Belum bayar")).toBeNull();
    expect(screen.getByText("Pendaftar")).toBeTruthy();
  });

  it("heads the only cabang as Peserta, without its cabang title or its close", () => {
    render(<CabangDashboardCard card={FISIKA} href="/x" showsTitle={false} />);

    expect(screen.getByRole("article", { name: "Peserta" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Peserta" })).toBeTruthy();
    expect(screen.queryByText(FISIKA.title)).toBeNull();
    expect(screen.queryByText("Pendaftaran ditutup")).toBeNull();
    expect(screen.getByRole("link", { name: "Kelola" })).toBeTruthy();
  });

  it("shows a cancelled cabang as Dibatalkan with its reason", () => {
    render(
      <CabangDashboardCard
        card={{ ...FISIKA, participationState: "cancelled" }}
        href="/x"
        showsTitle
      />,
    );

    expect(screen.getByText("Dibatalkan")).toBeTruthy();
    expect(screen.getByText("Minimum peserta tidak tercapai.")).toBeTruthy();
  });
});
