import type { ReactNode } from "react";
import {
  institutionSectionsOf,
  type InstitutionSection,
} from "@/components/institution/institution-sections";
import { SectionNavLinks } from "@/components/navigation/section-nav-links";
import { resolveSlugParam } from "@/app/institution/[institutionSlug]/resolve-slug-param";
import { wordsIn } from "@/lib/language/words";
import { INSTITUTION_FRAME_WORDS } from "@/lib/language/words/institution-frame-words";
import { getCurrentSession } from "@/server/auth/session";
import {
  isInstitutionAdminBySlug,
  isInstitutionOwnerBySlug,
} from "@/server/institution-members/member-service";
import { readRequestLanguage } from "@/server/language/request-language";

type InstitutionWorkspaceLayoutProps = {
  children: ReactNode;
  params: Promise<{ institutionSlug: string }>;
};

type InstitutionSectionBar = { name: string; sections: InstitutionSection[] };

// Only decides whether the bar shows. It admits and redirects nobody: every page under this layout
// keeps its own guard, so a viewer who is not owner or staff gets the page's own answer, no bar.
async function sectionBarForViewerOf(rawSlug: string): Promise<InstitutionSectionBar | null> {
  const slug = resolveSlugParam(rawSlug);
  if (!slug) return null;

  const session = await getCurrentSession();
  const viewerUserId = session?.user?.id;
  if (!viewerUserId) return null;

  const isAdmin = await isInstitutionAdminBySlug(viewerUserId, slug);
  if (!isAdmin) return null;

  const viewerIsOwner = await isInstitutionOwnerBySlug(viewerUserId, slug);
  const language = await readRequestLanguage();
  const { sectionBarName } = wordsIn(INSTITUTION_FRAME_WORDS, language);
  const sections = institutionSectionsOf(slug, viewerIsOwner, language);
  return { name: sectionBarName, sections };
}

export default async function InstitutionWorkspaceLayout({
  children,
  params,
}: InstitutionWorkspaceLayoutProps) {
  const { institutionSlug } = await params;
  const bar = await sectionBarForViewerOf(institutionSlug);
  if (!bar) return children;

  const links = bar.sections.map(({ href, label }) => ({ href, label }));

  return (
    <>
      <nav className="admin-nav admin-nav-unpinned glass-chrome" aria-label={bar.name}>
        <SectionNavLinks links={links} />
      </nav>
      {children}
    </>
  );
}
