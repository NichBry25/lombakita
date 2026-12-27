import type { ReactNode } from "react";
import Link from "next/link";
import { LinkPendingSlot } from "@/components/ui";
import { SectionNavLinks } from "@/components/navigation/section-nav-links";
import { wordsIn } from "@/lib/language/words";
import { STAFF_FRAME_WORDS } from "@/lib/language/words/staff-frame-words";
import { requireRolePage } from "@/server/auth/page-guard";
import { readRequestLanguage } from "@/server/language/request-language";

// The return address for every page under /finance/*, for the same reason /admin/layout.tsx carries
// one: a layout cannot read the pathname of the page it wraps.
//
// A SEPARATE SHELL FROM /admin, not a shared one with a widened guard. `requireRolePage` takes one
// role, and the money actions live here for finance_ops only (DEC-0352). Admitting platform_ops
// to this shell, or finance_ops to /admin, would leave each role one forgotten page-level check
// away from the other's actions. Two shells, two roles, no overlap.
const PAGE_PATH = "/finance";

type NavigationWords = (typeof STAFF_FRAME_WORDS)["id"]["financeNavigation"];

const staffLinksOf = (words: NavigationWords) => [
  { href: "/finance/payments", label: words.disputes },
  { href: "/finance/payments/tertahan", label: words.heldPayments },
  { href: "/finance/fee-rules", label: words.feeRules },
];

export default async function FinanceLayout({ children }: { children: ReactNode }) {
  // finance_ops is not a self-service role, so this call also applies the operational MFA challenge
  // by construction, the same choke point every /admin page sits behind.
  await requireRolePage("finance_ops", { callbackPath: PAGE_PATH });
  const language = await readRequestLanguage();
  const words = wordsIn(STAFF_FRAME_WORDS, language).financeNavigation;

  return (
    <div className="admin-shell">
      <nav className="admin-nav admin-nav-picker-only glass-chrome" aria-label={words.name}>
        <Link href="/finance" className="admin-nav-brand">
          Finance Operations
          <LinkPendingSlot />
        </Link>
        <SectionNavLinks links={staffLinksOf(words)} />
      </nav>
      {children}
    </div>
  );
}
