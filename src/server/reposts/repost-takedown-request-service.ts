import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-takedown-request-service");

import { and, eq } from "drizzle-orm";
import { EMAIL_SHAPE, normalizeEmail } from "@/server/auth/credentials-auth";
import { getDb, type Database } from "@/server/db/client";
import { repostContacts, repostTakedownRequests } from "@/server/db/schema";
import { isBody, readText } from "@/server/reposts/repost-body-readers";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import { loadRepost } from "@/server/reposts/repost-store";

const MAX_REQUESTER_EMAIL_LENGTH = 254;
const MAX_REQUEST_REASON_LENGTH = 1000;

type TakedownScope = "whole_listing" | "own_contact_only";

type ParsedTakedownRequest = {
  requesterEmail: string;
  reason: string;
  scope: TakedownScope;
  contactId: string | null;
};

const EMAIL_FIELD = { key: "requesterEmail", label: "Email" };
const REASON_FIELD = { key: "reason", label: "Alasan" };

const readRequesterEmail = (body: Record<string, unknown>): string => {
  const text = readText(body, "requesterEmail", EMAIL_FIELD, MAX_REQUESTER_EMAIL_LENGTH);
  if (text === null) throw invalidRepostValue("requesterEmail", "Email wajib diisi.");
  const email = normalizeEmail(text);
  if (!EMAIL_SHAPE.test(email)) throw invalidRepostValue("requesterEmail", "Email tidak valid.");
  return email;
};

const readReason = (body: Record<string, unknown>): string => {
  const text = readText(body, "reason", REASON_FIELD, MAX_REQUEST_REASON_LENGTH);
  if (text === null) throw invalidRepostValue("reason", "Alasan wajib diisi.");
  return text;
};

const readScope = (body: Record<string, unknown>): TakedownScope => {
  const { scope } = body;
  if (scope === "whole_listing" || scope === "own_contact_only") return scope;
  throw invalidRepostValue("scope", "Pilih apa yang ingin diturunkan.");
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
    .select({ id: repostContacts.id })
    .from(repostContacts)
    .where(and(eq(repostContacts.id, contactId), eq(repostContacts.competitionId, competitionId)))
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
 * Stores one open takedown request on a live repost. Nobody is signed in, so the requester is only
 * an email address and the request is never tied to an account or to an internet address.
 */
export const createTakedownRequest = async (
  competitionId: string,
  input: unknown,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ id: string }> => {
  const request = parseTakedownRequest(input);
  await assertRepostIsLive(db, competitionId);
  const contactId =
    request.scope === "own_contact_only"
      ? await assertContactBelongsToRepost(db, competitionId, request.contactId)
      : null;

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
  return { id: row.id };
};
