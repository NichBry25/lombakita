import { SLUG_PATTERN } from "@/server/competitions/competition-core";
import type { PublicListingFilters } from "@/server/competitions/competition-public-service";

// Each word of the open search adds a condition to the query.
export const OPEN_SEARCH_TEXT_MAX_LENGTH = 100;

export function isInstitutionSlugShaped(value: string): boolean {
  return SLUG_PATTERN.test(value);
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
