// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import AdminHostChecksPage from "./page";

const mocks = vi.hoisted(() => ({ guard: vi.fn() }));

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mocks.guard }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/admin/host-checks",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/admin/host-check-queue", () => ({
  HostCheckQueue: () => <p>HostCheckQueue stub</p>,
}));
vi.mock("@/components/admin/host-trust-watch-list", () => ({ HostTrustWatchList: () => null }));
vi.mock("@/components/admin/tick-queue", () => ({ TickQueue: () => <p>TickQueue stub</p> }));
vi.mock("@/components/admin/report-queue", () => ({
  ReportQueue: () => <p>ReportQueue stub</p>,
}));

vi.mock("@/components/admin/repost-takedown-queue", () => ({
  RepostTakedownQueue: () => <p>RepostTakedownQueue stub</p>,
}));

vi.mock("@/components/admin/repost-claim-queue", () => ({
  RepostClaimQueue: () => <p>RepostClaimQueue stub</p>,
}));

type SearchParams = { tab?: string | string[] };

const renderPage = async (searchParams: SearchParams) => {
  const page = await AdminHostChecksPage({ searchParams: Promise.resolve(searchParams) });
  return render(page);
};

const isSelected = (name: string): string | null =>
  screen.getByRole("tab", { name }).getAttribute("aria-selected");

beforeEach(() => {
  mocks.guard.mockReset();
  mocks.guard.mockResolvedValue(undefined);
});

describe("the staff queue page", () => {
  it("opens the Centang tab from ?tab=centang", async () => {
    await renderPage({ tab: "centang" });

    expect(mocks.guard).toHaveBeenCalledExactlyOnceWith("platform_ops", {
      callbackPath: "/admin/host-checks",
    });
    expect(screen.getByRole("heading", { level: 1, name: "Antrean pemeriksaan" })).toBeTruthy();
    expect(isSelected("Centang")).toBe("true");
    expect(isSelected("Pemeriksaan penyelenggara")).toBe("false");
    expect(isSelected("Laporan")).toBe("false");
    expect(screen.getByText("TickQueue stub")).toBeTruthy();
    expect(screen.queryByText("HostCheckQueue stub")).toBeNull();
  });

  it("opens Pemeriksaan penyelenggara with no tab, another word or a repeated tab", async () => {
    const cases: SearchParams[] = [{}, { tab: "lain" }, { tab: ["centang", "laporan"] }];

    for (const searchParams of cases) {
      const { unmount } = await renderPage(searchParams);

      expect(isSelected("Pemeriksaan penyelenggara")).toBe("true");
      expect(screen.getByText("HostCheckQueue stub")).toBeTruthy();
      unmount();
    }
  });

  it("opens the Laporan tab with the report queue", async () => {
    await renderPage({ tab: "laporan" });

    expect(isSelected("Laporan")).toBe("true");
    expect(screen.getByText("ReportQueue stub")).toBeTruthy();
    expect(screen.queryByText("HostCheckQueue stub")).toBeNull();
    expect(screen.queryByText("TickQueue stub")).toBeNull();
    expect(screen.queryByText("Belum ada laporan")).toBeNull();
  });

  it("an old Penghapusan link opens the default tab", async () => {
    await renderPage({ tab: "penghapusan" });

    expect(isSelected("Pemeriksaan penyelenggara")).toBe("true");
    expect(screen.queryByRole("tab", { name: "Penghapusan" })).toBeNull();
    const tabNames = screen.getAllByRole("tab").map((tab) => tab.textContent);
    expect(tabNames).toEqual([
      "Pemeriksaan penyelenggara",
      "Centang",
      "Laporan",
      "Penurunan",
      "Klaim",
    ]);
  });

  it("opens the Penurunan tab with the takedown queue", async () => {
    await renderPage({ tab: "penurunan" });

    expect(isSelected("Penurunan")).toBe("true");
    expect(isSelected("Laporan")).toBe("false");
    expect(screen.getByText("RepostTakedownQueue stub")).toBeTruthy();
    expect(screen.queryByText("ReportQueue stub")).toBeNull();
  });

  it("opens the Klaim tab with the claim queue", async () => {
    await renderPage({ tab: "klaim" });

    expect(isSelected("Klaim")).toBe("true");
    expect(isSelected("Penurunan")).toBe("false");
    expect(screen.getByText("RepostClaimQueue stub")).toBeTruthy();
    expect(screen.queryByText("RepostTakedownQueue stub")).toBeNull();
  });
});
