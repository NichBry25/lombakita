import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaffNavLinks } from "@/components/navigation/staff-nav-links";

const navigation = vi.hoisted(() => ({ pathname: "/" }));

vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }));
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});

const FINANCE_LINKS = [
  { href: "/finance/payments", label: "Sengketa Pembayaran" },
  { href: "/finance/payments/tertahan", label: "Pembayaran Tertahan" },
];

const ADMIN_LINKS = [
  { href: "/admin/institutions", label: "Institusi" },
  { href: "/admin/moderation", label: "Moderasi" },
];

afterEach(cleanup);

describe("the staff navigation links", () => {
  it("marks the longest matching link as the current page", () => {
    navigation.pathname = "/finance/payments/tertahan";
    render(<StaffNavLinks links={FINANCE_LINKS} />);

    const tertahan = screen.getByRole("link", { name: "Pembayaran Tertahan" });
    const payments = screen.getByRole("link", { name: "Sengketa Pembayaran" });
    expect(tertahan.getAttribute("aria-current")).toBe("page");
    expect(payments.hasAttribute("aria-current")).toBe(false);
  });

  it("marks a section link current on its child pages", () => {
    navigation.pathname = "/admin/moderation/laporan";
    render(<StaffNavLinks links={ADMIN_LINKS} />);

    const moderation = screen.getByRole("link", { name: "Moderasi" });
    expect(moderation.getAttribute("aria-current")).toBe("page");
  });

  it("marks no link when none matches", () => {
    navigation.pathname = "/admin";
    render(<StaffNavLinks links={ADMIN_LINKS} />);

    const links = screen.getAllByRole("link");
    expect(links.some((link) => link.hasAttribute("aria-current"))).toBe(false);
  });
});
