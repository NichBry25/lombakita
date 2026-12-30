import type { MetadataRoute } from "next";
import { STATIC_INDEXABLE_PATHS } from "@/config/indexable-routes";
import { absoluteSiteUrl } from "@/config/site-url";
import { DEFAULT_APP_LANGUAGE } from "@/lib/language/app-languages";
import { searchAlternatesOf } from "@/lib/language/search-addresses";
import { listSitemapCompetitions } from "@/server/competitions/competition-public-service";
import { listSitemapInstitutions } from "@/server/institution-workspace/institution-public-service";

// LAUNCH-D1: the sitemap is read from the database, so without a window it would be built once per
// deploy and keep listing a competition or organizer that has since been withdrawn. The window
// covers every way the list can change, with no change having to ask for a rebuild. It is short so
// that a withdrawn page soon stops being offered to crawlers, and it still spares the database from
// running both listing queries on every crawler request.
export const revalidate = 300;

/**
 * `/sitemap.xml`, enumerated from the database.
 *
 * A static file cannot do this job: the set of indexable pages is mostly competitions and
 * organizers, which change without anyone editing the repository. The two queries behind it decide
 * publication state in SQL, so an unpublished, archived, soft-deleted or suspended entity is never
 * a row this function has to remember to drop.
 *
 * What is here is exactly what `@/config/indexable-routes` says may be indexed, and a page of the
 * public family is listed under its English address too. Nothing else belongs.
 * `indexable-routes.test.ts` fails if a static page or a sample plain address of a database page is
 * disallowed, and `src/app/robots-sitemap.test.ts` fails if an address of its sample sitemap,
 * English ones included, falls under a rule of robots.txt.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [competitions, institutions] = await Promise.all([
    listSitemapCompetitions(),
    listSitemapInstitutions(),
  ]);

  // NO `changeFrequency` OR `priority`. Both were invented here — nobody measured how often a
  // competition page changes, and the priorities were a guess at relative importance. Google
  // ignores both outright, so they added nothing a crawler could use while reading, to anyone
  // opening this file later, as decisions someone had made. `lastModified` stays because it is a
  // fact: it comes from the row's own `updated_at`.
  const staticPages = STATIC_INDEXABLE_PATHS.map((path) => ({ path }));

  const competitionPages = competitions.map((competition) => ({
    path: `/competitions/${competition.institutionSlug}/${competition.slug}`,
    lastModified: competition.updatedAt,
  }));

  const institutionPages = institutions.map((institution) => ({
    path: `/institution/${institution.slug}`,
    lastModified: institution.updatedAt,
  }));

  return [...staticPages, ...competitionPages, ...institutionPages].flatMap(sitemapEntriesOf);
}

type SitemapPage = { path: string; lastModified?: Date };

// One entry for each address of the page. Where there are two, each entry names both.
function sitemapEntriesOf({ path, ...facts }: SitemapPage): MetadataRoute.Sitemap {
  const { languages } = searchAlternatesOf(path, DEFAULT_APP_LANGUAGE);
  if (!languages) return [{ url: absoluteSiteUrl(path), ...facts }];

  const languageUrls = {
    id: absoluteSiteUrl(languages.id),
    en: absoluteSiteUrl(languages.en),
    "x-default": absoluteSiteUrl(languages["x-default"]),
  };
  const alternates = { languages: languageUrls };
  return [languageUrls.id, languageUrls.en].map((url) => ({ url, ...facts, alternates }));
}
