// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const {
  requireRolePage,
  requireSessionRole,
  listStaffReposts,
  countOpenTakedownRequests,
  countPendingClaims,
} = vi.hoisted(() => ({
  requireRolePage: vi.fn(),
  requireSessionRole: vi.fn(),
  listStaffReposts: vi.fn(),
  countOpenTakedownRequests: vi.fn(),
  countPendingClaims: vi.fn(),
}));

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage }));
vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/reposts/repost-staff-service", () => ({ listStaffReposts }));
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

import AdminRepostsPage from "./page";

const textOfLinkTo = (html: string, href: string): string | undefined => {
  const anchor = html.match(new RegExp(`<a href="${href}"[^>]*>([\\s\\S]*?)</a>`))?.[1];
  return anchor
    ?.replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
};

beforeEach(() => {
  vi.clearAllMocks();
  requireRolePage.mockResolvedValue({ user: { id: "staff-1", role: "platform_ops" } });
  requireSessionRole.mockResolvedValue({ user: { id: "staff-1", role: "platform_ops" } });
  listStaffReposts.mockResolvedValue([]);
  countOpenTakedownRequests.mockResolvedValue(3);
  countPendingClaims.mockResolvedValue(0);
});

describe("the staff repost page", () => {
  it("opens for platform staff only, and counts for the staff account that opened it", async () => {
    await AdminRepostsPage();

    expect(requireRolePage).toHaveBeenCalledWith("platform_ops", {
      callbackPath: "/admin/reposts",
    });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(requireRolePage.mock.invocationCallOrder[0]).toBeLessThan(
      requireSessionRole.mock.invocationCallOrder[0] ?? 0,
    );
    expect(countOpenTakedownRequests).toHaveBeenCalledWith("staff-1");
    expect(countPendingClaims).toHaveBeenCalledWith("staff-1");
  });

  it("links the two queues above the list, each with how many wait", async () => {
    const html = renderToStaticMarkup(await AdminRepostsPage());

    expect(textOfLinkTo(html, "/admin/host-checks/penurunan/permintaan")).toBe(
      "Permintaan penurunan (3)",
    );
    expect(textOfLinkTo(html, "/admin/host-checks/klaim/menunggu")).toBe("Klaim menunggu (0)");
    expect(html.indexOf("Klaim menunggu")).toBeLessThan(html.indexOf("Belum ada repost"));
  });
});
