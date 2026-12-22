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

import FinanceLayout from "./layout";

const navLinksOf = (html: string): string[] =>
  Array.from(html.matchAll(/<a href="([^"]+)"/g), (match) => match[1]!);

describe("the finance layout", () => {
  it("opens for finance staff only", async () => {
    await FinanceLayout({ children: null });

    expect(requireRolePage).toHaveBeenCalledWith("finance_ops", { callbackPath: "/finance" });
  });

  it("links the dispute list, the held payments and the fee rules in that order", async () => {
    const html = renderToStaticMarkup(await FinanceLayout({ children: null }));

    expect(navLinksOf(html)).toEqual([
      "/finance",
      "/finance/payments",
      "/finance/payments/tertahan",
      "/finance/fee-rules",
    ]);

    const disputeAt = html.indexOf("Sengketa Pembayaran");
    const heldAt = html.indexOf("Pembayaran Tertahan");
    const feeRulesAt = html.indexOf("Aturan Biaya");
    expect(disputeAt).toBeGreaterThan(-1);
    expect(heldAt).toBeGreaterThan(disputeAt);
    expect(feeRulesAt).toBeGreaterThan(heldAt);
  });

  it("marks the nav so a phone can hide the brand words", async () => {
    const html = renderToStaticMarkup(await FinanceLayout({ children: null }));

    expect(html).toMatch(/<nav class="admin-nav admin-nav-picker-only /);
  });
});
