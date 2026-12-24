import type { ReactNode } from "react";
import Link from "next/link";
import { LinkPendingSlot } from "@/components/ui";
import { SectionNavLinks } from "@/components/navigation/section-nav-links";
import { requireRolePage } from "@/server/auth/page-guard";

// The return address for every page under /admin/*, because a layout cannot read the pathname of
// the page it is wrapping. The admin hub is the honest choice: it is reachable from any /admin/*
// deep link and is one click from each queue, whereas naming a specific queue here returns a
// visitor to a page they never asked for. Returning to the EXACT requested page needs the guard to
// move onto each page, the shape every other role-scoped surface already uses. That is the real
// close of this and is deliberately not done here.
const PAGE_PATH = "/admin";

const STAFF_LINKS = [
  { href: "/admin/institutions", label: "Institusi" },
  { href: "/admin/moderation", label: "Moderasi" },
  { href: "/admin/host-checks", label: "Antrean" },
  { href: "/admin/featured", label: "Unggulan" },
  { href: "/admin/reposts", label: "Repost" },
];

export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requireRolePage("platform_ops", { callbackPath: PAGE_PATH });

  return (
    <div className="admin-shell">
      <nav
        className="admin-nav admin-nav-picker-only glass-chrome"
        aria-label="Navigasi Platform Operations"
      >
        <Link href="/admin" className="admin-nav-brand">
          Platform Operations
          <LinkPendingSlot />
        </Link>
        <SectionNavLinks links={STAFF_LINKS} />
      </nav>
      {children}
    </div>
  );
}
