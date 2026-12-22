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

const openingTagOfLinkTo = (html: string, href: string): string | undefined =>
  html.match(new RegExp(`<a href="${href}"[^>]*>`))?.[0];

const TAKEDOWN_QUEUE_HREF = "/admin/host-checks/penurunan/permintaan";
const CLAIM_QUEUE_HREF = "/admin/host-checks/klaim/menunggu";
const QUEUE_HREFS = [TAKEDOWN_QUEUE_HREF, CLAIM_QUEUE_HREF];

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

  it("links the two queues from the title line, each with how many wait", async () => {
    const html = renderToStaticMarkup(await AdminRepostsPage());

    expect(textOfLinkTo(html, TAKEDOWN_QUEUE_HREF)).toBe("Permintaan penurunan (3)");
    expect(textOfLinkTo(html, CLAIM_QUEUE_HREF)).toBe("Klaim menunggu (0)");
    expect(html.indexOf("Klaim menunggu")).toBeLessThan(html.indexOf("Belum ada repost"));
  });

  it("puts both pills inside the page heading, after the title", async () => {
    const html = renderToStaticMarkup(await AdminRepostsPage());

    const heading = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "";
    const markupBeforeFirstPill = heading.slice(0, heading.indexOf("<a "));
    expect(markupBeforeFirstPill.replace(/<[^>]+>/g, "")).toBe("Repost lomba");
    for (const href of QUEUE_HREFS) {
      const anchorTag = openingTagOfLinkTo(heading, href);
      expect(anchorTag).toMatch(/class="status-badge"/);
      expect(anchorTag?.match(/href=/g)).toHaveLength(1);
    }
  });

  it("offers Repost baru as an icon button on a phone", async () => {
    const html = renderToStaticMarkup(await AdminRepostsPage());

    const titleRow = html.match(
      /<div class="page-heading-title-row">([\s\S]*?)<\/h1>([\s\S]*?)<\/header>/,
    );
    const phoneAction = titleRow?.[2]?.match(
      /<div class="page-heading-icon-action page-heading-icon-action-phone">([\s\S]*?)<\/div>/,
    )?.[1];
    expect(phoneAction).toContain('href="/repost/baru?dari=daftar"');
    expect(phoneAction).toContain("Repost baru");
    expect(html).toMatch(/class="page-heading-text-action page-heading-text-action-desktop"/);
  });

  it("gives a queue with something waiting the attention tone and an empty queue the neutral one", async () => {
    const html = renderToStaticMarkup(await AdminRepostsPage());

    expect(openingTagOfLinkTo(html, TAKEDOWN_QUEUE_HREF)).toContain('data-status="closing"');
    expect(openingTagOfLinkTo(html, CLAIM_QUEUE_HREF)).toContain('data-status="closed"');

    countOpenTakedownRequests.mockResolvedValue(0);
    countPendingClaims.mockResolvedValue(2);
    const swappedHtml = renderToStaticMarkup(await AdminRepostsPage());

    expect(openingTagOfLinkTo(swappedHtml, TAKEDOWN_QUEUE_HREF)).toContain('data-status="closed"');
    expect(openingTagOfLinkTo(swappedHtml, CLAIM_QUEUE_HREF)).toContain('data-status="closing"');
    expect(textOfLinkTo(swappedHtml, CLAIM_QUEUE_HREF)).toBe("Klaim menunggu (2)");
  });

  it("names each pill link with its label and its count", async () => {
    const html = renderToStaticMarkup(await AdminRepostsPage());

    expect(textOfLinkTo(html, TAKEDOWN_QUEUE_HREF)).toBe("Permintaan penurunan (3)");
    expect(textOfLinkTo(html, CLAIM_QUEUE_HREF)).toBe("Klaim menunggu (0)");
    for (const href of QUEUE_HREFS) {
      expect(openingTagOfLinkTo(html, href)).not.toContain("aria-label");
    }
  });

  it("draws no queue row under the header", async () => {
    const html = renderToStaticMarkup(await AdminRepostsPage());

    expect(html).not.toContain("<nav");
    expect(html).not.toContain("Antrean repost");
    const buttonStyledQueueLinks = (html.match(/<a [^>]*>/g) ?? []).filter(
      (anchorTag) =>
        QUEUE_HREFS.some((href) => anchorTag.includes(`href="${href}"`)) &&
        /class="[^"]*\bui-button\b/.test(anchorTag),
    );
    expect(buttonStyledQueueLinks).toEqual([]);
  });

  it("shows the pills on the empty state too", async () => {
    const html = renderToStaticMarkup(await AdminRepostsPage());

    for (const href of QUEUE_HREFS) {
      expect(openingTagOfLinkTo(html, href)).not.toBeUndefined();
    }
    expect(html).toContain("Belum ada repost");
  });
});
