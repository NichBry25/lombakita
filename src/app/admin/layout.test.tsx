// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { requireRolePage } = vi.hoisted(() => ({ requireRolePage: vi.fn() }));

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage }));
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

import AdminLayout from "./layout";

const navLinksOf = (html: string): string[] =>
  Array.from(html.matchAll(/<a href="([^"]+)"/g), (match) => match[1]!);

describe("the admin layout", () => {
  it("opens for platform staff only", async () => {
    await AdminLayout({ children: null });

    expect(requireRolePage).toHaveBeenCalledWith("platform_ops", { callbackPath: "/admin" });
  });

  it("links every admin area from its sub-menu in the order of the hub cards, and no money area", async () => {
    const html = renderToStaticMarkup(await AdminLayout({ children: null }));

    expect(navLinksOf(html)).toEqual([
      "/admin",
      "/admin/institutions",
      "/admin/moderation",
      "/admin/host-checks",
      "/admin/featured",
      "/admin/reposts",
    ]);
  });

  it("marks the nav as Platform Operations so a phone can hide the brand words", async () => {
    const html = renderToStaticMarkup(await AdminLayout({ children: null }));

    expect(html).toMatch(/<nav class="admin-nav admin-nav-picker-only /);
  });
});
