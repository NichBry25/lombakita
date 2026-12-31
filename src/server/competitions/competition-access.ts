import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { AccessError } from "@/server/auth/access-core";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionChannelEnum,
  competitionContacts,
  competitionRegistrations,
  competitions,
  institutionMemberships,
  institutions,
  type CompetitionLocation,
  type CompetitionMode,
  type CompetitionStatus,
  type InstitutionMembershipRole,
  type InstitutionVerificationStatus,
} from "@/server/db/schema";
import { isHostTrustRemoved, isPublishTrustSatisfied } from "@/server/host-trust/publish-trust";
import { assertServerOnly } from "@/server/runtime/assert-server-only";
import { CompetitionError } from "@/server/competitions/competition-core";

assertServerOnly("server/competitions/competition-access");

// Required-role contract for assertCompetitionAccess.
//   "member" — any active institution_owner or institution_staff in the owning institution
//   "admin"  — only active institution_owner in the owning institution
// institution_member is excluded: no operational access to competition surfaces.
// Mutating routes (PATCH fields, DELETE) require "member".
// Publishing and unpublishing require "member".
export type CompetitionAccessLevel = "member" | "admin";

export type CompetitionChannel = (typeof competitionChannelEnum.enumValues)[number];

// Output projection for every public competition response. fee_amount, fee_currency, and
// is_featured are intentionally excluded — the fee fields are schema-present but API-blocked
// until payments activate in Phase 7, and is_featured is ops-managed rather than public. All
// select() / .returning() calls that flow into a route response must use this projection so
// deferred fields cannot leak.
// CompetitionRow is the inferred shape of this projection and is the public service-layer type.
export const PUBLIC_COMPETITION_COLUMNS = {
  id: competitions.id,
  institutionId: competitions.institutionId,
  createdByUserId: competitions.createdByUserId,
  slug: competitions.slug,
  title: competitions.title,
  description: competitions.description,
  status: competitions.status,
  channel: competitions.channel,
  mode: competitions.mode,
  location: competitions.location,
  locationCity: competitions.locationCity,
  guidebookUrl: competitions.guidebookUrl,
  minTeamSize: competitions.minTeamSize,
  maxTeamSize: competitions.maxTeamSize,
  registrationStartAt: competitions.registrationStartAt,
  registrationEndAt: competitions.registrationEndAt,
  eventStartAt: competitions.eventStartAt,
  eventEndAt: competitions.eventEndAt,
  resultAnnouncementAt: competitions.resultAnnouncementAt,
  minimumParticipantEntries: competitions.minimumParticipantEntries,
  participationConfirmedAt: competitions.participationConfirmedAt,
  cancelledAt: competitions.cancelledAt,
  cancellationReason: competitions.cancellationReason,
  allowCancellation: competitions.allowCancellation,
  cancellationCutoffDays: competitions.cancellationCutoffDays,
  publishedAt: competitions.publishedAt,
  deletedAt: competitions.deletedAt,
  frozenAt: competitions.frozenAt,
  dateCheckRequiredAt: competitions.dateCheckRequiredAt,
  createdAt: competitions.createdAt,
  updatedAt: competitions.updatedAt,
} as const;

// Explicit type — keys here must stay in lockstep with PUBLIC_COMPETITION_COLUMNS above.
// fee_amount, fee_currency, is_featured are intentionally absent (DEC-0022).
export type CompetitionRow = {
  id: string;
  institutionId: string;
  createdByUserId: string | null;
  slug: string;
  title: string;
  description: string;
  status: CompetitionStatus;
  channel: CompetitionChannel;
  mode: CompetitionMode | null;
  location: CompetitionLocation | null;
  locationCity: string | null;
  guidebookUrl: string | null;
  minTeamSize: number | null;
  maxTeamSize: number | null;
  registrationStartAt: Date | null;
  registrationEndAt: Date | null;
  eventStartAt: Date | null;
  eventEndAt: Date | null;
  resultAnnouncementAt: Date | null;
  minimumParticipantEntries: number | null;
  participationConfirmedAt: Date | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  allowCancellation: boolean;
  cancellationCutoffDays: number | null;
  publishedAt: Date | null;
  deletedAt: Date | null;
  frozenAt: Date | null;
  dateCheckRequiredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type CompetitionRowForResponse = Omit<CompetitionRow, "createdByUserId"> & {
  createdByUserId?: string | null;
};

// A repost's poster is created_by_user_id, and the poster id reaches platform_ops only.
export const withoutPosterIdOfRepost = (row: CompetitionRow): CompetitionRowForResponse => {
  if (row.channel === "hosted") return row;
  const response: CompetitionRowForResponse = { ...row };
  delete response.createdByUserId;
  return response;
};

export type CompetitionAccessResult = {
  competition: CompetitionRow;
  membershipRole: InstitutionMembershipRole | null; // null when actor is platform_ops read
};

export type CompetitionMemberAccessResult = CompetitionAccessResult & {
  membershipRole: InstitutionMembershipRole;
};

// institution_member is excluded: the member role has no operational competition access.
export const MEMBER_ROLES: readonly InstitutionMembershipRole[] = [
  "institution_owner",
  "institution_staff",
];

const loadCompetitionById = async (
  competitionId: string,
  db: Database,
): Promise<CompetitionRow | null> => {
  const [row] = await db
    .select(PUBLIC_COMPETITION_COLUMNS)
    .from(competitions)
    .where(and(eq(competitions.id, competitionId), isNull(competitions.deletedAt)))
    .limit(1);
  return row ?? null;
};

const findActiveMembershipRole = async (
  actorUserId: string,
  institutionId: string,
  db: Database,
): Promise<InstitutionMembershipRole | null> => {
  const [row] = await db
    .select({ role: institutionMemberships.membershipRole })
    .from(institutionMemberships)
    .where(
      and(
        eq(institutionMemberships.institutionId, institutionId),
        eq(institutionMemberships.userId, actorUserId),
        eq(institutionMemberships.status, "active"),
      ),
    )
    .limit(1);
  return row?.role ?? null;
};

// Loads the competition (404 if missing or soft-deleted) and verifies that the actor has the
// required membership role within the owning institution. Throws CompetitionError 404 if the
// competition does not exist; AccessError 403 if the membership requirement is not met.
// Reusable across all mutating competition routes.
export const assertCompetitionAccess = async (
  actorUserId: string,
  competitionId: string,
  requiredRole: CompetitionAccessLevel,
  db: Database = getDb(),
): Promise<CompetitionMemberAccessResult> => {
  const competition = await loadCompetitionById(competitionId, db);
  if (!competition) {
    throw new CompetitionError("competition_not_found", 404, "Competition not found");
  }

  const role = await findActiveMembershipRole(actorUserId, competition.institutionId, db);
  if (!role || !MEMBER_ROLES.includes(role)) {
    throw new AccessError("forbidden", 403, "Institution owner/staff access required");
  }
  if (requiredRole === "admin" && role !== "institution_owner") {
    throw new AccessError("forbidden", 403, "institution_owner access required");
  }

  return { competition, membershipRole: role };
};

// Read-only access. Permits platform_ops to read any competition without institution
// membership. Otherwise requires active membership (admin or staff) in the owning institution.
// Used by GET /api/v1/competitions/[competitionId].
export const assertCompetitionRead = async (
  actorUserId: string,
  actorRole: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<CompetitionAccessResult> => {
  const competition = await loadCompetitionById(competitionId, db);
  if (!competition) {
    throw new CompetitionError("competition_not_found", 404, "Competition not found");
  }

  if (actorRole === "platform_ops") {
    return { competition, membershipRole: null };
  }

  const role = await findActiveMembershipRole(actorUserId, competition.institutionId, db);
  if (!role || !MEMBER_ROLES.includes(role)) {
    throw new AccessError("forbidden", 403, "Institution owner/staff access required");
  }

  return { competition, membershipRole: role };
};

/**
 * Whether this account is an active owner or staff member of the institution that runs this
 * competition: the accounts assertCompetitionAccess admits to manage it. They run the competition,
 * so they cannot take part in it. False for a competition that does not exist or is deleted.
 */
export const isCompetitionHost = async (
  userId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const competition = await loadCompetitionById(competitionId, db);
  if (!competition) return false;

  const role = await findActiveMembershipRole(userId, competition.institutionId, db);
  return role !== null && MEMBER_ROLES.includes(role);
};

// The publish trust gate. Trust is read from the database, not the JWT, so a staff decision takes
// effect on the next request. The caller passes the institution id of the competition row that
// assertCompetitionAccess loaded, because isPublishTrustSatisfied reads no membership of the actor.
// Throws CompetitionError 403 competition_recruiter_not_trusted otherwise.
export const assertPublishTrustSatisfied = async (
  actorUserId: string,
  institutionId: string,
  db: Database = getDb(),
): Promise<void> => {
  const trusted = await isPublishTrustSatisfied(actorUserId, institutionId, db);
  if (!trusted) {
    throw new CompetitionError(
      "competition_recruiter_not_trusted",
      403,
      "Publishing requires a trusted host, or a trusted owner of the institution",
    );
  }
};

// After staff remove a person's host trust, that person still runs a live competition but no longer
// changes what the public reads on it. Other members of the workspace are not bound. The caller
// passes only the held fields its write would change, so an unchanged value goes through.
// Throws CompetitionError 403 competition_public_edit_blocked_trust_removed.
export const assertPublicFieldsUnchangedByRemovedHost = async (
  actorUserId: string,
  changedPublicFields: readonly string[],
  db: Database = getDb(),
): Promise<void> => {
  if (changedPublicFields.length === 0) return;
  const trustRemoved = await isHostTrustRemoved(actorUserId, db);
  if (!trustRemoved) return;
  throw new CompetitionError(
    "competition_public_edit_blocked_trust_removed",
    403,
    "A host whose trust staff removed cannot change what the public reads on a published competition",
    { fields: [...changedPublicFields] },
  );
};

// Withdrawing a live competition cancels every registration, so a person whose host trust staff
// removed does not withdraw one. Other members of the workspace are not bound.
// Throws CompetitionError 403 competition_unpublish_blocked_trust_removed.
export const assertUnpublishNotByRemovedHost = async (
  actorUserId: string,
  db: Database = getDb(),
): Promise<void> => {
  const trustRemoved = await isHostTrustRemoved(actorUserId, db);
  if (!trustRemoved) return;
  throw new CompetitionError(
    "competition_unpublish_blocked_trust_removed",
    403,
    "A host whose trust staff removed cannot withdraw a published competition",
  );
};

// A participation decision either cancels every entry or fixes that the competition goes ahead, so a
// person whose host trust staff removed takes none. Other members of the workspace are not bound.
// Throws CompetitionError 403 competition_participation_decision_blocked_trust_removed.
export const assertParticipationDecisionNotByRemovedHost = async (
  actorUserId: string,
  db: Database = getDb(),
): Promise<void> => {
  const trustRemoved = await isHostTrustRemoved(actorUserId, db);
  if (!trustRemoved) return;
  throw new CompetitionError(
    "competition_participation_decision_blocked_trust_removed",
    403,
    "A host whose trust staff removed cannot decide whether a competition goes ahead",
  );
};

const competitionHasContactPerson = async (
  competitionId: string,
  db: Database,
): Promise<boolean> => {
  const [contact] = await db
    .select({ id: competitionContacts.id })
    .from(competitionContacts)
    .where(eq(competitionContacts.competitionId, competitionId))
    .limit(1);
  return contact !== undefined;
};

// Publishing needs at least one contact person participants reach the organiser through.
// Throws CompetitionError 422 competition_organizer_contact_missing.
export const assertCompetitionHasOrganizerContact = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<void> => {
  const [row] = await db
    .select({ id: competitions.id })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);

  if (!row) {
    throw new CompetitionError("competition_not_found", 404, "Competition not found");
  }
  if (!(await competitionHasContactPerson(competitionId, db))) {
    throw new CompetitionError(
      "competition_organizer_contact_missing",
      422,
      "Publishing requires an organizer contact",
    );
  }
};

// A published hosted competition that has lost its contact persons (an account deletion removed
// them, or staff did) refuses every organizer edit save until one is added. A draft passes, because
// publishing refuses it. Call it inside the save transaction, before the write.
// Throws CompetitionError 422 competition_organizer_contact_missing.
export const assertPublishedHostedHasContact = async (
  tx: Database,
  competition: { id: string; channel: CompetitionChannel; status: CompetitionStatus },
): Promise<void> => {
  if (competition.channel !== "hosted" || competition.status !== "published") return;
  if (await competitionHasContactPerson(competition.id, tx)) return;
  throw new CompetitionError(
    "competition_organizer_contact_missing",
    422,
    "Saving a published competition requires a contact person",
  );
};

// THE CHARGING GATE (DEC-0158). Asserts that the institution's verification_status is "verified".
//
// Verification gates the right to CHARGE MONEY, never the right to publish. An unverified
// institution runs free competitions and publishes them normally; what it may not do is take
// payment. Publishing is gated separately by assertPublishTrustSatisfied, the trust of the actor or
// of an owner of the institution, which is why this is not on the generic publish path.
//
// Revocation is read live through this call rather than snapshotted, so an institution whose
// verification is withdrawn stops being able to enable charging immediately. That is a CREDIBILITY
// change, not an operational takedown (DEC-0118): its existing free competitions are untouched and
// still publishable, and an in-flight bukti transfer can still be verified so a candidate who has
// already sent real money is not stranded. Suspension is the takedown axis, enforced separately by
// assertInstitutionNotSuspended.
//
// THIS IS THE ONLY VERIFICATION CHECK for charging. Every caller routes through this one function:
// the fee-setting write path, the publish gate for an already-priced competition, and payment
// creation as the fail-closed backstop. A second, lighter check written elsewhere would be a
// second answer to the same question, and the two would drift.
//
// The tick check gates charging and nothing else. The name check, assertInstitutionNameChecked,
// gates one more thing: the paid publish of a workspace whose tick was won by its organization
// email domain, until staff have checked its name. Free competitions, setting a fee and creating a
// payment are never held for the name.
//
// Throws CompetitionError 422 competition_institution_not_verified.
/**
 * This institution's verification status, or null when no such institution exists.
 *
 * The non-throwing half of the gate below. A surface that has to SAY why charging is unavailable
 * cannot use an assertion, and re-reading the column somewhere else is how the panel and the gate
 * end up disagreeing about the same row.
 */
export const loadInstitutionVerificationStatus = async (
  institutionId: string,
  db: Database = getDb(),
): Promise<InstitutionVerificationStatus | null> => {
  const [row] = await db
    .select({ verificationStatus: institutions.verificationStatus })
    .from(institutions)
    .where(eq(institutions.id, institutionId))
    .limit(1);

  return row?.verificationStatus ?? null;
};

export const assertInstitutionVerified = async (
  institutionId: string,
  db: Database = getDb(),
): Promise<{ verificationStatus: InstitutionVerificationStatus }> => {
  const verificationStatus = await loadInstitutionVerificationStatus(institutionId, db);
  const row = verificationStatus === null ? undefined : { verificationStatus };

  if (!row) {
    throw new CompetitionError("competition_not_found", 404, "Institution not found");
  }
  if (row.verificationStatus !== "verified") {
    throw new CompetitionError(
      "competition_institution_not_verified",
      422,
      "Institusi harus terverifikasi sebelum dapat memungut biaya pendaftaran. Lomba gratis tetap dapat dipublikasikan.",
    );
  }
  return row;
};

export const assertInstitutionNameChecked = async (
  institutionId: string,
  db: Database = getDb(),
): Promise<void> => {
  const [row] = await db
    .select({ tickPath: institutions.tickPath, nameCheckedAt: institutions.nameCheckedAt })
    .from(institutions)
    .where(eq(institutions.id, institutionId))
    .limit(1);

  if (!row) {
    throw new CompetitionError("competition_not_found", 404, "Institution not found");
  }
  if (row.tickPath === "domain" && row.nameCheckedAt === null) {
    throw new CompetitionError(
      "competition_institution_name_check_pending",
      422,
      "The institution name must be checked by staff before a paid competition can be published.",
    );
  }
};

const refuseMissingOrSuspendedInstitution = (row: { suspendedAt: Date | null } | undefined) => {
  if (!row) {
    throw new CompetitionError("competition_not_found", 404, "Institution not found");
  }
  if (row.suspendedAt) {
    throw new CompetitionError(
      "institution_suspended",
      403,
      "This institution has been suspended by platform ops",
    );
  }
};

// Operational suspension gate, parallel to assertInstitutionVerified. Throws
// CompetitionError 403 institution_suspended when the institution's suspended_at is non-null.
// Loads the row itself (mirrors assertInstitutionVerified) so it wires cleanly into both the
// create path (which has no verification call) and the publish path. Suspension is independent of
// verification_status: a verified institution may be suspended and is blocked here regardless.
export const assertInstitutionNotSuspended = async (
  institutionId: string,
  db: Database = getDb(),
): Promise<void> => {
  const [row] = await db
    .select({ suspendedAt: institutions.suspendedAt })
    .from(institutions)
    .where(eq(institutions.id, institutionId))
    .limit(1);

  refuseMissingOrSuspendedInstitution(row);
};

// The same gate with the institution row held FOR SHARE to the end of `tx`: it waits for a
// suspension that has written the row and not committed, and a later suspension waits for `tx`.
export const assertInstitutionNotSuspendedHoldingRow = async (
  institutionId: string,
  tx: Database,
): Promise<void> => {
  const [row] = await tx
    .select({ suspendedAt: institutions.suspendedAt })
    .from(institutions)
    .where(eq(institutions.id, institutionId))
    .for("share")
    .limit(1);

  refuseMissingOrSuspendedInstitution(row);
};

export type CompetitionFreezeRefusalCode = "competition_frozen" | "competition_registration_paused";

export const COMPETITION_FREEZE_REFUSAL_MESSAGES: Record<CompetitionFreezeRefusalCode, string> = {
  competition_frozen: "This competition is under review by Lombakita staff",
  competition_registration_paused:
    "Registration of this competition has not reopened since its review",
};

type CompetitionFreezeRefusal = (code: CompetitionFreezeRefusalCode, message: string) => Error;

const readCompetitionFreezeColumns = async (
  db: Database | Parameters<Parameters<Database["transaction"]>[0]>[0],
  competitionId: string,
): Promise<{ frozenAt: Date | null; dateCheckRequiredAt: Date | null } | null> => {
  const [row] = await db
    .select({
      frozenAt: competitions.frozenAt,
      dateCheckRequiredAt: competitions.dateCheckRequiredAt,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);
  return row ?? null;
};

// Called right after acquireCompetitionParticipationLock, so a freeze that commits while the
// caller waited for the lock is read here. The caller passes its own error class so each route
// keeps its own error mapping.
export const assertCompetitionTakesNewParticipantsUnderLock = async (
  tx: Database | Parameters<Parameters<Database["transaction"]>[0]>[0],
  competitionId: string,
  refuse: CompetitionFreezeRefusal,
): Promise<void> => {
  const row = await readCompetitionFreezeColumns(tx, competitionId);
  if (row?.frozenAt) {
    throw refuse("competition_frozen", COMPETITION_FREEZE_REFUSAL_MESSAGES.competition_frozen);
  }
  if (row?.dateCheckRequiredAt) {
    throw refuse(
      "competition_registration_paused",
      COMPETITION_FREEZE_REFUSAL_MESSAGES.competition_registration_paused,
    );
  }
};

// Frozen-only gate for transfer proofs, called right after the participation lock, and for
// participant uploads, which take no lock. The caller passes its own error class so each route
// keeps its own error mapping.
export const assertCompetitionNotFrozen = async (
  db: Database | Parameters<Parameters<Database["transaction"]>[0]>[0],
  competitionId: string,
  refuse: (code: "competition_frozen", message: string) => Error,
): Promise<void> => {
  const row = await readCompetitionFreezeColumns(db, competitionId);
  if (row?.frozenAt) {
    throw refuse("competition_frozen", COMPETITION_FREEZE_REFUSAL_MESSAGES.competition_frozen);
  }
};

// The organizer side of a frozen competition is view only. A write that holds no loaded row or
// reads under the participation lock calls assertCompetitionNotFrozen with this refuse.
export const competitionFrozenError = (
  code: "competition_frozen",
  message: string,
): CompetitionError => new CompetitionError(code, 409, message);

// The pure assert reads a row the caller already holds, so it adds no read.
export const assertCompetitionNotFrozenForOrganizer = (competition: {
  frozenAt: Date | null;
}): void => {
  if (competition.frozenAt) {
    throw competitionFrozenError(
      "competition_frozen",
      COMPETITION_FREEZE_REFUSAL_MESSAGES.competition_frozen,
    );
  }
};

const COMPETITION_NOT_HOSTED_MESSAGE =
  "This competition is a repost, so the hosted flow does not apply to it";

export type CompetitionNotHostedRefusal = (
  code: "competition_not_hosted",
  message: string,
) => Error;

export const competitionNotHostedError = (
  code: "competition_not_hosted",
  message: string,
): CompetitionError => new CompetitionError(code, 409, message);

// The pure assert reads a row the caller already holds, so it adds no read. channel never changes
// after the row exists, so a row read before a lock is as good as one read under it.
export const assertCompetitionIsHosted = (
  competition: { channel: CompetitionChannel },
  refuse: CompetitionNotHostedRefusal,
): void => {
  if (competition.channel !== "hosted") {
    throw refuse("competition_not_hosted", COMPETITION_NOT_HOSTED_MESSAGE);
  }
};

// The checks every host write on a hosted competition's own parts (posters, contacts, the reader)
// starts with: an active owner or staff member, a hosted competition, and not frozen. The pending
// host check is not here because it must be read under the competitions row lock.
export const assertHostMayEditHostedCompetition = async (
  db: Database,
  userId: string,
  competitionId: string,
): Promise<CompetitionMemberAccessResult> => {
  const access = await assertCompetitionAccess(userId, competitionId, "member", db);
  assertCompetitionIsHosted(access.competition, competitionNotHostedError);
  assertCompetitionNotFrozenForOrganizer(access.competition);
  return access;
};

// Guard for the published → draft unpublish transition.
// Counts any non-cancelled competition_registrations row for the given competition; individual
// and team registrations both write to this table, so no type discrimination is needed here.
export const hasActiveRegistrationsForCompetition = async (
  competitionId: string,
  db: Database | Parameters<Parameters<Database["transaction"]>[0]>[0] = getDb(),
): Promise<boolean> => {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );
  return (row?.count ?? 0) > 0;
};
