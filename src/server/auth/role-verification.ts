import { eq, sql } from "drizzle-orm";
import { sessionHasRole } from "@/lib/access/roles";
import { logger } from "@/lib/logger";
import { getDb, type Database } from "@/server/db/client";
import { users } from "@/server/db/schema";
import type { CandidateProfileInput } from "@/server/candidate/candidate-profile-core";
import { insertCandidateProfileInTransaction } from "@/server/candidate/candidate-profile-service";
import { trustHostInTransaction } from "@/server/host-trust/host-trust-service";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/auth/role-verification");

// Role verification entry points.
//
// The set of roles a user-level account may verify. Note this is intentionally narrower than
// AppRole — `reviewer_or_judge`, `platform_ops`, and `finance_ops` are not user-self-verifiable
// role-modes; they are operational roles outside the candidate/recruiter dual-mode model.
//
// Must stay identical to SELF_SERVICE_ROLES in @/lib/access/roles: this list decides which roles
// can be ACQUIRED, that one decides which roles may acquire them. The two are asserted equal in
// page-guard.test.ts so they cannot drift apart silently.
export const VERIFIABLE_ROLES = ["candidate", "recruiter"] as const;
export type VerifiableRole = (typeof VERIFIABLE_ROLES)[number];

export const isVerifiableRole = (value: unknown): value is VerifiableRole => {
  return typeof value === "string" && (VERIFIABLE_ROLES as readonly string[]).includes(value);
};

export type VerificationState = {
  candidateVerified: boolean;
  recruiterVerified: boolean;
};

// hostTrusted is true when the account's recruiter tier is elevated once the step commits.
export type RoleVerificationResult = VerificationState & { hostTrusted: boolean };

const readVerificationState = async (
  userId: string,
  db: Database = getDb(),
): Promise<VerificationState | null> => {
  const [row] = await db
    .select({
      candidateVerifiedAt: users.candidateVerifiedAt,
      recruiterVerifiedAt: users.recruiterVerifiedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!row) return null;

  return {
    candidateVerified: row.candidateVerifiedAt !== null,
    recruiterVerified: row.recruiterVerifiedAt !== null,
  };
};

// Returns the set of verifiable roles the account has NOT yet verified. Pure derivation against
// the live DB row — not the JWT — because the JWT may be one refresh cycle stale after a fresh
// verification grant. Visibility-decision callers must read from here, not from
// session.user.verifiedRoles.
export const getUnverifiedRoles = async (
  userId: string,
  db: Database = getDb(),
): Promise<VerifiableRole[]> => {
  const state = await readVerificationState(userId, db);
  if (!state) return [];
  const unverified: VerifiableRole[] = [];
  if (!state.candidateVerified) unverified.push("candidate");
  if (!state.recruiterVerified) unverified.push("recruiter");
  return unverified;
};

// Returns the single verified role on the account, or null if the account holds 0 or 2 verified
// roles. Used to drive: which dashboard the post-login redirect lands on for single-role
// accounts, and which dashboard "Skip for now" routes to.
export const getSoleVerifiedRole = async (
  userId: string,
  db: Database = getDb(),
): Promise<VerifiableRole | null> => {
  const state = await readVerificationState(userId, db);
  if (!state) return null;
  if (state.candidateVerified && !state.recruiterVerified) return "candidate";
  if (!state.candidateVerified && state.recruiterVerified) return "recruiter";
  return null;
};

// The rule of the pages that only a candidate opens, asked for an account that has no session.
export const accountHasCandidateRole = async (
  userId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const [row] = await db
    .select({
      role: users.role,
      candidateVerifiedAt: users.candidateVerifiedAt,
      recruiterVerifiedAt: users.recruiterVerifiedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!row) return false;

  const verifiedRoles: VerifiableRole[] = [];
  if (row.candidateVerifiedAt !== null) verifiedRoles.push("candidate");
  if (row.recruiterVerifiedAt !== null) verifiedRoles.push("recruiter");
  return sessionHasRole(row.role, verifiedRoles, "candidate");
};

// Returns true iff the post-login interstitial should fire this login session. Server-side
// logic only — never re-derive on the client. Dismissal carrier is the JWT-side
// `secondRolePromptDismissed` flag, set via useSession().update() when the user clicks
// "Skip for now"; the flag clears naturally on next sign-in because a fresh JWT is minted.
export const isSecondRoleVerificationPromptDue = async (
  userId: string,
  dismissedThisSession: boolean,
  db: Database = getDb(),
): Promise<boolean> => {
  if (dismissedThisSession) return false;
  const unverified = await getUnverifiedRoles(userId, db);
  // Prompt is due only when exactly one role remains unverified. Both-verified accounts have
  // no second role to prompt for; zero-verified accounts cannot exist (DB CHECK
  // users_one_verified_role_chk) but we fail-closed anyway.
  return unverified.length === 1;
};

export class RoleVerificationError extends Error {
  constructor(
    public readonly code:
      | "role_already_verified"
      | "invalid_role"
      | "user_not_found"
      | "candidate_profile_required",
    public readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

// Flips the per-role `*_verified_at` timestamp together with that role's onboarding data, in one
// transaction. Guarded so it cannot re-verify an already-verified role.
//
// `candidateProfile` carries the four onboarding fields when a recruiter-first account verifies the
// candidate role here. It is written in the SAME transaction as the candidate verification grant, so
// this path never grants candidate access without an onboarding profile — parity with the
// credentials- and OAuth-signup candidacy paths. Required when `role === "candidate"`.
//
// The host step (`role === "recruiter"`) takes no form and writes no host request. Automatic trust
// runs in the same transaction after the grant, because its eligibility reads the host role and the
// tier that the grant writes.
export const markRoleAsVerified = async (
  userId: string,
  role: VerifiableRole,
  candidateProfile: CandidateProfileInput | null,
  db: Database = getDb(),
): Promise<RoleVerificationResult> => {
  if (role === "candidate" && !candidateProfile) {
    throw new RoleVerificationError(
      "candidate_profile_required",
      400,
      "Candidate onboarding profile is required to verify the candidate role",
    );
  }

  return db.transaction(async (tx) => {
    const current = await readVerificationState(userId, tx);

    if (!current) {
      throw new RoleVerificationError("user_not_found", 404, "User not found");
    }

    if (role === "candidate" && current.candidateVerified) {
      throw new RoleVerificationError(
        "role_already_verified",
        409,
        "Candidate role is already verified for this account",
      );
    }

    if (role === "recruiter" && current.recruiterVerified) {
      throw new RoleVerificationError(
        "role_already_verified",
        409,
        "Recruiter role is already verified for this account",
      );
    }

    // The host step raises the tier from unverified only, because the database refuses any backward
    // move (users_recruiter_tier_no_downgrade) and users_recruiter_tier_consistency_chk needs a tier
    // above unverified once recruiter_verified_at is set.
    const verificationColumns =
      role === "candidate"
        ? { candidateVerifiedAt: sql`now()` }
        : {
            recruiterVerifiedAt: sql`now()`,
            recruiterVerificationTier: sql`
              case when ${users.recruiterVerificationTier} = 'unverified'
                then 'minimal'::recruiter_verification_tier
                else ${users.recruiterVerificationTier}
              end`,
          };

    const [granted] = await tx
      .update(users)
      .set({ ...verificationColumns, updatedAt: sql`now()` })
      .where(eq(users.id, userId))
      .returning({ tier: users.recruiterVerificationTier });

    // Candidate onboarding profile lands in the SAME transaction as the candidate verification
    // grant, so a candidate account verified through this path always has its onboarding data.
    if (role === "candidate" && candidateProfile) {
      await insertCandidateProfileInTransaction(tx, userId, candidateProfile);
    }

    const trustSource = role === "recruiter" ? await trustHostInTransaction(tx, userId) : null;

    logger.info("role_verification.completed", { userId, role });

    return {
      candidateVerified: current.candidateVerified || role === "candidate",
      recruiterVerified: current.recruiterVerified || role === "recruiter",
      hostTrusted: trustSource !== null || granted?.tier === "elevated",
    };
  });
};

// Returns the verified-role's dashboard route. Falls back to /profile if neither role is
// verified (should not happen per DB CHECK, but fail-safe).
export const dashboardPathForRole = (role: VerifiableRole): string => {
  return role === "candidate" ? "/candidate-dashboard" : "/recruiter-dashboard";
};
