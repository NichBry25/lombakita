import type { ReactNode } from "react";
import Link from "next/link";
import { LinkPendingSlot } from "@/components/ui";
import { SectionNavLinks } from "@/components/navigation/section-nav-links";
import { wordsIn } from "@/lib/language/words";
import { STAFF_FRAME_WORDS } from "@/lib/language/words/staff-frame-words";
import { requireRolePage } from "@/server/auth/page-guard";
import { readRequestLanguage } from "@/server/language/request-language";

// The return address for every page under /admin/*, because a layout cannot read the pathname of
// the page it is wrapping. The admin hub is the honest choice: it is reachable from any /admin/*
// deep link and is one click from each queue, whereas naming a specific queue here returns a
// visitor to a page they never asked for. Returning to the EXACT requested page needs the guard to
// move onto each page, the shape every other role-scoped surface already uses. That is the real
// close of this and is deliberately not done here.
const PAGE_PATH = "/admin";

type NavigationWords = (typeof STAFF_FRAME_WORDS)["id"]["platformNavigation"];

const staffLinksOf = (words: NavigationWords) => [
  { href: "/admin/institutions", label: words.institutions },
  { href: "/admin/moderation", label: words.moderation },
  { href: "/admin/host-checks", label: words.queue },
  { href: "/admin/featured", label: words.featured },
  { href: "/admin/reposts", label: words.reposts },
];

export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requireRolePage("platform_ops", { callbackPath: PAGE_PATH });
  const language = await readRequestLanguage();
  const words = wordsIn(STAFF_FRAME_WORDS, language).platformNavigation;

  return (
    <div className="admin-shell">
      <nav className="admin-nav admin-nav-picker-only glass-chrome" aria-label={words.name}>
        <Link href="/admin" className="admin-nav-brand">
          Platform Operations
          <LinkPendingSlot />
        </Link>
        <SectionNavLinks links={staffLinksOf(words)} />
      </nav>
      {children}
    </div>
  );
}
