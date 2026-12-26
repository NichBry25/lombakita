import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TablePaging } from "@/components/dashboard/table-parts";
import { HeaderPictureTile, Icon, TileHeader } from "@/components/ui";
import { pageSizeOf, ROWS_KEY } from "@/lib/pagination/page-size";
import { redirectPastLastPage } from "@/lib/pagination/past-last-page";
import { keptAddressValues, PAGE_KEY, type PagingAddress } from "@/lib/pagination/paging-address";
import { CompetitionFilterBar } from "@/app/competitions/competition-filter-bar";
import { CompetitionSearchForm } from "@/app/competitions/competition-search-form";
import {
  clearedListingHref,
  competitionsHref,
  listingFiltersOf,
  readCompetitionSearchParams,
  type ListingAddress,
  type RawCompetitionSearchParams,
} from "@/app/competitions/search-params";
import { InstitutionPublicView } from "@/components/institution/institution-public-view";
import {
  institutionSectionsOf,
  sectionDescriptionOf,
} from "@/components/institution/institution-sections";
import {
  isInstitutionAdminBySlug,
  isInstitutionOwnerBySlug,
} from "@/server/institution-members/member-service";
import { getCurrentSession } from "@/server/auth/session";
import { readRequestLanguage } from "@/server/language/request-language";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_LIST_WORDS } from "@/lib/language/words/competition-list-words";
import { INSTITUTION_FRAME_WORDS } from "@/lib/language/words/institution-frame-words";
import { ORGANIZER_PUBLIC_WORDS } from "@/lib/language/words/organizer-public-words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { searchAlternatesOf } from "@/lib/language/search-addresses";
import { resolveChargingReadiness } from "@/server/finance/charging-readiness";
import { ChargingReadinessPanel } from "@/components/institution/charging-readiness-panel";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import { requireRolePage } from "@/server/auth/page-guard";
import { loadInstitutionVerificationSummaryBySlug } from "@/server/institution-workspace/institution-service";
import { resolveInstitutionMediaUrl } from "@/server/institution-workspace/institution-media-urls";
import {
  ANONYMOUS_INSTITUTION_VIEWER,
  getPublicInstitution,
  type InstitutionPublicViewer,
} from "@/server/institution-workspace/institution-public-service";
import {
  listPublicCompetitions,
  PUBLIC_LISTING_PAGE_SIZE,
} from "@/server/competitions/competition-public-service";
import { resolveSlugParam } from "@/app/institution/[institutionSlug]/resolve-slug-param";

type InstitutionHubPageProps = {
  params: Promise<{ institutionSlug: string }>;
  searchParams: Promise<RawCompetitionSearchParams>;
};

// Owners and staff land on the management board; everyone else — signed out, signed in as a
// candidate, or a member of a different institution — sees the organizer's public page at the same
// URL. `?tampilan=publik` lets an owner look at their own public page, which they otherwise never
// could.
const PUBLIC_VIEW_PARAM = "publik";

// A workspace hidden from the public, a suspended one for example, still opens for its owner and
// staff, so they get its name in the tab. Everyone else gets the not-found title. Not indexed: the
// root layout's noindex stays in force because no robots value is set here.
async function workspaceTitleForItsAdmin(slug: string, notFoundTitle: string): Promise<string> {
  const session = await getCurrentSession();
  if (!session?.user?.id) return notFoundTitle;
  const isAdmin = await isInstitutionAdminBySlug(session.user.id, slug);
  if (!isAdmin) return notFoundTitle;
  const summary = await loadInstitutionVerificationSummaryBySlug(slug);
  return summary ? `${summary.displayName} · Lombakita` : notFoundTitle;
}

export async function generateMetadata({ params }: InstitutionHubPageProps): Promise<Metadata> {
  const { institutionSlug } = await params;
  const slug = resolveSlugParam(institutionSlug);
  const institution = slug ? await getPublicInstitution(slug) : null;
  const language = await readRequestLanguage();
  const titleWords = wordsIn(PAGE_TITLE_WORDS, language);

  if (!slug) {
    return { title: titleWords.notFoundTitle };
  }
  if (!institution) {
    return { title: await workspaceTitleForItsAdmin(slug, titleWords.notFoundTitle) };
  }

  const title = `${institution.name} · Lombakita`;
  const description = institution.description ?? titleWords.organizerDescription(institution.name);
  const alternates = searchAlternatesOf(`/institution/${institution.slug}`, language);

  return {
    title,
    description,
    // Every institution page that renders is indexable, and listSitemapInstitutions lists the same
    // institutions.
    robots: INDEXABLE_ROBOTS,
    alternates,
    openGraph: {
      title,
      description,
      url: alternates.canonical,
      type: "profile",
      siteName: "Lombakita",
      images: institution.logoUrl ? [{ url: institution.logoUrl }] : undefined,
    },
    twitter: {
      card: institution.logoUrl ? "summary_large_image" : "summary",
      title,
      description,
    },
  };
}

export default async function InstitutionHubPage({
  params,
  searchParams,
}: InstitutionHubPageProps) {
  const { institutionSlug } = await params;
  const rawSearchParams = await searchParams;
  const tampilan = rawSearchParams.tampilan;

  const slug = resolveSlugParam(institutionSlug);
  if (!slug) notFound();

  const base = `/institution/${slug}`;

  // The guard deliberately runs AFTER the membership check rather than before it: this URL is now
  // a public page for anyone who is not running the institution, so requiring a recruiter session
  // up front would bounce every visitor to sign-in.
  const session = await getCurrentSession();
  const isAdmin = session?.user?.id ? await isInstitutionAdminBySlug(session.user.id, slug) : false;

  if (!isAdmin || tampilan === PUBLIC_VIEW_PARAM) {
    // `isPlatformOps` and `isPreview` are read here and resolved in the service, so the contact
    // decision is made against the database for THIS viewer rather than by a client that could be
    // wrong about who is looking.
    const viewer = session?.user?.suspendedAt
      ? ANONYMOUS_INSTITUTION_VIEWER
      : {
          userId: session?.user?.id ?? null,
          isPlatformOps:
            session?.user?.role === "platform_ops" && session.user.mfaStatus === "satisfied",
          isPreview: tampilan === PUBLIC_VIEW_PARAM,
        };
    return renderPublicView(slug, viewer, rawSearchParams);
  }

  const language = await readRequestLanguage();
  await requireRolePage("recruiter", { callbackPath: addressInLanguage(language, base) });

  const viewerUserId = session?.user?.id;
  const viewerIsOwner = viewerUserId ? await isInstitutionOwnerBySlug(viewerUserId, slug) : false;

  const verificationSummary = await loadInstitutionVerificationSummaryBySlug(slug);
  const isVerified = verificationSummary?.verificationStatus === "verified";
  const institutionName = verificationSummary?.displayName || slug;
  const logoUrl = await resolveInstitutionMediaUrl(verificationSummary?.logoR2Key ?? null);

  // DEC-0170: a defined runtime state, surfaced where the organiser can act on it rather than left
  // for a candidate to discover by failing to register.
  const chargingReadiness = verificationSummary
    ? await resolveChargingReadiness(verificationSummary.institutionId)
    : null;

  const sections = institutionSectionsOf(slug, viewerIsOwner, language);
  const words = wordsIn(INSTITUTION_FRAME_WORDS, language);

  return (
    <main className="page-shell app-page institution-hub-page">
      <TileHeader
        tile={<HeaderPictureTile pictureUrl={logoUrl} motifSeedText={institutionName} />}
        title={institutionName}
        backHref="/recruiter-dashboard"
        backName={words.dashboardName}
        language={language}
        endLink={{
          href: addressInLanguage(language, `${base}?tampilan=${PUBLIC_VIEW_PARAM}`),
          label: words.publicViewLink,
          icon: "eye",
        }}
      />
      {chargingReadiness && !chargingReadiness.ready ? (
        <ChargingReadinessPanel
          blockers={chargingReadiness.blockers}
          institutionSlug={slug}
          viewerIsOwner={viewerIsOwner}
        />
      ) : null}

      <nav aria-label={words.sectionsName}>
        <ul className="hub-grid institution-hub-grid">
          {sections.map((section) => (
            <li key={section.href}>
              <Link href={section.href} className="hub-card">
                <span className="hub-card-icon">
                  <Icon name={section.icon} size="lg" />
                </span>
                <div className="stack-xs">
                  <h2>{section.label}</h2>
                  <p>{sectionDescriptionOf(section, isVerified)}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  );
}

// The organizer's competitions are a listing like Jelajahi's, scoped to this organizer: the same
// search box, filter row and page links, with the address of this page.
async function renderPublicView(
  slug: string,
  viewer: InstitutionPublicViewer,
  rawSearchParams: RawCompetitionSearchParams,
) {
  const institution = await getPublicInstitution(slug, viewer);
  if (!institution) notFound();

  const params = readCompetitionSearchParams(rawSearchParams);
  const language = await readRequestLanguage();
  const listing: ListingAddress = {
    path: addressInLanguage(language, `/institution/${institution.slug}`),
    fixedParams:
      rawSearchParams.tampilan === PUBLIC_VIEW_PARAM ? { tampilan: PUBLIC_VIEW_PARAM } : undefined,
  };
  const pageSize = pageSizeOf(rawSearchParams[ROWS_KEY], PUBLIC_LISTING_PAGE_SIZE);
  const { data: competitions, meta } = await listPublicCompetitions({
    ...listingFiltersOf(params),
    institutionSlug: institution.slug,
    limit: pageSize,
  });
  const pagingAddress: PagingAddress = {
    path: listing.path,
    kept: keptAddressValues(rawSearchParams, [PAGE_KEY, ROWS_KEY]),
    defaultPageSize: PUBLIC_LISTING_PAGE_SIZE,
  };
  redirectPastLastPage(pagingAddress, { page: meta.page, total: meta.total, pageSize });
  const clearedHref = clearedListingHref(params, listing);
  const isNarrowed = competitionsHref(params, { page: undefined }, listing) !== clearedHref;
  const words = wordsIn(ORGANIZER_PUBLIC_WORDS, language);
  const listWords = wordsIn(COMPETITION_LIST_WORDS, language);

  return (
    <InstitutionPublicView
      language={language}
      institution={institution}
      competitions={competitions}
      clearFiltersHref={isNarrowed ? clearedHref : undefined}
      listingControls={
        <>
          <CompetitionSearchForm params={params} listing={listing} />
          <CompetitionFilterBar
            params={params}
            listing={listing}
            resultCount={
              <p className="filter-result-title">
                <span role="status">{listWords.resultCount(meta.total)}</span>
              </p>
            }
          />
        </>
      }
      listingPagination={
        <TablePaging
          label={words.pagingName}
          className="card-list-paging"
          firstIndex={(meta.page - 1) * meta.limit}
          shownCount={competitions.length}
          total={meta.total}
          page={meta.page}
          totalPages={meta.totalPages}
          pageSize={meta.limit}
          address={pagingAddress}
        />
      }
    />
  );
}
