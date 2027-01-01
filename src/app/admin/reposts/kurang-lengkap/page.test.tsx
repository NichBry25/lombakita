// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const {
  requireRolePage,
  requireSessionRole,
  listStaffRepostPage,
  countStaffRepostsAwaitingReview,
  countStaffRepostsIncomplete,
  readInstagramWorkerBanner,
  countOpenTakedownRequests,
  countPendingClaims,
} = vi.hoisted(() => ({
  requireRolePage: vi.fn(),
  requireSessionRole: vi.fn(),
  listStaffRepostPage: vi.fn(),
  countStaffRepostsAwaitingReview: vi.fn(),
  countStaffRepostsIncomplete: vi.fn(),
  readInstagramWorkerBanner: vi.fn(),
  countOpenTakedownRequests: vi.fn(),
  countPendingClaims: vi.fn(),
}));

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage }));
vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/server/reposts/repost-staff-list-query", () => ({
  listStaffRepostPage,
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

import AdminRepostsIncompletePage from "./page";

const INCOMPLETE_ROW = {
  id: "w1",
  title: "Olimpiade Sains Uji",
  repostOrigin: "instagram_worker",
  status: "draft",
  registrationEndAt: null,
  takenDownAt: null,
  claimedAt: null,
  updatedAt: new Date("2026-12-21T03:00:00Z"),
  workerMissingFields: ["categories.0.audience", "images"],
};

const navOf = (html: string): string => html.match(/<nav\b[^>]*>[\s\S]*?<\/nav>/)?.[0] ?? "";

const linksOf = (markup: string): { attributes: string; text: string }[] =>
  [...markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((match) => ({
    attributes: match[1] ?? "",
    text: (match[2] ?? "").replace(/<[^>]+>/g, "").trim(),
  }));

const openIncomplete = () => AdminRepostsIncompletePage({ searchParams: Promise.resolve({}) });

const pageOf = (rows: unknown[]) => ({ rows, total: rows.length });

beforeEach(() => {
  vi.clearAllMocks();
  requireRolePage.mockResolvedValue({ user: { id: "staff-1", role: "platform_ops" } });
  requireSessionRole.mockResolvedValue({ user: { id: "staff-1", role: "platform_ops" } });
  listStaffRepostPage.mockResolvedValue(pageOf([]));
  countOpenTakedownRequests.mockResolvedValue(0);
  countPendingClaims.mockResolvedValue(0);
  countStaffRepostsAwaitingReview.mockResolvedValue(0);
  countStaffRepostsIncomplete.mockResolvedValue(0);
  readInstagramWorkerBanner.mockResolvedValue(null);
});

describe("the Kurang lengkap view of the staff repost list", () => {
  it("opens for platform staff only, with its own return path", async () => {
    await openIncomplete();

    expect(requireRolePage).toHaveBeenCalledWith("platform_ops", {
      callbackPath: "/admin/reposts/kurang-lengkap",
    });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(requireRolePage.mock.invocationCallOrder[0]).toBeLessThan(
      requireSessionRole.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("lists only the incomplete drafts and marks its own view current", async () => {
    listStaffRepostPage.mockResolvedValue(pageOf([INCOMPLETE_ROW]));
    countStaffRepostsIncomplete.mockResolvedValue(1);

    const html = renderToStaticMarkup(await openIncomplete());

    expect(listStaffRepostPage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ view: "incomplete" }),
    );
    const links = linksOf(navOf(html));
    const all = links.find((link) => link.text === "Semua");
    const incomplete = links.find((link) => link.text === "Kurang lengkap (1)");
    expect(all?.attributes).not.toContain("aria-current");
    expect(incomplete?.attributes).toContain('aria-current="page"');
    expect(html).toContain('aria-label="Repost kurang lengkap"');
    expect(html).toContain("Cabang 1: Audiens, Poster");
  });

  it("reads nothing for a reader the role gate turns away", async () => {
    requireRolePage.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(openIncomplete()).rejects.toThrow("NEXT_REDIRECT");

    expect(requireSessionRole).not.toHaveBeenCalled();
    expect(listStaffRepostPage).not.toHaveBeenCalled();
    expect(countStaffRepostsIncomplete).not.toHaveBeenCalled();
    expect(countStaffRepostsAwaitingReview).not.toHaveBeenCalled();
    expect(readInstagramWorkerBanner).not.toHaveBeenCalled();
    expect(countOpenTakedownRequests).not.toHaveBeenCalled();
    expect(countPendingClaims).not.toHaveBeenCalled();
  });
});
