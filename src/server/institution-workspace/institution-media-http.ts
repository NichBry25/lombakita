import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { assertUploadUrlAllowed } from "@/server/storage/upload-rate-limit";
import { requireAuthenticatedSession } from "@/server/auth/session";
import {
  INSTITUTION_MEDIA_RULES,
  type InstitutionMediaKind,
} from "@/lib/media/institution-media-rules";
import {
  InstitutionProfileInputError,
  toInstitutionProfileInputErrorResponse,
} from "@/server/institution-workspace/institution-profile-core";
import {
  deleteInstitutionMedia,
  generateInstitutionMediaUploadUrl,
  recordInstitutionMedia,
} from "@/server/institution-workspace/institution-media-service";

const readJson = async (request: Request): Promise<Record<string, unknown>> => {
  try {
    const body = await request.json();
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new Error("not an object");
    }
    return body as Record<string, unknown>;
  } catch {
    throw new InstitutionProfileInputError(
      "institution_profile_invalid_payload",
      "Request body must be a JSON object",
    );
  }
};

type OwnedHandler = (userId: string) => Promise<Response>;

// Runs an owner-scoped handler behind the auth gate + cross-session guard (Rule #16). Does NOT draw
// the upload-URL budget: recording an uploaded key and deleting media mint no presigned URL, so they
// must not consume an allowance whose purpose is to bound minting.
const runOwned = async (request: Request, handler: OwnedHandler): Promise<Response> => {
  try {
    const session = await requireAuthenticatedSession();
    assertSessionMatchesExpectedUser(request, session);

    return await handler(session.user.id);
  } catch (error) {
    if (error instanceof InstitutionProfileInputError) {
      return toInstitutionProfileInputErrorResponse(error);
    }
    return toAccessDeniedResponse(error);
  }
};

// The same, for the handler that DOES mint a presigned PUT URL. MANUAL-D57: this is the only caller of
// the limiter in this file, so a record or delete handler cannot reach the budget by accident, and
// the id it charges is the one `runOwned` resolved from the session and handed to the handler.
const runOwnedUploadUrl = (request: Request, handler: OwnedHandler): Promise<Response> =>
  runOwned(request, async (userId) => {
    const limited = await assertUploadUrlAllowed(userId);
    if (limited) return limited;

    return handler(userId);
  });

const requireAllowedMimeType = (kind: InstitutionMediaKind, value: unknown): string => {
  if (typeof value !== "string" || !INSTITUTION_MEDIA_RULES[kind].mimeTypes.includes(value)) {
    throw new InstitutionProfileInputError(
      "institution_profile_invalid_value",
      "mimeType must be a supported image type",
      { fields: ["mimeType"] },
    );
  }
  return value;
};

const requireFileKey = (value: unknown): string => {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new InstitutionProfileInputError(
      "institution_profile_invalid_value",
      "fileKey is required",
      { fields: ["fileKey"] },
    );
  }
  return value;
};

// The size is client-declared (DEC-0066). The upload address signs it, so storage takes a file of no
// other size. The record step has no way to check it.
const requireSizeWithinLimit = (kind: InstitutionMediaKind, value: unknown): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new InstitutionProfileInputError(
      "institution_profile_invalid_value",
      "sizeBytes must be a positive integer",
      { fields: ["sizeBytes"] },
    );
  }
  if (value > INSTITUTION_MEDIA_RULES[kind].maxBytes) {
    throw new InstitutionProfileInputError(
      "institution_profile_invalid_value",
      "File exceeds the maximum allowed size",
      { fields: ["sizeBytes"] },
    );
  }
  return value;
};

// POST — presign a direct-to-R2 PUT. Writes nothing; the key is recorded by the PUT handler once
// the browser confirms the object landed.
export const institutionMediaUploadUrl = (
  request: Request,
  institutionSlug: string,
  kind: InstitutionMediaKind,
): Promise<Response> =>
  runOwnedUploadUrl(request, async (userId) => {
    const body = await readJson(request);
    const contentType = requireAllowedMimeType(kind, body.mimeType);
    const sizeBytes = requireSizeWithinLimit(kind, body.sizeBytes);
    const grant = await generateInstitutionMediaUploadUrl(userId, institutionSlug, kind, {
      contentType,
      sizeBytes,
    });
    return NextResponse.json(grant, { status: 201 });
  });

export const institutionMediaRecord = (
  request: Request,
  institutionSlug: string,
  kind: InstitutionMediaKind,
): Promise<Response> =>
  runOwned(request, async (userId) => {
    const body = await readJson(request);
    const fileKey = requireFileKey(body.fileKey);
    requireAllowedMimeType(kind, body.mimeType);
    requireSizeWithinLimit(kind, body.sizeBytes);
    await recordInstitutionMedia(userId, institutionSlug, kind, fileKey);
    return NextResponse.json({ ok: true });
  });

export const institutionMediaDelete = (
  request: Request,
  institutionSlug: string,
  kind: InstitutionMediaKind,
): Promise<Response> =>
  runOwned(request, async (userId) => {
    await deleteInstitutionMedia(userId, institutionSlug, kind);
    return NextResponse.json({ ok: true });
  });
