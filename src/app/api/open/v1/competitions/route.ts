import { NextResponse } from "next/server";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { extractClientIp } from "@/server/auth/client-ip";
import { PUBLIC_COMPETITION_READ_IP_LIMIT } from "@/server/auth/rate-limit-constants";
import { checkClientIpBound, rateLimitedResponse } from "@/server/auth/rate-limit-response";
import {
  OPEN_SEARCH_TEXT_MAX_LENGTH,
  isInstitutionSlugShaped,
  readPublicListingFilters,
} from "@/server/competitions/public-listing-query";
import { searchOpenCompetitions } from "@/server/open-api/open-competitions";

// GET: the public competition search for programs. No session and no cookie is read, so the answer
// is always the signed-out one. Filters, sorts and paging are those of GET /api/v1/competitions.
export async function GET(request: Request): Promise<Response> {
  const clientIp = extractClientIp((name) => request.headers.get(name));
  const ipRate = await checkClientIpBound(clientIp, PUBLIC_COMPETITION_READ_IP_LIMIT);
  if (!ipRate.allowed) return rateLimitedResponse(ipRate.retryAfterSeconds);

  try {
    const url = new URL(request.url);
    const filters = readPublicListingFilters(url);

    // Only a slug can name an institution, and any other text, a NUL included, would reach the database.
    const institutionSlug = filters.institutionSlug?.trim().toLowerCase();
    if (institutionSlug && !isInstitutionSlugShaped(institutionSlug)) {
      return NextResponse.json(
        {
          error: {
            code: "institution_slug_invalid",
            message:
              "Parameter institutionSlug hanya boleh berisi huruf kecil, angka, dan tanda hubung.",
          },
        },
        { status: 400 },
      );
    }

    if (filters.q && filters.q.length > OPEN_SEARCH_TEXT_MAX_LENGTH) {
      return NextResponse.json(
        {
          error: {
            code: "search_text_too_long",
            message: `Parameter q maksimal ${OPEN_SEARCH_TEXT_MAX_LENGTH} karakter.`,
          },
        },
        { status: 400 },
      );
    }

    const result = await searchOpenCompetitions(filters);
    return NextResponse.json(result);
  } catch (error) {
    return toAccessDeniedResponse(error);
  }
}
