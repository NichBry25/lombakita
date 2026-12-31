import { SEARCH_TEXT_MAX_LENGTH } from "@/app/competitions/search-params";
import { SLUG_PATTERN } from "@/server/competitions/competition-core";
import type { PublicListingFilters } from "@/server/competitions/competition-public-service";

export function isInstitutionSlugShaped(value: string): boolean {
  return SLUG_PATTERN.test(value);
}

/** True for an institution filter that holds a text no institution can have as its slug. */
export function isUnshapedInstitutionFilter(institutionSlug: string | undefined): boolean {
  const slug = institutionSlug?.trim().toLowerCase();
  if (!slug) return false;
  return !isInstitutionSlugShaped(slug);
}

export type PublicListingRefusal = {
  code: "institution_slug_invalid" | "search_text_too_long";
  message: string;
};

/** Why an API address answers these filters with 400, or null when it reads them. */
export function publicListingRefusalOf(filters: PublicListingFilters): PublicListingRefusal | null {
  // Only a slug can name an institution, and any other text, a NUL included, would reach the database.
  if (isUnshapedInstitutionFilter(filters.institutionSlug)) {
    return {
      code: "institution_slug_invalid",
      message: "Parameter institutionSlug hanya boleh berisi huruf kecil, angka, dan tanda hubung.",
    };
  }
  if (filters.q && filters.q.length > SEARCH_TEXT_MAX_LENGTH) {
    return {
      code: "search_text_too_long",
      message: `Parameter q maksimal ${SEARCH_TEXT_MAX_LENGTH} karakter.`,
    };
  }
  return null;
}

/**
 * The listing filters a request address asks for, unvalidated: listPublicCompetitions reads each one
 * and drops what it does not know.
 */
export function readPublicListingFilters(url: URL): PublicListingFilters {
  return {
    q: url.searchParams.get("q") ?? undefined,
    topics: url.searchParams.getAll("topic"),
    mode: url.searchParams.get("mode") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    teamSize: url.searchParams.get("teamSize") ?? undefined,
    teamMin: url.searchParams.get("teamMin") ?? undefined,
    teamMax: url.searchParams.get("teamMax") ?? undefined,
    feeMin: url.searchParams.get("feeMin") ?? undefined,
    feeMax: url.searchParams.get("feeMax") ?? undefined,
    location: url.searchParams.get("location") ?? undefined,
    audience: url.searchParams.get("audience") ?? undefined,
    institutionSlug: url.searchParams.get("institutionSlug") ?? undefined,
    sort: url.searchParams.get("sort") ?? undefined,
    page: url.searchParams.has("page")
      ? Number.parseInt(url.searchParams.get("page")!, 10)
      : undefined,
    limit: url.searchParams.has("limit")
      ? Number.parseInt(url.searchParams.get("limit")!, 10)
      : undefined,
  };
}
