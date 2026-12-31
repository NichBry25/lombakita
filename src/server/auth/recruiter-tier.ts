import { eq } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  recruiterVerificationTierEnum,
  users,
  type RecruiterVerificationTier,
} from "@/server/db/schema";
import { assertServerOnly } from "@/server/runtime/assert-server-only";
import type { AuthenticatedSession } from "@/server/auth/access-core";

assertServerOnly("server/auth/recruiter-tier");

// Recruiter tier state.
//
// Tier order at launch: unverified < minimal < elevated. The tier only rises: no service lowers
// it, and the database refuses a lower tier except elevated to minimal inside a transaction that
// set lombakita.trust_removal to its own transaction id. The recruiter mode must already be
// verified (recruiterVerifiedAt IS NOT NULL) for any tier above `unverified` to be meaningful; the
// assertion helper enforces both conditions in lockstep.
//
// THE ORDER IS DECLARED ONCE, BY THE ENUM. `RECRUITER_TIERS` is the enum's own `enumValues`, so the
// sequence is `src/server/db/schema.ts`'s declaration rather than a copy of it, and Postgres orders
// enum labels by that same declaration (`pg_enum.enumsortorder`) — which is what the downgrade
// trigger compares against. One declaration, read by both engines; a hand-maintained rank table
// would be a second source of the same fact, and disagreement between two rankings is silent in
// both directions.
export const RECRUITER_TIERS = recruiterVerificationTierEnum.enumValues;
export type { RecruiterVerificationTier };

/**
 * Position in `RECRUITER_TIERS`, which is the enum's declaration order.
 *
 * Refuses an unrecognised value rather than answering `-1`. `-1` compares below every real rank, so
 * a tier that somehow arrives unvalidated would read as "lower than everything" and be refused by
 * every gate — which is the safe direction — but it would also be silently accepted as a MINIMUM,
 * and this is the one function whose whole job is the ordering.
 */
const tierRank = (tier: RecruiterVerificationTier): number => {
  const rank = RECRUITER_TIERS.indexOf(tier);
  if (rank < 0) throw new Error(`unknown recruiter tier: ${String(tier)}`);
  return rank;
};

export const isRecruiterTier = (value: unknown): value is RecruiterVerificationTier => {
  return typeof value === "string" && (RECRUITER_TIERS as readonly string[]).includes(value);
};

// Named threshold for the institution opportunity creation gate. Locked at
// `minimal` so existing signup flows are unblocked the moment they complete `?as=recruiter`
// registration. Any future surface that requires `elevated` must declare its own constant in
// this file rather than inline-passing a string literal.
export const OPPORTUNITY_CREATION_MIN_TIER: RecruiterVerificationTier = "minimal";

// Institution-creation tier gate, distinct from OPPORTUNITY_CREATION_MIN_TIER (which gates
// competition creation). One tier for every kind.
export const INSTITUTION_CREATION_MIN_TIER: RecruiterVerificationTier = "minimal";

export type RecruiterTierFailureReason =
  | "recruiter_role_not_verified"
  | "recruiter_tier_insufficient";

export class RecruiterTierError extends Error {
  constructor(
    public readonly code: RecruiterTierFailureReason,
    public readonly status: 403,
    message: string,
    public readonly details?: {
      requiredTier: RecruiterVerificationTier;
      currentTier?: RecruiterVerificationTier;
    },
  ) {
    super(message);
  }
}

type AccountTierState = {
  recruiterVerified: boolean;
  recruiterVerificationTier: RecruiterVerificationTier;
};

const readAccountTierState = async (
  userId: string,
  db: Database,
): Promise<AccountTierState | null> => {
  const [row] = await db
    .select({
      recruiterVerifiedAt: users.recruiterVerifiedAt,
      recruiterVerificationTier: users.recruiterVerificationTier,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!row) return null;

  return {
    recruiterVerified: row.recruiterVerifiedAt !== null,
    recruiterVerificationTier: row.recruiterVerificationTier,
  };
};

export const meetsRecruiterTier = (
  current: RecruiterVerificationTier,
  minTier: RecruiterVerificationTier,
): boolean => {
  return tierRank(current) >= tierRank(minTier);
};

// Reads tier from the DB (not the JWT) so a fresh
// platform-ops elevation takes effect on the very next request without waiting for a JWT
// refresh cycle. Throws RecruiterTierError if the account has not verified the recruiter mode
// OR if the tier is below the requested threshold.
const assertAccountHoldsTier = async (
  userId: string,
  minTier: RecruiterVerificationTier,
  db: Database,
): Promise<void> => {
  const state = await readAccountTierState(userId, db);

  if (!state || !state.recruiterVerified) {
    throw new RecruiterTierError(
      "recruiter_role_not_verified",
      403,
      "Recruiter role verification is required to perform this action",
      { requiredTier: minTier },
    );
  }

  if (!meetsRecruiterTier(state.recruiterVerificationTier, minTier)) {
    throw new RecruiterTierError(
      "recruiter_tier_insufficient",
      403,
      `Recruiter tier '${minTier}' is required to perform this action`,
      { requiredTier: minTier, currentTier: state.recruiterVerificationTier },
    );
  }
};

// Server-side recruiter tier assertion. Callers must already have established the actor's session
// (via requireAuthenticatedSession or withApiRole); this only enforces the tier dimension on top.
export const assertRecruiterTier = async (
  session: AuthenticatedSession,
  minTier: RecruiterVerificationTier,
  db: Database = getDb(),
): Promise<void> => {
  await assertAccountHoldsTier(session.user.id, minTier, db);
};

/** The tier gate of competition creation, for a caller that holds a user id. */
export const assertMayCreateCompetitions = async (
  userId: string,
  db: Database = getDb(),
): Promise<void> => {
  await assertAccountHoldsTier(userId, OPPORTUNITY_CREATION_MIN_TIER, db);
};

// Convenience read for callers that need the tier value itself rather than an assertion (e.g.
// the platform-ops elevation endpoint, which must distinguish "no-op already at target" from
// "true elevation"). Returns null when the account does not exist.
export const getRecruiterTierForAccount = async (
  userId: string,
  db: Database = getDb(),
): Promise<AccountTierState | null> => {
  return readAccountTierState(userId, db);
};
