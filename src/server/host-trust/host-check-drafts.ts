import { and, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { lockAccountRowsAgainstDeletion } from "@/server/accounts/account-deletion-lock";
import { MEMBER_ROLES } from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import type { Database } from "@/server/db/client";
import { HOST_CHECK_PENDING_LOCK_MESSAGE } from "@/lib/competitions/host-check-copy";
import {
  competitions,
  institutionMemberships,
  recruiterVerificationSubmissions,
} from "@/server/db/schema";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/host-trust/host-check-drafts");

export const GONE_DRAFT_CLOSE_REASON = "Ditutup karena draf tidak lagi tersedia.";

export const WITHDRAWN_BY_HOST_CLOSE_REASON = "Ditarik oleh penyelenggara.";

// A draft that a host check can still publish: not deleted and still a draft.
export const isLiveDraft: SQL = and(
  isNull(competitions.deletedAt),
  eq(competitions.status, "draft"),
)!;

// The live draft a host check names, for an EXISTS inside a statement on host check rows.
export const liveDraftOfCheck = (db: Database) =>
  db
    .select({ id: competitions.id })
    .from(competitions)
    .where(and(eq(competitions.id, recruiterVerificationSubmissions.competitionId), isLiveDraft));

export type CompetitionRowLockStrength = "no_key_update" | "key_update";

// A row that names the actor takes FOR KEY SHARE on their users row through its foreign key, and a
// staff decision takes the host's users row FOR UPDATE before it takes other rows. A writer that
// takes the share before its own row lock never waits on staff while staff wait on it.
export const lockActorUsersRowShared = async (tx: Database, actorUserId: string): Promise<void> => {
  await lockAccountRowsAgainstDeletion(tx, [actorUserId]);
};

// Waits for every edit of a live draft that is writing and holds the row until the transaction
// ends. The check insert already holds FOR KEY SHARE on the row through its foreign key, and FOR
// UPDATE would conflict with that share held by a second press, so two presses would wait on each
// other. FOR NO KEY UPDATE conflicts only with another NO KEY UPDATE, so they queue. A host check
// that opens takes this lock after its insert, so an edit that already holds it commits before the
// check becomes visible to staff, and an edit that starts later reads the check. A published or
// deleted row is never locked, because no check can lock it.
export const lockCompetitionRow = async (
  tx: Database,
  competitionId: string,
  strength: CompetitionRowLockStrength = "no_key_update",
): Promise<void> => {
  await tx
    .select({ id: competitions.id })
    .from(competitions)
    .where(and(eq(competitions.id, competitionId), isLiveDraft))
    .for(strength === "key_update" ? "update" : "no key update");
};

// Refuses a write to a draft whose host check is pending_review. Call it inside the transaction
// that writes, before the write, because the lock it takes is what orders the write against a check
// that opens at the same moment. A published or deleted competition is neither locked nor refused.
// A write that changes the slug passes key_update: taking FOR UPDATE here, before any press holds
// FOR KEY SHARE through its check insert, keeps the edit from upgrading its lock behind that share.
export const assertNoPendingHostCheck = async (
  tx: Database,
  competitionId: string,
  strength: CompetitionRowLockStrength = "no_key_update",
): Promise<void> => {
  await lockCompetitionRow(tx, competitionId, strength);
  const [pending] = await tx
    .select({ id: recruiterVerificationSubmissions.id })
    .from(recruiterVerificationSubmissions)
    .innerJoin(competitions, eq(competitions.id, recruiterVerificationSubmissions.competitionId))
    .where(
      and(
        eq(recruiterVerificationSubmissions.competitionId, competitionId),
        eq(recruiterVerificationSubmissions.status, "pending_review"),
        isLiveDraft,
      ),
    )
    .limit(1);
  if (pending) {
    throw new CompetitionError(
      "competition_host_check_pending",
      409,
      HOST_CHECK_PENDING_LOCK_MESSAGE,
    );
  }
};

// A join condition on institution_memberships: the user runs the competition's institution as an
// active owner or staff. A person who left a workspace, or was moved down to member, reads none of
// its drafts through it.
export const runsInstitutionOfCompetition = (userId: string): SQL =>
  and(
    eq(institutionMemberships.institutionId, competitions.institutionId),
    eq(institutionMemberships.userId, userId),
    eq(institutionMemberships.status, "active"),
    inArray(institutionMemberships.membershipRole, MEMBER_ROLES),
  )!;
