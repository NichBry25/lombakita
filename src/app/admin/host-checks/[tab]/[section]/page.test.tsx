// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import AdminHostChecksSectionPage from "./page";

const mocks = vi.hoisted(() => ({
  guard: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("not found");
  }),
}));

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mocks.guard }));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/admin/host-check-queue", () => ({
  HostCheckQueue: () => <p>HostCheckQueue stub</p>,
}));
vi.mock("@/components/admin/host-trust-watch-list", () => ({
  HostTrustWatchList: () => <p>HostTrustWatchList stub</p>,
}));
vi.mock("@/components/admin/tick-queue", () => ({
  TickQueue: ({ section, institutionSlug }: { section: string; institutionSlug?: string }) => (
    <p>{`TickQueue ${section}${institutionSlug ? ` of ${institutionSlug}` : ""}`}</p>
  ),
}));
vi.mock("@/components/admin/report-queue", () => ({
  ReportQueue: ({ section, institutionSlug }: { section: string; institutionSlug?: string }) => (
    <p>{`ReportQueue ${section}${institutionSlug ? ` of ${institutionSlug}` : ""}`}</p>
  ),
}));
vi.mock("@/components/admin/repost-takedown-queue", () => ({
  RepostTakedownQueue: ({ section }: { section: string }) => (
    <p>{`RepostTakedownQueue ${section}`}</p>
  ),
}));
vi.mock("@/components/admin/repost-claim-queue", () => ({
  RepostClaimQueue: ({ section }: { section: string }) => <p>{`RepostClaimQueue ${section}`}</p>,
}));

const renderSection = async (tab: string, section: string, institusi?: string | string[]) =>
  render(
    await AdminHostChecksSectionPage({
      params: Promise.resolve({ tab, section }),
      searchParams: Promise.resolve(institusi === undefined ? {} : { institusi }),
    }),
  );

const currentLinkIn = (navName: string): string | null =>
  screen.getByRole("navigation", { name: navName }).querySelector('[aria-current="page"]')
    ?.textContent ?? null;

beforeEach(() => {
  mocks.guard.mockReset();
  mocks.guard.mockResolvedValue(undefined);
});

describe("a section of the staff queue", () => {
  it("shows the one list of its section under the tab row and the section row", async () => {
    await renderSection("centang", "pemeriksaan-nama");

    // The guard runs before the address is read, so sign-in returns to the queue's own page.
    expect(mocks.guard).toHaveBeenCalledWith("platform_ops", {
      callbackPath: "/admin/host-checks",
    });
    expect({
      tab: currentLinkIn("Antrean pemeriksaan"),
      section: currentLinkIn("Bagian Centang"),
      sectionLinks: screen
        .getAllByRole("link")
        .filter((link) => link.closest("nav")?.getAttribute("aria-label") === "Bagian Centang")
        .map((link) => link.getAttribute("href")),
      shown: screen.getByText(/^TickQueue/).textContent,
    }).toEqual({
      tab: "Centang",
      section: "Pemeriksaan nama",
      sectionLinks: [
        "/admin/host-checks/centang/permintaan",
        "/admin/host-checks/centang/pemeriksaan-nama",
        "/admin/host-checks/centang/bukti-nama",
      ],
      shown: "TickQueue nameChecks",
    });
  });

  it("links each tab to its first section", async () => {
    await renderSection("pemeriksaan", "pantauan-domain");

    const tabLinks = [
      ...screen.getByRole("navigation", { name: "Antrean pemeriksaan" }).querySelectorAll("a"),
    ].map((link) => [link.textContent, link.getAttribute("href")]);

    expect(tabLinks).toEqual([
      ["Pemeriksaan penyelenggara", "/admin/host-checks/pemeriksaan/antrean"],
      ["Centang", "/admin/host-checks/centang/permintaan"],
      ["Laporan", "/admin/host-checks/laporan/baru"],
      ["Penurunan", "/admin/host-checks/penurunan/permintaan"],
      ["Klaim", "/admin/host-checks/klaim/menunggu"],
    ]);
    expect(screen.getByText("HostTrustWatchList stub")).toBeTruthy();
    expect(screen.queryByText("HostCheckQueue stub")).toBeNull();
  });

  it("narrows the Centang requests to the institution named in the address", async () => {
    await renderSection("centang", "permintaan", "komunitas-lama");

    expect(screen.getByText(/^TickQueue/).textContent).toBe("TickQueue requests of komunitas-lama");
    expect(currentLinkIn("Bagian Centang")).toBe("Permintaan centang");
  });

  it("shows the whole list of requests without an institution, and never narrows another list", async () => {
    const whole = await renderSection("centang", "permintaan");
    expect(screen.getByText(/^TickQueue/).textContent).toBe("TickQueue requests");
    whole.unmount();

    await renderSection("centang", "pemeriksaan-nama", "komunitas-lama");
    expect(screen.getByText(/^TickQueue/).textContent).toBe("TickQueue nameChecks");
  });

  it("narrows the frozen competitions to the institution named in the address", async () => {
    await renderSection("laporan", "dibekukan", "komunitas-lama");

    expect(screen.getByText(/^ReportQueue/).textContent).toBe(
      "ReportQueue frozen of komunitas-lama",
    );
    expect(currentLinkIn("Bagian Laporan")).toBe("Sedang dibekukan");
  });

  it("shows the whole frozen list without an institution, and never narrows the new reports", async () => {
    const whole = await renderSection("laporan", "dibekukan");
    expect(screen.getByText(/^ReportQueue/).textContent).toBe("ReportQueue frozen");
    whole.unmount();

    await renderSection("laporan", "baru", "komunitas-lama");
    expect(screen.getByText(/^ReportQueue/).textContent).toBe("ReportQueue groups");
  });

  it.each([
    ["no character", ""],
    ["a NUL character", "komunitas\u0000lama"],
    ["a space", "komunitas lama"],
    ["a repeated parameter", ["komunitas-lama", "komunitas-lama"]],
  ])(
    "answers an institution that holds %s with not found and renders no queue",
    async (_, institusi) => {
      for (const [tab, section] of [
        ["laporan", "dibekukan"],
        ["centang", "permintaan"],
      ] as const) {
        await expect(renderSection(tab, section, institusi)).rejects.toThrow("not found");
      }
      expect(screen.queryByText(/Queue/)).toBeNull();
    },
  );

  it("answers an unknown tab or section with not found", async () => {
    await expect(renderSection("centang", "lain")).rejects.toThrow("not found");
    await expect(renderSection("penghapusan", "baru")).rejects.toThrow("not found");
  });
});
