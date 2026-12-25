import type { ReactNode } from "react";
import {
  institutionSectionsOf,
  type InstitutionSection,
} from "@/components/institution/institution-sections";
import { SectionNavLinks } from "@/components/navigation/section-nav-links";
import { resolveSlugParam } from "@/app/institution/[institutionSlug]/resolve-slug-param";
import { getCurrentSession } from "@/server/auth/session";
import {
  isInstitutionAdminBySlug,
  isInstitutionOwnerBySlug,
} from "@/server/institution-members/member-service";

type InstitutionWorkspaceLayoutProps = {
  children: ReactNode;
  params: Promise<{ institutionSlug: string }>;
};

// Only decides whether the bar shows. It admits and redirects nobody: every page under this layout
// keeps its own guard, so a viewer who is not owner or staff gets the page's own answer, no bar.
async function sectionsForViewerOf(rawSlug: string): Promise<InstitutionSection[] | null> {
  const slug = resolveSlugParam(rawSlug);
  if (!slug) return null;

  const session = await getCurrentSession();
  const viewerUserId = session?.user?.id;
  if (!viewerUserId) return null;

  const isAdmin = await isInstitutionAdminBySlug(viewerUserId, slug);
  if (!isAdmin) return null;

  const viewerIsOwner = await isInstitutionOwnerBySlug(viewerUserId, slug);
  return institutionSectionsOf(slug, viewerIsOwner, "id");
}

export default async function InstitutionWorkspaceLayout({
  children,
  params,
}: InstitutionWorkspaceLayoutProps) {
  const { institutionSlug } = await params;
  const sections = await sectionsForViewerOf(institutionSlug);
  if (!sections) return children;

  const links = sections.map(({ href, label }) => ({ href, label }));

  return (
    <>
      <nav className="admin-nav admin-nav-unpinned glass-chrome" aria-label="Navigasi institusi">
        <SectionNavLinks links={links} />
      </nav>
      {children}
    </>
  );
}
