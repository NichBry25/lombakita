import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-grant-service");

import { createHash, timingSafeEqual } from "node:crypto";
import { and, arrayContained, eq, gt, isNull, lt, ne, not, or, sql } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { hashVerificationToken, issueVerificationToken } from "@/server/auth/password";
import type { ConnectedAppClient } from "@/server/connected-apps/connected-app-clients";
import {
  checkConnectedAppGrantLive,
  CONNECTED_APP_UNUSED_LAPSE_MS,
  isConnectableRole,
} from "@/server/connected-apps/connected-app-live-check";
import { type Database, getDb } from "@/server/db/client";
import {
  connectedAppCodes,
  connectedAppGrants,
  type connectedAppScopeEnum,
  connectedAppTokens,
  users,
} from "@/server/db/schema";
import { lockActorUsersRowShared } from "@/server/host-trust/host-check-drafts";
import { describeFailureWithoutAddress } from "@/server/observability/describe-failure-without-address";
import { captureInSentryAfterResponse } from "@/server/observability/report-unexpected-error";

export const ACCESS_TOKEN_LIFETIME_SECONDS = 60 * 60;
const REFRESH_TOKEN_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const CODE_LIFETIME_MS = 60 * 1000;
const REFRESH_REUSE_LEEWAY_MS = 60 * 1000;
const LAST_USE_WRITE_INTERVAL_MS = 60 * 60 * 1000;

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type ConnectedAppScope = (typeof connectedAppScopeEnum.enumValues)[number];
type TokenKind = (typeof connectedAppTokens.$inferSelect)["kind"];
type ReuseEndReason = "code_reused" | "token_reused";

const grantColumns = {
  id: connectedAppGrants.id,
  userId: connectedAppGrants.userId,
  clientId: connectedAppGrants.clientId,
  scopes: connectedAppGrants.scopes,
  sessionSignedInAt: connectedAppGrants.sessionSignedInAt,
  createdAt: connectedAppGrants.createdAt,
  lastUsedAt: connectedAppGrants.lastUsedAt,
  endedAt: connectedAppGrants.endedAt,
};

export type AllowConnectedAppInput = {
  userId: string;
  client: ConnectedAppClient;
  scopes: readonly ConnectedAppScope[];
  codeChallenge: string;
  sessionSignedInAt: Date;
};

export type AllowConnectedAppResult = { status: "allowed"; code: string } | { status: "refused" };

export type TokenGrantResult =
  | {
      status: "issued";
      tokens: { accessToken: string; refreshToken: string; scopes: ConnectedAppScope[] };
    }
  | { status: "refused" }
  | { status: "unavailable" };

const REFUSED = { status: "refused" } as const;

/**
 * Locks the row of the account, and gives null when there is none. Allow, exchange and disconnect
 * take this lock before they touch a grant, so that they wait for each other and never deadlock. It
 * also holds a de-identification of the account back until the write is done.
 */
export const lockAccount = async (tx: Transaction, userId: string) => {
  const [account] = await tx
    .select({ role: users.role, status: users.status, suspendedAt: users.suspendedAt })
    .from(users)
    .where(eq(users.id, userId))
    .for("update");
  return account ?? null;
};

/**
 * Holds the rows of the account and of the grant until a write for the app ends. A disconnect locks
 * the users row and a refresh locks the grant row, both FOR UPDATE, so both wait for the write. A
 * suspension and a password reset do not wait. One that has finished is seen by the read after these
 * locks, and a stronger lock here could deadlock with a staff decision, which updates the users row
 * while it holds the competition.
 */
export const holdAccountAndGrant = async (
  tx: Transaction,
  { userId, grantId }: { userId: string; grantId: string },
): Promise<void> => {
  await lockActorUsersRowShared(tx, userId);
  await tx
    .select({ id: connectedAppGrants.id })
    .from(connectedAppGrants)
    .where(eq(connectedAppGrants.id, grantId))
    .for("key share");
};

/** Writes the grant and its one code. The code is given back here and stored nowhere. */
export const allowConnectedApp = async (
  input: AllowConnectedAppInput,
): Promise<AllowConnectedAppResult> =>
  getDb().transaction(async (tx) => {
    // A de-identification then deletes the grant written here, or makes this wait and read the
    // deactivated status.
    const account = await lockAccount(tx, input.userId);
    if (!account || account.status === "deactivated") return REFUSED;
    if (account.suspendedAt !== null || !isConnectableRole(account.role)) return REFUSED;

    const [grant] = await tx
      .insert(connectedAppGrants)
      .values({
        userId: input.userId,
        clientId: input.client.clientId,
        scopes: [...input.scopes],
        sessionSignedInAt: input.sessionSignedInAt,
      })
      .returning({ id: connectedAppGrants.id });

    const { rawToken, tokenHash } = issueVerificationToken();
    await tx.insert(connectedAppCodes).values({
      grantId: grant!.id,
      codeHash: tokenHash,
      codeChallenge: input.codeChallenge,
      redirectUri: input.client.redirectUri,
      expiresAt: new Date(Date.now() + CODE_LIFETIME_MS),
    });

    return { status: "allowed", code: rawToken };
  });

export const findConnectedAppCode = async (rawCode: string) => {
  const [code] = await getDb()
    .select({ id: connectedAppCodes.id, grant: grantColumns })
    .from(connectedAppCodes)
    .innerJoin(connectedAppGrants, eq(connectedAppGrants.id, connectedAppCodes.grantId))
    .where(eq(connectedAppCodes.codeHash, hashVerificationToken(rawCode)));
  return code ?? null;
};

export const findConnectedAppGrant = async (grantId: string, db: Database = getDb()) => {
  const [grant] = await db
    .select(grantColumns)
    .from(connectedAppGrants)
    .where(eq(connectedAppGrants.id, grantId));
  return grant ?? null;
};

/** A token of the other kind is not found. */
export const findConnectedAppToken = async (rawToken: string, kind: TokenKind) => {
  const tokenHash = hashVerificationToken(rawToken);
  const [token] = await getDb()
    .select({
      id: connectedAppTokens.id,
      expiresAt: connectedAppTokens.expiresAt,
      grant: grantColumns,
    })
    .from(connectedAppTokens)
    .innerJoin(connectedAppGrants, eq(connectedAppGrants.id, connectedAppTokens.grantId))
    .where(and(eq(connectedAppTokens.tokenHash, tokenHash), eq(connectedAppTokens.kind, kind)));
  return token ?? null;
};

type FoundCode = NonNullable<Awaited<ReturnType<typeof findConnectedAppCode>>>;
type FoundToken = NonNullable<Awaited<ReturnType<typeof findConnectedAppToken>>>;

// Every rotation and exchange takes this lock first, so two at once run one after the other.
const lockGrant = async (tx: Transaction, grantId: string) => {
  const [grant] = await tx
    .select(grantColumns)
    .from(connectedAppGrants)
    .where(eq(connectedAppGrants.id, grantId))
    .for("update");
  return grant ?? null;
};

// False for a grant that had ended before.
const endGrant = async (
  tx: Transaction,
  grantId: string,
  reason: ReuseEndReason,
): Promise<boolean> => {
  const ended = await tx
    .update(connectedAppGrants)
    .set({ endedAt: new Date(), endedReason: reason })
    .where(and(eq(connectedAppGrants.id, grantId), isNull(connectedAppGrants.endedAt)))
    .returning({ id: connectedAppGrants.id });
  return ended.length === 1;
};

// A permission that the person unticked must not live on in an older connection of the same app.
const endOlderWiderGrants = async (
  tx: Transaction,
  grant: { userId: string; clientId: string; scopes: ConnectedAppScope[]; createdAt: Date },
): Promise<void> => {
  await tx
    .update(connectedAppGrants)
    .set({ endedAt: new Date(), endedReason: "disconnected" })
    .where(
      and(
        eq(connectedAppGrants.userId, grant.userId),
        eq(connectedAppGrants.clientId, grant.clientId),
        isNull(connectedAppGrants.endedAt),
        lt(connectedAppGrants.createdAt, grant.createdAt),
        not(arrayContained(connectedAppGrants.scopes, grant.scopes)),
      ),
    );
};

const logGrantEnded = (grantId: string, reason: ReuseEndReason): void => {
  logger.warn("connected_apps.grant_ended", { grantId, reason });
};

const insertTokenPair = async (tx: Transaction, grantId: string, rotatedFromId: string | null) => {
  const access = issueVerificationToken();
  const refresh = issueVerificationToken();
  const now = Date.now();

  await tx.insert(connectedAppTokens).values({
    grantId,
    kind: "access",
    tokenHash: access.tokenHash,
    expiresAt: new Date(now + ACCESS_TOKEN_LIFETIME_SECONDS * 1000),
  });
  const [refreshRow] = await tx
    .insert(connectedAppTokens)
    .values({
      grantId,
      kind: "refresh",
      tokenHash: refresh.tokenHash,
      expiresAt: new Date(now + REFRESH_TOKEN_LIFETIME_MS),
      rotatedFromId,
    })
    .returning({ id: connectedAppTokens.id });

  return {
    accessToken: access.rawToken,
    refreshToken: refresh.rawToken,
    refreshTokenId: refreshRow!.id,
  };
};

const isVerifierOfChallenge = (codeVerifier: string, codeChallenge: string): boolean => {
  const derived = Buffer.from(createHash("sha256").update(codeVerifier).digest("base64url"));
  const stored = Buffer.from(codeChallenge);
  return derived.length === stored.length && timingSafeEqual(derived, stored);
};

const claimCode = async (tx: Transaction, codeId: string): Promise<boolean> => {
  const claimed = await tx
    .update(connectedAppCodes)
    .set({ consumedAt: new Date() })
    .where(and(eq(connectedAppCodes.id, codeId), isNull(connectedAppCodes.consumedAt)))
    .returning({ id: connectedAppCodes.id });
  return claimed.length === 1;
};

/**
 * Gives the first pair of tokens for a code. A second use of a code ends its grant. Any other
 * refusal uses up nothing.
 */
export const exchangeConnectedAppCode = async (
  found: FoundCode,
  presented: { clientId: string; redirectUri: string; codeVerifier: string },
): Promise<TokenGrantResult> => {
  const liveness = await checkConnectedAppGrantLive(found.grant);
  if (liveness === "unavailable") return { status: "unavailable" };

  let isEndedByReuse = false;
  const result = await getDb().transaction(async (tx): Promise<TokenGrantResult> => {
    const account = await lockAccount(tx, found.grant.userId);
    if (!account) return REFUSED;
    const grant = await lockGrant(tx, found.grant.id);
    const [code] = await tx
      .select()
      .from(connectedAppCodes)
      .where(eq(connectedAppCodes.id, found.id));
    if (!grant || !code) return REFUSED;

    // Returned and never thrown: a throw would roll the end of the grant back.
    if (code.consumedAt !== null) {
      isEndedByReuse = await endGrant(tx, grant.id, "code_reused");
      return REFUSED;
    }
    if (liveness !== "live" || grant.endedAt !== null) return REFUSED;
    if (code.expiresAt.getTime() <= Date.now()) return REFUSED;
    if (grant.clientId !== presented.clientId) return REFUSED;
    if (code.redirectUri !== presented.redirectUri) return REFUSED;
    if (!isVerifierOfChallenge(presented.codeVerifier, code.codeChallenge)) return REFUSED;

    const isClaimed = await claimCode(tx, code.id);
    if (!isClaimed) return REFUSED;

    await endOlderWiderGrants(tx, grant);
    const { accessToken, refreshToken } = await insertTokenPair(tx, grant.id, null);
    return { status: "issued", tokens: { accessToken, refreshToken, scopes: grant.scopes } };
  });

  if (isEndedByReuse) logGrantEnded(found.grant.id, "code_reused");
  return result;
};

// A superseded token, a used one outside the leeway, or a third use.
const isRefreshTokenReuse = (token: typeof connectedAppTokens.$inferSelect): boolean => {
  if (token.supersededAt !== null) return true;
  if (token.consumedAt === null) return false;
  if (token.leewayUsedAt !== null) return true;
  return Date.now() - token.consumedAt.getTime() > REFRESH_REUSE_LEEWAY_MS;
};

const claimFirstUse = async (tx: Transaction, tokenId: string): Promise<boolean> => {
  const claimed = await tx
    .update(connectedAppTokens)
    .set({ consumedAt: new Date() })
    .where(
      and(
        eq(connectedAppTokens.id, tokenId),
        isNull(connectedAppTokens.consumedAt),
        isNull(connectedAppTokens.supersededAt),
      ),
    )
    .returning({ id: connectedAppTokens.id });
  return claimed.length === 1;
};

const claimLeewayUse = async (tx: Transaction, tokenId: string): Promise<boolean> => {
  const claimed = await tx
    .update(connectedAppTokens)
    .set({ leewayUsedAt: new Date() })
    .where(and(eq(connectedAppTokens.id, tokenId), isNull(connectedAppTokens.leewayUsedAt)))
    .returning({ id: connectedAppTokens.id });
  return claimed.length === 1;
};

// Every unused refresh token of the grant stops working, except the one just made. A second use
// also spares its siblings, the tokens made from the same parent.
const supersedeOtherRefreshTokens = async (
  tx: Transaction,
  params: { grantId: string; madeTokenId: string; sparedParentId: string | null },
): Promise<void> => {
  const isNoSparedSibling =
    params.sparedParentId === null
      ? undefined
      : sql`${connectedAppTokens.rotatedFromId} IS DISTINCT FROM ${params.sparedParentId}`;

  await tx
    .update(connectedAppTokens)
    .set({ supersededAt: new Date() })
    .where(
      and(
        eq(connectedAppTokens.grantId, params.grantId),
        eq(connectedAppTokens.kind, "refresh"),
        isNull(connectedAppTokens.consumedAt),
        isNull(connectedAppTokens.supersededAt),
        ne(connectedAppTokens.id, params.madeTokenId),
        isNoSparedSibling,
      ),
    );
};

/**
 * Rotates a refresh token. It works once, and once more within the leeway. Any other use of a used
 * token, or a use of a superseded one, ends its grant.
 */
export const refreshConnectedAppTokens = async (
  found: FoundToken,
  presented: { clientId: string },
): Promise<TokenGrantResult> => {
  const liveness = await checkConnectedAppGrantLive(found.grant);
  if (liveness === "unavailable") return { status: "unavailable" };

  let isEndedByReuse = false;
  const result = await getDb().transaction(async (tx): Promise<TokenGrantResult> => {
    const grant = await lockGrant(tx, found.grant.id);
    const [token] = await tx
      .select()
      .from(connectedAppTokens)
      .where(eq(connectedAppTokens.id, found.id));
    if (!grant || !token) return REFUSED;

    // Returned and never thrown: a throw would roll the end of the grant back.
    if (isRefreshTokenReuse(token)) {
      isEndedByReuse = await endGrant(tx, grant.id, "token_reused");
      return REFUSED;
    }
    if (liveness !== "live" || grant.endedAt !== null) return REFUSED;
    if (token.expiresAt.getTime() <= Date.now()) return REFUSED;
    if (grant.clientId !== presented.clientId) return REFUSED;

    const isSecondUse = token.consumedAt !== null;
    const isClaimed = isSecondUse
      ? await claimLeewayUse(tx, token.id)
      : await claimFirstUse(tx, token.id);
    if (!isClaimed) return REFUSED;

    const { accessToken, refreshToken, refreshTokenId } = await insertTokenPair(
      tx,
      grant.id,
      token.id,
    );
    await supersedeOtherRefreshTokens(tx, {
      grantId: grant.id,
      madeTokenId: refreshTokenId,
      sparedParentId: isSecondUse ? token.id : null,
    });
    return { status: "issued", tokens: { accessToken, refreshToken, scopes: grant.scopes } };
  });

  if (isEndedByReuse) logGrantEnded(found.grant.id, "token_reused");
  return result;
};

/** Writes the last use of a grant that has not ended or lapsed, at most once an hour. */
export const recordConnectedAppUse = async (grantId: string): Promise<void> => {
  const now = new Date();
  const writtenBefore = new Date(now.getTime() - LAST_USE_WRITE_INTERVAL_MS);
  const lapseCutoff = new Date(now.getTime() - CONNECTED_APP_UNUSED_LAPSE_MS);
  // The lapse reads as in the live check: from the last use, or from the day the grant was made
  // when it was never used.
  const isNotLapsed = or(
    gt(connectedAppGrants.lastUsedAt, lapseCutoff),
    and(isNull(connectedAppGrants.lastUsedAt), gt(connectedAppGrants.createdAt, lapseCutoff)),
  );
  // The grant can end or lapse after the live check of the request.
  await getDb()
    .update(connectedAppGrants)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(connectedAppGrants.id, grantId),
        isNull(connectedAppGrants.endedAt),
        isNotLapsed,
        or(isNull(connectedAppGrants.lastUsedAt), lt(connectedAppGrants.lastUsedAt, writtenBefore)),
      ),
    );
};

/**
 * Records a failure that made a request of an app unanswerable. A database error can hold query
 * parameters, so only its class and code are passed on.
 */
export const reportUnavailableConnectedApps = (where: string, error: unknown): void => {
  logger.error("connected_apps.unavailable", {
    where,
    detail: describeFailureWithoutAddress(error),
  });
  captureInSentryAfterResponse({
    logEvent: "connected_apps.unavailable",
    where,
    capture: (Sentry) =>
      Sentry.captureException(new Error("A connected app request could not be served"), {
        tags: { where },
      }),
  });
};
