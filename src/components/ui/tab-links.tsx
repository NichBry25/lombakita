import Link from "next/link";
import { SideScrollRow } from "./side-scroll";

export type TabLink = { href: string; label: string; isCurrent: boolean };

/**
 * A row of tabs that are pages: each tab is a link to its own address, and the current one is
 * marked for assistive technology as the current page. A second row under the first reads as
 * the sections of the current tab.
 */
export function TabLinks({
  label,
  links,
  level = "page",
}: {
  label: string;
  links: readonly TabLink[];
  level?: "page" | "section";
}) {
  return (
    <nav aria-label={label} className="ui-tablinks-frame">
      <SideScrollRow as="ul" className="ui-tablist ui-tablinks" data-level={level}>
        {links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              className="ui-tab"
              aria-current={link.isCurrent ? "page" : undefined}
            >
              {link.label}
            </Link>
          </li>
        ))}
      </SideScrollRow>
    </nav>
  );
}
