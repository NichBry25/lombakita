import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { competitions, institutions } from "@/server/db/schema";
import { FeaturedCompetitionsTable } from "./featured-competitions-table";
import { EmptyState, PageHeader } from "@/components/ui";
import { wordsIn } from "@/lib/language/words";
import { FEATURED_WORDS } from "@/lib/language/words/featured-words";
import { requireRolePage } from "@/server/auth/page-guard";
import { readRequestLanguage } from "@/server/language/request-language";

export default async function AdminFeaturedPage() {
  await requireRolePage("platform_ops", { callbackPath: "/admin/featured" });
  const language = await readRequestLanguage();
  const words = wordsIn(FEATURED_WORDS, language).page;

  const db = getDb();

  const rows = await db
    .select({
      id: competitions.id,
      title: competitions.title,
      isFeatured: competitions.isFeatured,
      featuredOrder: competitions.featuredOrder,
      institutionSlug: institutions.slug,
      institutionName: institutions.displayName,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(and(eq(competitions.status, "published"), isNull(competitions.deletedAt)))
    .orderBy(
      desc(competitions.isFeatured),
      competitions.featuredOrder,
      desc(competitions.createdAt),
    );

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader
        title={words.title}
        description={words.description}
        titleMark={
          rows.length > 0 ? (
            <span className="status-badge data-text">{words.publishedCount(rows.length)}</span>
          ) : null
        }
      />

      {rows.length === 0 && (
        <EmptyState
          kind="nothing-yet"
          title={words.emptyTitle}
          description={words.emptyDescription}
        />
      )}

      {rows.length > 0 && <FeaturedCompetitionsTable rows={rows} />}
    </main>
  );
}
