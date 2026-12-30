import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-live-check");

import { loadLiveAccountState } from "@/server/auth/live-account-state";
import { isSessionRevoked } from "@/server/auth/session-revocation";

export const CONNECTED_APP_UNUSED_LAPSE_MS = 30 * 24 * 60 * 60 * 1000;

export type ConnectedAppLiveness = "live" | "not_live" | "unavailable";

export type ConnectedAppGrantState = {
  userId: string;
  sessionSignedInAt: Date;
  createdAt: Date;
  lastUsedAt: Date | null;
  endedAt: Date | null;
};

/** The roles an account can have while an app acts for it. */
export const isConnectableRole = (role: string | null): boolean =>
  role === "candidate" || role === "recruiter";

export type ConnectedAppAccount = {
  role: string | null;
  suspendedAt: Date | null;
  sessionsInvalidBefore: Date | null;
};

const isEndedOrLapsed = ({ endedAt, lastUsedAt, createdAt }: ConnectedAppGrantState): boolean => {
  if (endedAt !== null) return true;
  const lastActivityAt = lastUsedAt ?? createdAt;
  return Date.now() - lastActivityAt.getTime() >= CONNECTED_APP_UNUSED_LAPSE_MS;
};

/** Whether a grant gives access to this account. Null is an account that is missing or deactivated. */
export const judgeConnectedAppGrant = (
  grant: ConnectedAppGrantState,
  account: ConnectedAppAccount | null,
): "live" | "not_live" => {
  if (isEndedOrLapsed(grant)) return "not_live";
  if (account === null) return "not_live";
  if (account.suspendedAt !== null) return "not_live";
  if (!isConnectableRole(account.role)) return "not_live";

  const isRevoked = isSessionRevoked({
    sessionsInvalidBefore: account.sessionsInvalidBefore,
    tokenSignedInAtMs: grant.sessionSignedInAt.getTime(),
  });
  return isRevoked ? "not_live" : "live";
};

/**
 * Whether an app may still act on a grant. An account read that does not answer is `unavailable`,
 * never `live`.
 */
export const checkConnectedAppGrantLive = async (
  grant: ConnectedAppGrantState,
): Promise<ConnectedAppLiveness> => {
  // A grant that ended or lapsed costs no account read.
  if (isEndedOrLapsed(grant)) return "not_live";

  const account = await loadLiveAccountState(grant.userId);
  if (account.status === "unavailable") return "unavailable";
  return judgeConnectedAppGrant(grant, account.status === "missing" ? null : account);
};
