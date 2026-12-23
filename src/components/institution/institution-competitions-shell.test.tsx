// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { InstitutionCompetitionsShell } from "./institution-competitions-shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/institution/institusi-contoh/competitions",
}));

const DAY = 24 * 60 * 60 * 1000;

const competition = (slug: string, status: "draft" | "published") => ({
  id: `id_${slug}`,
  slug,
  title: `Judul ${slug}`,
  status,
  eventEndAt: new Date(Date.now() + 30 * DAY).toISOString(),
  createdAt: new Date(Date.now() - DAY).toISOString(),
});

const mountWith = (
  competitions: unknown[],
  names = { institutionSlug: "institusi-contoh", institutionName: "Institusi Contoh" },
) => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ competitions }) } as Response),
  );
  render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <InstitutionCompetitionsShell {...names} />
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );
};

describe("InstitutionCompetitionsShell header", () => {
  it("names the institution, not its address, in the header", async () => {
    mountWith([], { institutionSlug: "seed-academy", institutionName: "Seed Academy" });

    const description = await screen.findByText(/^Kelola seluruh lomba/);
    expect(description.textContent).toBe(
      "Kelola seluruh lomba yang diterbitkan melalui Seed Academy.",
    );
    expect(description.textContent).not.toContain("seed-academy");
  });
});

describe("InstitutionCompetitionsShell row action", () => {
  it("offers a draft's editor as Lanjutkan", async () => {
    mountWith([competition("lomba-draf", "draft")]);

    const action = await screen.findByRole("link", { name: "Lanjutkan" });
    expect(action.getAttribute("href")).toBe(
      "/institution/institusi-contoh/competitions/lomba-draf/edit",
    );
    expect(screen.queryByRole("link", { name: "Peserta" })).toBeNull();
  });

  it("keeps Peserta on a published row", async () => {
    mountWith([competition("lomba-terbit", "published")]);

    const action = await screen.findByRole("link", { name: "Peserta" });
    expect(action.getAttribute("href")).toBe(
      "/institution/institusi-contoh/competitions/lomba-terbit/participants",
    );
    expect(screen.queryByRole("link", { name: "Lanjutkan" })).toBeNull();
  });

  it("labels a frozen competition Diperiksa", async () => {
    mountWith([
      { ...competition("lomba-terbit", "published"), frozenAt: "2027-01-05T03:00:00.000Z" },
    ]);

    const badge = await screen.findByText("Diperiksa");
    expect(badge.classList.contains("status-badge")).toBe(true);
    expect(badge.getAttribute("data-status")).toBe("awaiting");
    expect(screen.queryByText("Terbit")).toBeNull();
    expect(screen.getByRole("link", { name: "Peserta" })).toBeTruthy();
  });

  it("keeps Terbit on a published competition that is not frozen", async () => {
    mountWith([competition("lomba-terbit", "published")]);

    const badge = await screen.findByText("Terbit");
    expect(badge.getAttribute("data-status")).toBe("open");
    expect(screen.queryByText("Diperiksa")).toBeNull();
  });
});

describe("InstitutionCompetitionsShell search", () => {
  it("keeps the rows whose title or slug holds the searched words once Cari is pressed", async () => {
    mountWith([
      competition("olimpiade-sains", "published"),
      competition("lomba-poster", "draft"),
      { ...competition("debat-kota", "published"), title: "Debat Sains Kota" },
    ]);
    await screen.findByText("Judul lomba-poster");

    fireEvent.change(screen.getByRole("searchbox", { name: "Cari lomba" }), {
      target: { value: "SAINS" },
    });
    expect(screen.getByText("Judul lomba-poster")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cari" }));

    expect(screen.queryByText("Judul lomba-poster")).toBeNull();
    expect(screen.getByText("Judul olimpiade-sains")).toBeTruthy();
    expect(screen.getByText("Debat Sains Kota")).toBeTruthy();
  });

  it("offers Bersihkan filter when nothing matches, which clears the search", async () => {
    mountWith([competition("lomba-poster", "draft")]);
    await screen.findByText("Judul lomba-poster");

    fireEvent.change(screen.getByRole("searchbox", { name: "Cari lomba" }), {
      target: { value: "tidak ada" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cari" }));
    expect(screen.queryByText("Judul lomba-poster")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Bersihkan filter" }));

    expect(screen.getByText("Judul lomba-poster")).toBeTruthy();
    expect((screen.getByRole("searchbox", { name: "Cari lomba" }) as HTMLInputElement).value).toBe(
      "",
    );
  });

  it("draws the Bersihkan filter action of an empty search as an outline button", async () => {
    mountWith([competition("lomba-poster", "draft")]);
    await screen.findByText("Judul lomba-poster");

    fireEvent.change(screen.getByRole("searchbox", { name: "Cari lomba" }), {
      target: { value: "tidak ada" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cari" }));

    const action = screen.getByRole("button", { name: "Bersihkan filter" });
    expect(action.getAttribute("data-variant")).toBe("outline");
    expect(action.getAttribute("data-size")).toBe("sm");
  });
});

describe("InstitutionCompetitionsShell paging", () => {
  const publishedCompetitions = (count: number) =>
    Array.from({ length: count }, (_, index) => competition(`lomba-${index + 1}`, "published"));

  it("shows 10 of 11 competitions with a paging control below the cards", async () => {
    mountWith(publishedCompetitions(11));

    expect(await screen.findByText("Judul lomba-10")).toBeTruthy();
    expect(screen.queryByText("Judul lomba-11")).toBeNull();
    const paging = screen.getByRole("navigation", { name: "Halaman lomba" });
    const list = document.querySelector(".management-competition-list");
    expect(list?.nextElementSibling?.contains(paging)).toBe(true);
  });

  it("shows the last competition after the next arrow", async () => {
    mountWith(publishedCompetitions(11));
    await screen.findByText("Judul lomba-10");

    fireEvent.click(screen.getByRole("button", { name: "Selanjutnya" }));

    expect(screen.getByText("Judul lomba-11")).toBeTruthy();
    expect(screen.queryByText("Judul lomba-1")).toBeNull();
  });

  it("shows no paging when there are no competitions", async () => {
    mountWith([]);

    await screen.findByText("Belum ada lomba");
    expect(screen.queryByRole("navigation", { name: "Halaman lomba" })).toBeNull();
    expect(screen.queryByText(/ dari /)).toBeNull();
  });
});
