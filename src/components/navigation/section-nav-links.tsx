"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef } from "react";
import { LinkPendingSlot, SideScrollRow } from "@/components/ui";

export type SectionNavLink = { href: string; label: string };

function findCurrentHref(links: SectionNavLink[], pathname: string): string | null {
  const lowerCasePathname = pathname.toLowerCase();
  const matching = links.filter((link) => {
    const lowerCaseHref = link.href.toLowerCase();
    return lowerCasePathname === lowerCaseHref || lowerCasePathname.startsWith(`${lowerCaseHref}/`);
  });
  if (matching.length === 0) {
    return null;
  }
  const longest = matching.reduce((best, link) =>
    link.href.length > best.href.length ? link : best,
  );
  return longest.href;
}

// Moves only the row's own scroll position, because scrollIntoView can scroll the page too.
// It scrolls to the link's start, a snap point, because the row snaps back from any other offset.
function scrollRowToShowLink(row: HTMLElement, link: HTMLElement) {
  const rowBox = row.getBoundingClientRect();
  const linkBox = link.getBoundingClientRect();
  const isFullyVisible = linkBox.left >= rowBox.left && linkBox.right <= rowBox.right;
  if (isFullyVisible) {
    return;
  }
  const linkStart = row.scrollLeft + linkBox.left - rowBox.left;
  row.scrollLeft = linkStart;
}

export function SectionNavLinks({ links }: { links: SectionNavLink[] }) {
  const pathname = usePathname() ?? "";
  const currentHref = findCurrentHref(links, pathname);
  const rowRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const row = rowRef.current;
    const currentLink = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!row || !currentLink) {
      return;
    }
    scrollRowToShowLink(row, currentLink);
  }, [currentHref]);

  return (
    <SideScrollRow className="admin-nav-links" rowRef={rowRef}>
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          aria-current={link.href === currentHref ? "page" : undefined}
        >
          {link.label}
          <LinkPendingSlot />
        </Link>
      ))}
    </SideScrollRow>
  );
}
