// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import AdminHostChecksSectionPage from "./page";

const mocks = vi.hoisted(() => ({ guard: vi.fn() }));

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mocks.guard }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  usePathname: () => "/admin/host-checks/centang/permintaan",
}));
vi.mock("@/components/admin/tick-queue", () => ({
  TickQueue: ({ section, institutionSlug }: { section: string; institutionSlug?: string }) => (
    <p data-testid="tick-queue">{`${section}:${institutionSlug ?? "all"}`}</p>
  ),
}));

const showSection = async (tab: string, section: string, institusi?: string) => {
  const page = await AdminHostChecksSectionPage({
    params: Promise.resolve({ tab, section }),
    searchParams: Promise.resolve(institusi === undefined ? {} : { institusi }),
  });
  render(page);
};

beforeEach(() => {
  mocks.guard.mockReset();
  mocks.guard.mockResolvedValue(undefined);
});

describe("the Centang requests page", () => {
  it("shows the whole list of requests without an institution in the address", async () => {
    await showSection("centang", "permintaan");

    expect(screen.getByTestId("tick-queue").textContent).toBe("requests:all");
    expect(mocks.guard).toHaveBeenCalledWith("platform_ops", {
      callbackPath: "/admin/host-checks",
    });
  });

  it("narrows the requests to the institution of the address", async () => {
    await showSection("centang", "permintaan", "komunitas-lama");

    expect(screen.getByTestId("tick-queue").textContent).toBe("requests:komunitas-lama");
  });

  it("does not narrow another list of the Centang tab", async () => {
    await showSection("centang", "pemeriksaan-nama", "komunitas-lama");

    expect(screen.getByTestId("tick-queue").textContent).toBe("nameChecks:all");
  });
});
