// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import AdminHostChecksPage from "./page";

const mocks = vi.hoisted(() => ({
  guard: vi.fn(),
  redirect: vi.fn((href: string) => {
    throw new Error(`redirect:${href}`);
  }),
}));

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mocks.guard }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

type SearchParams = { tab?: string | string[] };

const redirectOf = async (searchParams: SearchParams): Promise<string> => {
  try {
    await AdminHostChecksPage({ searchParams: Promise.resolve(searchParams) });
  } catch (error) {
    return (error as Error).message;
  }
  return "no redirect";
};

beforeEach(() => {
  mocks.guard.mockReset();
  mocks.guard.mockResolvedValue(undefined);
});

describe("the staff queue address", () => {
  it("checks the role, then opens the first section of the asked tab or of the first tab", async () => {
    const answers = {
      none: await redirectOf({}),
      centang: await redirectOf({ tab: "centang" }),
      klaim: await redirectOf({ tab: "klaim" }),
      unknown: await redirectOf({ tab: "penghapusan" }),
      repeated: await redirectOf({ tab: ["centang", "laporan"] }),
    };

    expect(mocks.guard).toHaveBeenCalledWith("platform_ops", {
      callbackPath: "/admin/host-checks",
    });
    expect(answers).toEqual({
      none: "redirect:/admin/host-checks/pemeriksaan/antrean",
      centang: "redirect:/admin/host-checks/centang/permintaan",
      klaim: "redirect:/admin/host-checks/klaim/menunggu",
      unknown: "redirect:/admin/host-checks/pemeriksaan/antrean",
      repeated: "redirect:/admin/host-checks/pemeriksaan/antrean",
    });
  });
});
