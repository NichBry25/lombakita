import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-takedown-request-service");

import { and, count, eq, gt, min } from "drizzle-orm";
import { EMAIL_SHAPE, normalizeEmail } from "@/server/auth/credentials-auth";
import { REPOST_TAKEDOWN_REQUEST_STORED_PER_COMPETITION_LIMIT } from "@/server/auth/rate-limit-constants";
import { getDb, type Database } from "@/server/db/client";
import { competitionContacts, repostTakedownRequests } from "@/server/db/schema";
import { isBody, readText } from "@/server/reposts/repost-body-readers";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import { assertRepostWorkspaceNotSuspended, loadRepost } from "@/server/reposts/repost-store";

const MAX_REQUESTER_EMAIL_LENGTH = 254;
const MAX_REQUEST_REASON_LENGTH = 1000;

type TakedownScope = "whole_listing" | "own_contact_only";

export type ParsedTakedownRequest = {
  requesterEmail: string;
  reason: string;
  scope: TakedownScope;
  contactId: string | null;
};

const SENTENCES = REPOST_VALUE_WORDS.id;

const EMAIL_FIELD = { key: "requesterEmail", label: SENTENCES.fieldNames.requesterEmail };
const REASON_FIELD = { key: "reason", label: SENTENCES.fieldNames.reason };

const readRequesterEmail = (body: Record<string, unknown>): string => {
  const text = readText(body, "requesterEmail", EMAIL_FIELD, MAX_REQUESTER_EMAIL_LENGTH);
  if (text === null) {
    throw invalidRepostValue("requesterEmail", SENTENCES.fixed.email_missing, {
      reason: "email_missing",
    });
  }
  const email = normalizeEmail(text);
  if (!EMAIL_SHAPE.test(email)) {
    throw invalidRepostValue("requesterEmail", SENTENCES.fixed.email_not_valid, {
      reason: "email_not_valid",
    });
  }
  return email;
};

const readReason = (body: Record<string, unknown>): string => {
  const text = readText(body, "reason", REASON_FIELD, MAX_REQUEST_REASON_LENGTH);
  if (text === null) {
    throw invalidRepostValue("reason", SENTENCES.fixed.request_reason_missing, {
      reason: "request_reason_missing",
    });
  }
  return text;
};

const readScope = (body: Record<string, unknown>): TakedownScope => {
  const { scope } = body;
  if (scope === "whole_listing" || scope === "own_contact_only") return scope;
  throw invalidRepostValue("scope", SENTENCES.fixed.takedown_scope_missing, {
    reason: "takedown_scope_missing",
  });
};

const readContactId = (body: Record<string, unknown>): string | null => {
  const { contactId } = body;
  if (contactId === undefined || contactId === null || contactId === "") return null;
  if (typeof contactId !== "string") throw invalidRepostValue("contactId", "Kontak tidak valid.");
  return contactId;
};

const parseTakedownRequest = (input: unknown): ParsedTakedownRequest => {
  if (!isBody(input)) throw invalidRepostValue("body", "Isi permintaan tidak valid.");
  const scope = readScope(input);
  return {
    requesterEmail: readRequesterEmail(input),
    reason: readReason(input),
    scope,
    contactId: scope === "own_contact_only" ? readContactId(input) : null,
  };
};

const notFoundError = (): RepostError =>
  new RepostError("repost_not_found", 404, "Repost tidak ditemukan.");

// A hosted, deleted, draft or taken-down competition all answer as not found, so the form does not
// say which of them a stranger's id is.
const assertRepostIsLive = async (db: Database, competitionId: string): Promise<void> => {
  const repost = await loadRepost(db, competitionId);
  if (repost.status !== "published" || repost.takenDownAt !== null) throw notFoundError();
  await assertRepostWorkspaceNotSuspended(db, repost);
};

const findOpenRequestIdFromEmail = async (
  db: Database,
  competitionId: string,
  requesterEmail: string,
): Promise<string | null> => {
  const [open] = await db
    .select({ id: repostTakedownRequests.id })
    .from(repostTakedownRequests)
    .where(
      and(
        eq(repostTakedownRequests.competitionId, competitionId),
        eq(repostTakedownRequests.requesterEmail, requesterEmail),
        eq(repostTakedownRequests.status, "open"),
      ),
    )
    .limit(1);
  return open?.id ?? null;
};

/**
 * Seconds until the oldest stored request of the window leaves it, when the competition already
 * holds the ceiling of stored requests in the window. Null when there is room.
 */
const secondsUntilStoredRequestsHaveRoom = async (
  db: Database,
  competitionId: string,
  now: Date,
): Promise<number | null> => {
  const { limit, windowSeconds } = REPOST_TAKEDOWN_REQUEST_STORED_PER_COMPETITION_LIMIT;
  const windowStart = new Date(now.getTime() - windowSeconds * 1000);
  const [stored] = await db
    .select({ total: count(), oldest: min(repostTakedownRequests.createdAt) })
    .from(repostTakedownRequests)
    .where(
      and(
        eq(repostTakedownRequests.competitionId, competitionId),
        gt(repostTakedownRequests.createdAt, windowStart),
      ),
    );
  if (!stored || stored.total < limit || stored.oldest === null) return null;
  const secondsLeft = Math.ceil((stored.oldest.getTime() - windowStart.getTime()) / 1000);
  return Math.max(secondsLeft, 1);
};

const assertContactBelongsToRepost = async (
  db: Database,
  competitionId: string,
  contactId: string | null,
): Promise<string> => {
  if (contactId === null) {
    throw new RepostError(
      "repost_takedown_contact_required",
      400,
      "Pilih kontak yang ingin dihapus.",
    );
  }
  const [contact] = await db
    .select({ id: competitionContacts.id })
    .from(competitionContacts)
    .where(
      and(
        eq(competitionContacts.id, contactId),
        eq(competitionContacts.competitionId, competitionId),
      ),
    )
    .limit(1);
  if (!contact) {
    throw new RepostError(
      "repost_takedown_contact_mismatch",
      400,
      "Kontak tidak ditemukan di lomba ini.",
    );
  }
  return contact.id;
};

/**
 * Reads the body of a request and refuses it unless it is well formed and the repost is live. Writes
 * nothing, so a caller can count the request against a bound only once it is worth counting.
 */
export const readTakedownRequestOnLiveRepost = async (
  competitionId: string,
  input: unknown,
  db: Database = getDb(),
): Promise<ParsedTakedownRequest> => {
  const request = parseTakedownRequest(input);
  await assertRepostIsLive(db, competitionId);
  return request;
};

export type StoreTakedownRequestResult =
  | { kind: "accepted"; id: string }
  | { kind: "daily_bound_reached"; retryAfterSeconds: number };

/**
 * Stores a request that `readTakedownRequestOnLiveRepost` accepted. A sender who already has a
 * request open on the competition gets that request's id back and nothing is written, so the answer
 * never says whether an email has an open request. That check runs after every other refusal, so no
 * refusal can differ by the state of the email.
 */
export const storeTakedownRequest = async (
  competitionId: string,
  request: ParsedTakedownRequest,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<StoreTakedownRequestResult> => {
  const contactId =
    request.scope === "own_contact_only"
      ? await assertContactBelongsToRepost(db, competitionId, request.contactId)
      : null;
  const retryAfterSeconds = await secondsUntilStoredRequestsHaveRoom(db, competitionId, now);
  if (retryAfterSeconds !== null) return { kind: "daily_bound_reached", retryAfterSeconds };

  const openRequestId = await findOpenRequestIdFromEmail(db, competitionId, request.requesterEmail);
  if (openRequestId !== null) return { kind: "accepted", id: openRequestId };

  const [row] = await db
    .insert(repostTakedownRequests)
    .values({
      competitionId,
      requesterEmail: request.requesterEmail,
      reason: request.reason,
      scope: request.scope,
      contactId,
      status: "open",
      createdAt: now,
    })
    .returning({ id: repostTakedownRequests.id });
  if (!row) throw new Error("The takedown request insert returned no row");
  return { kind: "accepted", id: row.id };
};
