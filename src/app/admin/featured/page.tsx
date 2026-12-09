import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { competitions, institutions } from "@/server/db/schema";
import { FeaturedCompetitionsTable } from "./featured-competitions-table";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireRolePage } from "@/server/auth/page-guard";

export default async function AdminFeaturedPage() {
  await requireRolePage("platform_ops", { callbackPath: "/admin/featured" });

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
        title="Kompetisi unggulan"
        description="Atur kompetisi yang tampil lebih dulu di halaman kompetisi."
        titleMark={
          rows.length > 0 ? (
            <span className="status-badge data-text">{rows.length} terbit</span>
          ) : null
        }
      />

      {rows.length === 0 && (
        <EmptyState
          kind="nothing-yet"
          title="Belum ada kompetisi yang terbit"
          description="Kompetisi bisa dipilih setelah statusnya Terbit."
        />
      )}

      {rows.length > 0 && <FeaturedCompetitionsTable rows={rows} />}
    </main>
  );
}
