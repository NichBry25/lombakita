import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SectionNavLinks } from "@/components/navigation/section-nav-links";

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

const INSTITUTION_LINKS = [
  { href: "/institution/seed-academy/competitions", label: "Lomba" },
  { href: "/institution/seed-academy/team", label: "Anggota" },
];

afterEach(cleanup);

describe("the section navigation links", () => {
  it("marks the longest matching link as the current page", () => {
    navigation.pathname = "/finance/payments/tertahan";
    render(<SectionNavLinks links={FINANCE_LINKS} />);

    const tertahan = screen.getByRole("link", { name: "Pembayaran Tertahan" });
    const payments = screen.getByRole("link", { name: "Sengketa Pembayaran" });
    expect(tertahan.getAttribute("aria-current")).toBe("page");
    expect(payments.hasAttribute("aria-current")).toBe(false);
  });

  it("marks a section link current on its child pages", () => {
    navigation.pathname = "/admin/moderation/laporan";
    render(<SectionNavLinks links={ADMIN_LINKS} />);

    const moderation = screen.getByRole("link", { name: "Moderasi" });
    expect(moderation.getAttribute("aria-current")).toBe("page");
  });

  it("marks a section link current when the address is typed with capitals in the slug", () => {
    navigation.pathname = "/Institution/Seed-Academy/team";
    render(<SectionNavLinks links={INSTITUTION_LINKS} />);

    const team = screen.getByRole("link", { name: "Anggota" });
    expect(team.getAttribute("aria-current")).toBe("page");
  });

  it("marks a section link current on a child page of an address typed with capitals", () => {
    navigation.pathname = "/institution/SEED-ACADEMY/competitions/seed-open/participants";
    render(<SectionNavLinks links={INSTITUTION_LINKS} />);

    const competitions = screen.getByRole("link", { name: "Lomba" });
    const team = screen.getByRole("link", { name: "Anggota" });
    expect(competitions.getAttribute("aria-current")).toBe("page");
    expect(team.hasAttribute("aria-current")).toBe(false);
  });

  it("marks no link when none matches", () => {
    navigation.pathname = "/admin";
    render(<SectionNavLinks links={ADMIN_LINKS} />);

    const links = screen.getAllByRole("link");
    expect(links.some((link) => link.hasAttribute("aria-current"))).toBe(false);
  });

  describe("on a row that scrolls sideways", () => {
    function renderWithCurrentLinkAt(left: number, right: number) {
      navigation.pathname = "/admin/moderation";
      const boxSpy = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: HTMLElement) {
          const isRow = this.classList.contains("admin-nav-links");
          const box = isRow ? { left: 0, right: 300 } : { left, right };
          return box as DOMRect;
        });
      const widthSpy = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
      const { container } = render(<SectionNavLinks links={ADMIN_LINKS} />);
      boxSpy.mockRestore();
      widthSpy.mockRestore();
      return container.querySelector<HTMLElement>(".admin-nav-links") as HTMLElement;
    }

    it("scrolls the row to the start of a current link that sits past its end", () => {
      const row = renderWithCurrentLinkAt(320, 400);
      expect(row.scrollLeft).toBe(320);
    });

    it("leaves the row where it is when the current link is fully visible", () => {
      const row = renderWithCurrentLinkAt(40, 120);
      expect(row.scrollLeft).toBe(0);
    });
  });
});
