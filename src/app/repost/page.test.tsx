// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { ManualRepostListItem } from "@/server/reposts/repost-manual-service";

const mocks = vi.hoisted(() => ({
  requireActiveSessionPage: vi.fn(),
  listMyManualReposts: vi.fn(),
}));

vi.mock("@/server/auth/page-guard", () => ({
  requireActiveSessionPage: mocks.requireActiveSessionPage,
}));
vi.mock("@/server/reposts/repost-manual-service", () => ({
  listMyManualReposts: mocks.listMyManualReposts,
}));

import MyRepostsPage from "./page";

const LIVE_ID = "live-1";
const TAKEN_DOWN_WITH_REASON_ID = "down-1";
const TAKEN_DOWN_WITHOUT_REASON_ID = "down-2";
const TAKEN_DOWN_AT = new Date("2026-12-01T03:00:00.000Z");

const repostOf = (overrides: Partial<ManualRepostListItem>): ManualRepostListItem => ({
  id: LIVE_ID,
  title: "Lomba Tayang",
  status: "published",
  registrationEndAt: new Date("2027-02-01T00:00:00.000Z"),
  takenDownAt: null,
  takenDownReason: null,
  claimedAt: null,
  updatedAt: new Date("2026-11-20T03:00:00.000Z"),
  isHouseWorkspace: true,
  ...overrides,
});

const renderPage = async (): Promise<string> =>
  renderToStaticMarkup(<UIPrimitivesProvider>{await MyRepostsPage()}</UIPrimitivesProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireActiveSessionPage.mockResolvedValue({ user: { id: "poster-1" } });
});

describe("the list of my reposts", () => {
  it("shows the Alasan column and a button only on a taken-down row with a reason", async () => {
    mocks.listMyManualReposts.mockResolvedValue([
      repostOf({}),
      repostOf({
        id: TAKEN_DOWN_WITH_REASON_ID,
        title: "Lomba Diturunkan",
        takenDownAt: TAKEN_DOWN_AT,
        takenDownReason: "Diturunkan oleh pengunggah.",
      }),
      repostOf({
        id: TAKEN_DOWN_WITHOUT_REASON_ID,
        title: "Lomba Diturunkan Tanpa Alasan",
        takenDownAt: TAKEN_DOWN_AT,
        takenDownReason: null,
      }),
    ]);

    const markup = await renderPage();

    expect(markup).toMatch(/<th[^>]*>[\s\S]*?Alasan[\s\S]*?<\/th>/);
    expect(markup.match(/aria-label="Lihat alasan /g)).toHaveLength(1);
    expect(markup).toContain('aria-label="Lihat alasan Lomba Diturunkan"');
    expect(markup).toContain(`href="/repost/${LIVE_ID}"`);
    expect(markup).not.toContain(`href="/repost/${TAKEN_DOWN_WITH_REASON_ID}"`);
    expect(markup).not.toContain(`href="/repost/${TAKEN_DOWN_WITHOUT_REASON_ID}"`);
    expect(markup).toContain("Lomba Diturunkan");
  });

  it("a taken-down row with an empty stored reason shows no button", async () => {
    mocks.listMyManualReposts.mockResolvedValue([
      repostOf({
        id: TAKEN_DOWN_WITHOUT_REASON_ID,
        title: "Lomba Diturunkan Alasan Kosong",
        takenDownAt: TAKEN_DOWN_AT,
        takenDownReason: "   ",
      }),
    ]);

    const markup = await renderPage();

    expect(markup).not.toContain('aria-label="Lihat alasan ');
    expect(markup).toContain("Lomba Diturunkan Alasan Kosong");
  });

  it("offers Repost baru as an icon button on a phone", async () => {
    mocks.listMyManualReposts.mockResolvedValue([]);

    const html = await renderPage();

    const phoneAction = html.match(
      /<div class="page-heading-icon-action page-heading-icon-action-phone">([\s\S]*?)<\/div>/,
    )?.[1];
    expect(phoneAction).toContain('href="/repost/baru?dari=daftar"');
    expect(phoneAction).toContain("Repost baru");
    expect(html).toMatch(/class="page-heading-text-action page-heading-text-action-desktop"/);
  });
});
