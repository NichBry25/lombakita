// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const {
  requireRolePage,
  requireSessionRole,
  listStaffReposts,
  listStaffRepostsAwaitingReview,
  countStaffRepostsAwaitingReview,
  countStaffRepostsIncomplete,
  readInstagramWorkerBanner,
  countOpenTakedownRequests,
  countPendingClaims,
} = vi.hoisted(() => ({
  requireRolePage: vi.fn(),
  requireSessionRole: vi.fn(),
  listStaffReposts: vi.fn(),
  listStaffRepostsAwaitingReview: vi.fn(),
  countStaffRepostsAwaitingReview: vi.fn(),
  countStaffRepostsIncomplete: vi.fn(),
  readInstagramWorkerBanner: vi.fn(),
  countOpenTakedownRequests: vi.fn(),
  countPendingClaims: vi.fn(),
}));

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage }));
vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/reposts/repost-staff-service", () => ({
  listStaffReposts,
  listStaffRepostsAwaitingReview,
  countStaffRepostsAwaitingReview,
  countStaffRepostsIncomplete,
}));
vi.mock("@/server/instagram-worker/instagram-worker-banner", () => ({
  readInstagramWorkerBanner,
}));
vi.mock("@/server/reposts/repost-moderation-service", () => ({ countOpenTakedownRequests }));
vi.mock("@/server/reposts/repost-claim-staff-service", () => ({ countPendingClaims }));
// Render a real <a> so renderToStaticMarkup does not need a router context.
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});

import AdminRepostsAwaitingReviewPage from "./page";

const B = new Date("2026-12-22T02:00:00Z");

const ROW = (id: string, title: string, repostOrigin: "instagram_worker" | null) => ({
  id,
  title,
  repostOrigin,
  status: "draft",
  registrationEndAt: null,
  takenDownAt: null,
  claimedAt: null,
  updatedAt: new Date("2026-12-21T03:00:00Z"),
});

const navOf = (html: string): string => html.match(/<nav\b[^>]*>[\s\S]*?<\/nav>/)?.[0] ?? "";

const linksOf = (markup: string): { attributes: string; text: string }[] =>
  [...markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((match) => ({
    attributes: match[1] ?? "",
    text: (match[2] ?? "").replace(/<[^>]+>/g, "").trim(),
  }));

const alertTextsOf = (html: string): string[] =>
  [...html.matchAll(/<div\b[^>]*role="alert"[^>]*>([\s\S]*?)<\/div><\/div>/g)].map((match) =>
    (match[1] ?? "").replace(/<[^>]+>/g, "").trim(),
  );

beforeEach(() => {
  vi.clearAllMocks();
  requireRolePage.mockResolvedValue({ user: { id: "staff-1", role: "platform_ops" } });
  requireSessionRole.mockResolvedValue({ user: { id: "staff-1", role: "platform_ops" } });
  listStaffReposts.mockResolvedValue([]);
  listStaffRepostsAwaitingReview.mockResolvedValue([]);
  countOpenTakedownRequests.mockResolvedValue(0);
  countPendingClaims.mockResolvedValue(0);
  countStaffRepostsAwaitingReview.mockResolvedValue(0);
  countStaffRepostsIncomplete.mockResolvedValue(0);
  readInstagramWorkerBanner.mockResolvedValue(null);
});

describe("the review view of the staff repost list", () => {
  it("opens for platform staff only, with its own return path", async () => {
    await AdminRepostsAwaitingReviewPage();

    expect(requireRolePage).toHaveBeenCalledWith("platform_ops", {
      callbackPath: "/admin/reposts/perlu-ditinjau",
    });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(requireRolePage.mock.invocationCallOrder[0]).toBeLessThan(
      requireSessionRole.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("has no tile and no control named Kembali, because it is a view of a staff menu page", async () => {
    const html = renderToStaticMarkup(await AdminRepostsAwaitingReviewPage());

    expect(html).not.toContain("tile-header");
    expect(html).not.toContain("motif-tile");
    expect(html).not.toContain("Kembali");
  });

  it("lists only the drafts that wait for review, marks its own view current and names its table", async () => {
    listStaffRepostsAwaitingReview.mockResolvedValue([
      ROW("w1", "Olimpiade Sains Uji", "instagram_worker"),
    ]);
    countStaffRepostsAwaitingReview.mockResolvedValue(1);

    const html = renderToStaticMarkup(await AdminRepostsAwaitingReviewPage());

    expect(listStaffReposts).not.toHaveBeenCalled();
    const links = linksOf(navOf(html));
    const all = links.find((link) => link.text === "Semua");
    const awaiting = links.find((link) => link.text === "Perlu ditinjau (1)");
    expect(all?.attributes).not.toContain("aria-current");
    expect(awaiting?.attributes).toContain('aria-current="page"');
    expect(html).toContain('aria-label="Repost perlu ditinjau"');
    expect(html).toContain('<span class="status-badge">Dari Instagram</span>');
  });

  it("says the queue is clear when nothing waits", async () => {
    listStaffRepostsAwaitingReview.mockResolvedValue([]);

    const html = renderToStaticMarkup(await AdminRepostsAwaitingReviewPage());

    expect(html).toContain("Tidak ada draf yang perlu ditinjau");
    expect(html).toContain(
      "Draf dari pembaca Instagram yang bacaannya cukup untuk tayang muncul di sini sampai Anda menayangkan atau menghapusnya.",
    );
    expect(html).not.toContain("Belum ada repost");
  });

  it("shows the banner on this view too", async () => {
    readInstagramWorkerBanner.mockResolvedValue({ cause: "stale_run", since: B });

    const html = renderToStaticMarkup(await AdminRepostsAwaitingReviewPage());

    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(alertTextsOf(html)[0]).toContain("tidak ada putaran baru lebih dari 17 jam");
  });

  it("reads nothing for a reader the role gate turns away", async () => {
    requireRolePage.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(AdminRepostsAwaitingReviewPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(requireSessionRole).not.toHaveBeenCalled();
    expect(listStaffReposts).not.toHaveBeenCalled();
    expect(listStaffRepostsAwaitingReview).not.toHaveBeenCalled();
    expect(countStaffRepostsAwaitingReview).not.toHaveBeenCalled();
    expect(readInstagramWorkerBanner).not.toHaveBeenCalled();
    expect(countOpenTakedownRequests).not.toHaveBeenCalled();
    expect(countPendingClaims).not.toHaveBeenCalled();
  });
});
