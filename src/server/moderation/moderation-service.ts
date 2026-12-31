import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import { institutions, users } from "@/server/db/schema";
import type { AppRole } from "@/lib/access/roles";
import { logger } from "@/lib/logger";
import { assertServerOnly } from "@/server/runtime/assert-server-only";
import { countActiveOwners } from "@/server/institution-members/owner-count";
import { lockInstitutionOwnership } from "@/server/institution-members/owner-membership-lock";
import { lockInstitutionCompetitionsForPlaceCheck } from "@/server/institution-members/live-place";
import { assertAccountNotDeactivated } from "@/server/accounts/deactivated-account";
import {
  dispatchFreezeEffects,
  freezeLiveCompetitionsOfInstitution,
  recordCascadeFreezes,
} from "@/server/competitions/competition-freeze-cascade";
import {
  recordOperatorAuditEntry,
  resolveOperatorActor,
  type OperatorActorTransaction,
} from "@/server/platform-ops/operator-actor";
import {
  assertReasonProvided,
  MODERATION_EVENT,
  ModerationError,
} from "@/server/moderation/moderation-core";
import {
  assertOperatorHasNoInstitutionRelationship,
  OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
} from "@/server/institution-verification/operator-institution-conflict";

assertServerOnly("server/moderation/moderation-service");

// Internal ops/staff roles that must never be suspendable by the moderation tool. Read from the
// live DB `users.role` (not the session) so the guard holds for any future non-route caller.
// finance_ops is protected alongside platform_ops — both are internal privileged accounts, not
// consumer accounts the moderation surface is designed to act on.
const NON_SUSPENDABLE_ROLES: readonly AppRole[] = ["platform_ops", "finance_ops"];

export type UserModerationResult = {
  userId: string;
  suspendedAt: string | null;
  suspensionReason: string | null;
};

export type InstitutionModerationResult = {
  institutionId: string;
  suspendedAt: string | null;
  suspensionReason: string | null;
};

// Suspends a user account with immediate effect. platform_ops accounts are NOT suspendable — this
// guard lives here at the service layer (not only at the route) so any future caller is bound by
// it. State mutation and the audit-log write share one transaction.
export const suspendUser = async (
  actorUserId: string,
  targetUserId: string,
  reason: string,
  db: Database = getDb(),
): Promise<UserModerationResult> => {
  const cleanReason = assertReasonProvided(reason);

  const [target] = await db
    .select({ id: users.id, role: users.role, suspendedAt: users.suspendedAt })
    .from(users)
    .where(eq(users.id, targetUserId))
    .limit(1);

  if (!target) {
    throw new ModerationError("user_not_found", 404, "User not found");
  }
  if (NON_SUSPENDABLE_ROLES.includes(target.role)) {
    throw new ModerationError(
      "cannot_suspend_platform_ops",
      403,
      "Internal ops accounts (platform_ops / finance_ops) cannot be suspended",
    );
  }
  if (target.suspendedAt) {
    throw new ModerationError("user_already_suspended", 409, "User is already suspended");
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    const actor = await resolveOperatorActor(tx, actorUserId, ["platform_ops"]);

    await assertAccountNotDeactivated(tx, targetUserId, ModerationError);

    await tx
      .update(users)
      .set({ suspendedAt: now, suspensionReason: cleanReason, updatedAt: now })
      .where(eq(users.id, targetUserId));
    await recordOperatorAuditEntry(tx, actor, {
      targetUserId,
      eventType: MODERATION_EVENT.userSuspended,
      reason: cleanReason,
    });
  });

  logger.info("moderation.user_suspended", { actorUserId, targetUserId });
  return { userId: targetUserId, suspendedAt: now.toISOString(), suspensionReason: cleanReason };
};

// Reinstates a suspended user. Clears both suspension fields. 409 if the user is not suspended.
export const unsuspendUser = async (
  actorUserId: string,
  targetUserId: string,
  reason: string,
  db: Database = getDb(),
): Promise<UserModerationResult> => {
  const cleanReason = assertReasonProvided(reason);

  const [target] = await db
    .select({ id: users.id, suspendedAt: users.suspendedAt })
    .from(users)
    .where(eq(users.id, targetUserId))
    .limit(1);

  if (!target) {
    throw new ModerationError("user_not_found", 404, "User not found");
  }
  if (!target.suspendedAt) {
    throw new ModerationError("user_not_suspended", 409, "User is not currently suspended");
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    const actor = await resolveOperatorActor(tx, actorUserId, ["platform_ops"]);

    await assertAccountNotDeactivated(tx, targetUserId, ModerationError);

    await tx
      .update(users)
      .set({ suspendedAt: null, suspensionReason: null, updatedAt: now })
      .where(eq(users.id, targetUserId));
    await recordOperatorAuditEntry(tx, actor, {
      targetUserId,
      eventType: MODERATION_EVENT.userUnsuspended,
      reason: cleanReason,
    });
  });

  logger.info("moderation.user_unsuspended", { actorUserId, targetUserId });
  return { userId: targetUserId, suspendedAt: null, suspensionReason: null };
};

// The compare-and-set on suspended_at null leaves an institution that is already suspended as it
// is and answers false. The caller writes the audit row.
export const markInstitutionSuspended = async (
  tx: OperatorActorTransaction,
  institutionId: string,
  reason: string,
  now: Date,
): Promise<boolean> => {
  const changed = await tx
    .update(institutions)
    .set({ suspendedAt: now, suspensionReason: reason, updatedAt: now })
    .where(and(eq(institutions.id, institutionId), isNull(institutions.suspendedAt)))
    .returning({ id: institutions.id });

  return changed.length > 0;
};

const suspensionRetryError = (): ModerationError =>
  new ModerationError(
    "institution_suspend_retry",
    409,
    "The institution's competitions changed while the suspension took its locks. Try again",
  );

const dispatchSuspensionFreezeEffects = (frozenCompetitionIds: string[], epoch: number): void => {
  for (const competitionId of frozenCompetitionIds) {
    dispatchFreezeEffects(competitionId, [
      { competitionId, kind: "frozen_with_suspension", audience: "organizer", epoch },
      { competitionId, kind: "frozen", audience: "participants", epoch },
    ]);
  }
};

// Suspends an institution and freezes its live published hosted competitions in the same
// transaction, with the reason as the freeze note. Every competition lock of the institution is
// taken before the first write. Operational gate distinct from verification_status: a verified
// institution may be suspended.
export const suspendInstitution = async (
  actorUserId: string,
  targetInstitutionId: string,
  reason: string,
  db: Database = getDb(),
): Promise<InstitutionModerationResult> => {
  const cleanReason = assertReasonProvided(reason);

  const { frozenCompetitionIds, suspendedAt } = await db.transaction(async (tx) => {
    const actor = await resolveOperatorActor(tx, actorUserId, ["platform_ops"]);

    await assertOperatorHasNoInstitutionRelationship(
      tx,
      actor,
      targetInstitutionId,
      OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
    );

    const [target] = await tx
      .select({ id: institutions.id, suspendedAt: institutions.suspendedAt })
      .from(institutions)
      .where(eq(institutions.id, targetInstitutionId))
      .limit(1);

    if (!target) {
      throw new ModerationError("institution_not_found", 404, "Institution not found");
    }
    if (target.suspendedAt) {
      throw new ModerationError(
        "institution_already_suspended",
        409,
        "Institution is already suspended",
      );
    }

    await lockInstitutionCompetitionsForPlaceCheck(tx, targetInstitutionId, suspensionRetryError);

    // Read after the locks, so a suspension that waited is not dated before what it waited for.
    const now = new Date();
    const suspended = await markInstitutionSuspended(tx, targetInstitutionId, cleanReason, now);
    if (!suspended) {
      const [current] = await tx
        .select({ id: institutions.id })
        .from(institutions)
        .where(eq(institutions.id, targetInstitutionId))
        .limit(1);

      if (!current) {
        throw new ModerationError("institution_not_found", 404, "Institution not found");
      }
      throw new ModerationError(
        "institution_already_suspended",
        409,
        "Institution is already suspended",
      );
    }

    await recordOperatorAuditEntry(tx, actor, {
      targetInstitutionId,
      eventType: MODERATION_EVENT.institutionSuspended,
      reason: cleanReason,
    });

    const frozen = await freezeLiveCompetitionsOfInstitution(tx, targetInstitutionId, {
      actorUserId,
      note: cleanReason,
      now,
    });
    const frozenIds = frozen.map((competition) => competition.id);
    await recordCascadeFreezes(tx, actor, targetInstitutionId, {
      frozenIds,
      note: cleanReason,
      cause: { kind: "institution_suspension" },
    });

    return { frozenCompetitionIds: frozenIds, suspendedAt: now };
  });

  dispatchSuspensionFreezeEffects(frozenCompetitionIds, suspendedAt.getTime());

  logger.info("moderation.institution_suspended", { actorUserId, targetInstitutionId });
  return {
    institutionId: targetInstitutionId,
    suspendedAt: suspendedAt.toISOString(),
    suspensionReason: cleanReason,
  };
};

// Reinstates a suspended institution. Restores operations (competition create/publish) without
// changing verification_status. It lifts no freeze: each frozen competition stays frozen until staff
// lift it. 409 if not suspended.
export const reinstateInstitution = async (
  actorUserId: string,
  targetInstitutionId: string,
  reason: string,
  db: Database = getDb(),
): Promise<InstitutionModerationResult> => {
  const cleanReason = assertReasonProvided(reason);

  const now = new Date();
  await db.transaction(async (tx) => {
    const actor = await resolveOperatorActor(tx, actorUserId, ["platform_ops"]);

    await assertOperatorHasNoInstitutionRelationship(
      tx,
      actor,
      targetInstitutionId,
      OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
    );

    const [target] = await tx
      .select({ id: institutions.id, suspendedAt: institutions.suspendedAt })
      .from(institutions)
      .where(eq(institutions.id, targetInstitutionId))
      .limit(1);

    if (!target) {
      throw new ModerationError("institution_not_found", 404, "Institution not found");
    }
    if (!target.suspendedAt) {
      throw new ModerationError(
        "institution_not_suspended",
        409,
        "Institution is not currently suspended",
      );
    }

    // Taken before the count below, because that count is a count of OTHER rows: a de-identification
    // revoking the institution's last owner membership and this reinstatement reading the count are
    // two transactions changing different rows, and neither snapshot sees the other's uncommitted
    // work. With nothing keyed on the institution each counts an owner the other is about to remove.
    await lockInstitutionOwnership(tx, [targetInstitutionId]);

    // Reinstating an institution nobody owns restores operations no one can perform. Every owner
    // membership of a de-identified account is revoked, so this is the state the de-identification
    // action leaves a shared institution in when the last owner was the target.
    if ((await countActiveOwners(tx, targetInstitutionId)) === 0) {
      throw new ModerationError(
        "institution_has_no_owner",
        409,
        "Institusi ini tidak memiliki pemilik aktif, sehingga tidak dapat dipulihkan.",
      );
    }

    const changed = await tx
      .update(institutions)
      .set({ suspendedAt: null, suspensionReason: null, updatedAt: now })
      .where(and(eq(institutions.id, targetInstitutionId), isNotNull(institutions.suspendedAt)))
      .returning({ id: institutions.id });

    if (changed.length === 0) {
      const [current] = await tx
        .select({ id: institutions.id })
        .from(institutions)
        .where(eq(institutions.id, targetInstitutionId))
        .limit(1);

      if (!current) {
        throw new ModerationError("institution_not_found", 404, "Institution not found");
      }
      throw new ModerationError(
        "institution_not_suspended",
        409,
        "Institution is not currently suspended",
      );
    }

    await recordOperatorAuditEntry(tx, actor, {
      targetInstitutionId,
      eventType: MODERATION_EVENT.institutionReinstated,
      reason: cleanReason,
    });
  });

  logger.info("moderation.institution_reinstated", { actorUserId, targetInstitutionId });
  return { institutionId: targetInstitutionId, suspendedAt: null, suspensionReason: null };
};
