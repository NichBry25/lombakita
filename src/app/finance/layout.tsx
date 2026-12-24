import type { ReactNode } from "react";
import Link from "next/link";
import { LinkPendingSlot } from "@/components/ui";
import { SectionNavLinks } from "@/components/navigation/section-nav-links";
import { requireRolePage } from "@/server/auth/page-guard";

// The return address for every page under /finance/*, for the same reason /admin/layout.tsx carries
// one: a layout cannot read the pathname of the page it wraps.
//
// A SEPARATE SHELL FROM /admin, not a shared one with a widened guard. `requireRolePage` takes one
// role, and the money actions live here for finance_ops only (DEC-0352). Admitting platform_ops
// to this shell, or finance_ops to /admin, would leave each role one forgotten page-level check
// away from the other's actions. Two shells, two roles, no overlap.
const PAGE_PATH = "/finance";

const STAFF_LINKS = [
  { href: "/finance/payments", label: "Sengketa Pembayaran" },
  { href: "/finance/payments/tertahan", label: "Pembayaran Tertahan" },
  { href: "/finance/fee-rules", label: "Aturan Biaya" },
];

export default async function FinanceLayout({ children }: { children: ReactNode }) {
  // finance_ops is not a self-service role, so this call also applies the operational MFA challenge
  // by construction, the same choke point every /admin page sits behind.
  await requireRolePage("finance_ops", { callbackPath: PAGE_PATH });

  return (
    <div className="admin-shell">
      <nav
        className="admin-nav admin-nav-picker-only glass-chrome"
        aria-label="Navigasi Finance Operations"
      >
        <Link href="/finance" className="admin-nav-brand">
          Finance Operations
          <LinkPendingSlot />
        </Link>
        <SectionNavLinks links={STAFF_LINKS} />
      </nav>
      {children}
    </div>
  );
}
