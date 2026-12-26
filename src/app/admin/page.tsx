import Link from "next/link";
import { Icon, PageHeader } from "@/components/ui";
import { wordsIn } from "@/lib/language/words";
import { STAFF_FRAME_WORDS } from "@/lib/language/words/staff-frame-words";
import { requireRolePage } from "@/server/auth/page-guard";
import { readRequestLanguage } from "@/server/language/request-language";

type OverviewWords = (typeof STAFF_FRAME_WORDS)["id"]["overview"];

const adminCardsOf = (words: OverviewWords) => [
  { href: "/admin/institutions", ...words.institutions, icon: "building" as const },
  { href: "/admin/moderation", ...words.moderation, icon: "users" as const },
  { href: "/admin/host-checks", ...words.queue, icon: "check-circle" as const },
  { href: "/admin/featured", ...words.featured, icon: "trophy" as const },
  { href: "/admin/reposts", ...words.reposts, icon: "link" as const },
];

export default async function AdminHubPage() {
  await requireRolePage("platform_ops", { callbackPath: "/admin" });
  const language = await readRequestLanguage();
  const words = wordsIn(STAFF_FRAME_WORDS, language).overview;

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader title="Platform Operations" description={words.intro} />
      <nav>
        <ul className="hub-grid admin-hub-grid">
          {adminCardsOf(words).map(({ href, name, description, icon }) => (
            <li key={href}>
              <Link href={href} className="hub-card">
                <span className="hub-card-icon">
                  <Icon name={icon} size="lg" />
                </span>
                <div className="stack-xs">
                  <h2>{name}</h2>
                  <p>{description}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  );
}
