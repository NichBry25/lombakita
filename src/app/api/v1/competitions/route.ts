import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { extractClientIp } from "@/server/auth/client-ip";
import { PUBLIC_COMPETITION_READ_IP_LIMIT } from "@/server/auth/rate-limit-constants";
import { checkClientIpBound, rateLimitedResponse } from "@/server/auth/rate-limit-response";
import { requireAuthenticatedSession } from "@/server/auth/session";
import { assertMayCreateCompetitions, RecruiterTierError } from "@/server/auth/recruiter-tier";
import {
  CompetitionError,
  parseCompetitionCreateInput,
  toCompetitionErrorResponse,
} from "@/server/competitions/competition-core";
import {
  CompetitionTopicsInputError,
  toCompetitionTopicsErrorResponse,
} from "@/server/competitions/competition-topics-core";
import { createCompetitionDraft } from "@/server/competitions/competition-service";
import { listPublicCompetitions } from "@/server/competitions/competition-public-service";
import {
  publicListingRefusalOf,
  readPublicListingFilters,
} from "@/server/competitions/public-listing-query";

// GET — public listing, no auth required.
// Returns only published competitions. Supports filters: q, topic (repeatable, any match), mode,
// status, teamSize, teamMin, teamMax, feeMin, feeMax, location, audience, institutionSlug.
// Sorts: deadline_asc | deadline_desc | created_desc (default).
// Pagination: page (1-indexed, default 1), limit (default 20, max 50).
export async function GET(request: Request): Promise<Response> {
  const clientIp = extractClientIp((name) => request.headers.get(name));
  const ipRate = await checkClientIpBound(clientIp, PUBLIC_COMPETITION_READ_IP_LIMIT);
  if (!ipRate.allowed) return rateLimitedResponse(ipRate.retryAfterSeconds);

  try {
    const url = new URL(request.url);
    const filters = readPublicListingFilters(url);

    const refusal = publicListingRefusalOf(filters);
    if (refusal) return NextResponse.json({ error: refusal }, { status: 400 });

    const result = await listPublicCompetitions(filters);
    return NextResponse.json(result);
  } catch (error) {
    return toAccessDeniedResponse(error);
  }
}

// POST — create a draft competition. Auth required.
// Recruiter tier gate: the caller must hold the
// OPPORTUNITY_CREATION_MIN_TIER threshold (currently `minimal`). The tier check runs after
// session resolution and before any DB write. Institution membership is validated downstream
// inside createCompetitionDraft.
export async function POST(request: Request): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    assertSessionMatchesExpectedUser(request, session);
    await assertMayCreateCompetitions(session.user.id);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new CompetitionError(
        "competition_invalid_payload",
        400,
        "Request body must be valid JSON",
      );
    }
    const input = parseCompetitionCreateInput(body);
    const competition = await createCompetitionDraft(session.user.id, input);
    return NextResponse.json({ competition }, { status: 201 });
  } catch (error) {
    if (error instanceof RecruiterTierError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message, details: error.details } },
        { status: error.status },
      );
    }
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    if (error instanceof CompetitionTopicsInputError) {
      return toCompetitionTopicsErrorResponse(error);
    }
    return toAccessDeniedResponse(error);
  }
}
