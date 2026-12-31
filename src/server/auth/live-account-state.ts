import * as Sentry from "@sentry/nextjs";
import { eq } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { hasVerifiedMfaFactorSql } from "@/server/auth/mfa/mfa-factor-sql";
import { type Database, getDb } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/auth/live-account-state");

// The account's suspension state and its current user-level role are both read from the database
// on every session resolution rather than trusted from the JWT. Under the jwt strategy a token is
// minted at sign-in and never refreshed, so anything cached inside it stays authoritative for the
// cookie's full lifetime (one year); reading these columns live is what makes a suspension or a
// role change take effect on the account's very next request. This adds ONE indexed-PK SELECT per
// healthy session read — the accepted trade-off for immediate effect.
//
// Owner decision on 2026-10-14, amending DEC-0112:
//   found       — use the database values.
//   unavailable — fail closed for every role after one immediate rejection retry within the total
//                 budget. Mark the session for a 503 refusal without invalidating its cookie;
//                 the next request can recover once the database answers.
//   missing     — no users row, or status `deactivated`. Surface no role, preserving the existing
//                 refusal for deleted or de-identified accounts.
//
// `role` is typed nullable even though users.role is NOT NULL, so an out-of-band write or a future
// schema change that admits a null can only ever produce a roleless session, never a coerced one.
export type LiveAccountState =
  | {
      status: "found";
      role: string | null;
      suspendedAt: Date | null;
      // Read in the SAME indexed-PK SELECT as role/suspendedAt: `mfaInvalidatedAt` is
      // one extra projected column on `users` (the DEC-0112 precedent), and `hasVerifiedMfaFactor`
      // is a correlated EXISTS subquery rather than a join. This stays ONE SELECT.
      mfaInvalidatedAt: Date | null;
      hasVerifiedMfaFactor: boolean;
      // One more projected column in the same SELECT: the session-revocation stamp.
      sessionsInvalidBefore: Date | null;
    }
  | { status: "missing" }
  | { status: "unavailable" };

const LIVE_ACCOUNT_READ_POLICY = {
  budgetMs: 8000,
  retries: 1,
  sentryIntervalMs: 60000,
} as const;

let lastLiveAccountReadSentryAt: number | undefined;

const reportLiveAccountReadFailure = (): void => {
  // Database exceptions can contain query parameters; never send them to logs or Sentry.
  const error = new Error("Account status is temporarily unavailable");
  try {
    logger.warn("auth.live-account-read.failed", { error: error.message });
  } catch {
    // Reporting must never invalidate a session.
  }

  const now = Date.now();
  if (
    lastLiveAccountReadSentryAt !== undefined &&
    now - lastLiveAccountReadSentryAt < LIVE_ACCOUNT_READ_POLICY.sentryIntervalMs
  ) {
    return;
  }
  lastLiveAccountReadSentryAt = now;
  try {
    Sentry.captureException(error, {
      level: "error",
      tags: { subsystem: "auth-live-account-read" },
    });
  } catch {
    // Reporting must never invalidate a session.
  }
};

export const queryLiveAccountState = async (
  userId: string,
  db: Database = getDb(),
): Promise<LiveAccountState> => {
  const [row] = await db
    .select({
      role: users.role,
      status: users.status,
      suspendedAt: users.suspendedAt,
      mfaInvalidatedAt: users.mfaInvalidatedAt,
      sessionsInvalidBefore: users.sessionsInvalidBefore,
      hasVerifiedMfaFactor: hasVerifiedMfaFactorSql,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!row || row.status === "deactivated") {
    return { status: "missing" };
  }

  return {
    status: "found",
    role: row.role,
    suspendedAt: row.suspendedAt,
    mfaInvalidatedAt: row.mfaInvalidatedAt,
    sessionsInvalidBefore: row.sessionsInvalidBefore,
    hasVerifiedMfaFactor: row.hasVerifiedMfaFactor,
  };
};

const readLiveAccountStateWithinBudget = async (
  userId: string,
  remainingMs: number,
): Promise<LiveAccountState> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<LiveAccountState>((resolve) => {
    timer = setTimeout(() => resolve({ status: "unavailable" }), remainingMs);
  });
  const query = queryLiveAccountState(userId);
  // A timed-out query keeps running in the client. Consume its eventual rejection without awaiting it.
  void query.catch(() => {});
  try {
    return await Promise.race([query, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

export const loadLiveAccountState = async (userId: string): Promise<LiveAccountState> => {
  const deadline = Date.now() + LIVE_ACCOUNT_READ_POLICY.budgetMs;
  for (let attempt = 0; attempt <= LIVE_ACCOUNT_READ_POLICY.retries; attempt += 1) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    try {
      const account = await readLiveAccountStateWithinBudget(userId, remainingMs);
      if (account.status === "unavailable") break;
      return account;
    } catch {
      // Only a rejected attempt can reach the next iteration; a budget timeout ends the read.
    }
  }
  reportLiveAccountReadFailure();
  return { status: "unavailable" };
};
