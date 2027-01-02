// Auth rate-limit policy. Thresholds, window durations, and Redis key prefixes live here (never
// inlined at the call site) so the generic primitive in server/redis/rate-limit.ts stays policy-free
// and every tunable is changed in one place.
//
// IP-based limiting is best-effort: clients behind a shared NAT share one bucket, and the forwarded
// header is spoofable upstream of a trusted proxy. Accepted at MVP pre-UAT — this raises the cost of
// enumeration/brute-force sweeps without claiming per-client precision.

import { rateLimitAddressOf } from "@/server/auth/rate-limit-address";

// Fixed-window request limiter on POST /api/v1/auth/identify, keyed by client IP. The identify
// endpoint is an acknowledged email-enumeration oracle (6.5d.1-D1); this caps how fast it can be
// swept. One legitimate sign-in issues a single identify call, so the ceiling is generous for real
// users while throttling automated sweeps.
export const IDENTIFY_RATE_LIMIT = {
  limit: 60,
  windowSeconds: 60,
  keyPrefix: "rl:identify:",
} as const;

// Failed-attempt limiter on the credentials login path, keyed by (client IP + email). Counts only
// failed password attempts; a success clears the counter. After `limit` consecutive failures within
// the window, further attempts for that key are refused — even with the correct password — until the
// window elapses.
export const LOGIN_FAILED_ATTEMPT_LIMIT = {
  limit: 5,
  windowSeconds: 15 * 60,
  keyPrefix: "rl:login-fail:",
} as const;

// The one place the sign-in lock key is spelled, so the sign-in path that writes it and the password
// reset that clears it cannot drift apart. `normalizedEmail` must already be normalizeEmail()'d.
export const loginFailedAttemptKey = (clientIp: string, normalizedEmail: string): string =>
  `${LOGIN_FAILED_ATTEMPT_LIMIT.keyPrefix}${rateLimitAddressOf(clientIp)}:${normalizedEmail}`;

/**
 * Fixed-window limiter on POST /api/v1/auth/register, keyed by client IP.
 *
 * Registration is unauthenticated account-creation that also bills a verification send, so an
 * unbounded endpoint is both a row-creation amplifier and an email amplifier at once.
 *
 * This is the broad-sweep bound only. The per-address bound that stops a distributed caller mailing
 * one person is VERIFICATION_EMAIL_ADDRESS_LIMIT below, which this endpoint also enforces.
 *
 * The ceiling is sized for a shared campus NAT rather than for one household, the same reasoning
 * that raised IDENTIFY_RATE_LIMIT to 60/60s. A genuine signup is one call.
 */
export const REGISTRATION_RATE_LIMIT = {
  limit: 30,
  windowSeconds: 10 * 60,
  keyPrefix: "rl:register:",
} as const;

/**
 * Fixed-window limiter on POST /api/v1/reposts/[competitionId]/takedown-requests, keyed by client
 * IP. FAIL OPEN through checkClientIpBound like the sign-up bound: a Redis outage must not stop an
 * organiser from asking for a removal.
 */
export const REPOST_TAKEDOWN_REQUEST_IP_LIMIT = {
  limit: 5,
  windowSeconds: 60 * 60,
  keyPrefix: "rl:repost-takedown-ip:",
} as const;

/**
 * The same endpoint, keyed by the competition id and the client's internet address, so one sender
 * cannot bury a repost under requests while another sender's request still goes through. No key
 * holds an email. FAIL OPEN through checkOptionalBound.
 */
export const REPOST_TAKEDOWN_REQUEST_COMPETITION_LIMIT = {
  limit: 20,
  windowSeconds: 24 * 60 * 60,
  keyPrefix: "rl:repost-takedown-competition:",
} as const;

/**
 * A loose ceiling on the takedown requests stored for one competition in a trailing window, counted
 * from the rows in the database and not from Redis, so rotating addresses and emails cannot flood a
 * repost's queue and an outage of Redis does not lift it.
 */
export const REPOST_TAKEDOWN_REQUEST_STORED_PER_COMPETITION_LIMIT = {
  limit: 200,
  windowSeconds: 24 * 60 * 60,
} as const;

/**
 * Readings of the repost reader one account may start in an hour, keyed by user id. Every reading
 * is a paid request to an outside service and a manual repost is open to any signed-in account.
 * FAIL CLOSED: a limiter that cannot count has not established that the reading is under the
 * limit, and the reader is the one place here where an unlimited call costs money.
 */
export const REPOST_READING_ACCOUNT_HOUR_LIMIT = {
  limit: 10,
  windowSeconds: 60 * 60,
  keyPrefix: "rl:repost-reading-hour:",
} as const;

/** The same readings in a day for one account, keyed by user id. FAIL CLOSED. */
export const REPOST_READING_ACCOUNT_DAY_LIMIT = {
  limit: 50,
  windowSeconds: 24 * 60 * 60,
  keyPrefix: "rl:repost-reading-day:",
} as const;

/**
 * Readings in a day for the whole platform, one key for every account, so many accounts cannot add
 * up to an unbounded bill. FAIL CLOSED.
 */
export const REPOST_READING_PLATFORM_DAY_LIMIT = {
  limit: 10000,
  windowSeconds: 24 * 60 * 60,
  key: "rl:repost-reading-platform-day",
} as const;

/**
 * Fixed-window limiter on POST /api/v1/auth/register/resend, keyed by client IP.
 *
 * The broad-sweep bound. Stops one host from driving the endpoint at scale; it does NOT stop a
 * distributed attacker from mailing one victim repeatedly, which is what the per-address limiter
 * below is for. Neither key covers the other's case, which is why both exist.
 */
export const REGISTRATION_RESEND_IP_LIMIT = {
  limit: 20,
  windowSeconds: 10 * 60,
  keyPrefix: "rl:register-resend-ip:",
} as const;

/**
 * Fixed-window limiter on POST /api/v1/auth/register/verify, keyed by client IP.
 *
 * The broad-sweep bound, fail OPEN through checkClientIpBound like the resend route's. It does not
 * bound guessing; the two limits below do, and they fail closed.
 * Twice REGISTRATION_RATE_LIMIT, because every sign-up on a shared campus network needs at least
 * one code check.
 */
export const REGISTRATION_CODE_IP_LIMIT = {
  limit: 60,
  windowSeconds: 10 * 60,
  keyPrefix: "rl:register-verify-ip:",
} as const;

/**
 * Attempts against one verification code, keyed by the code's row id. FAIL CLOSED: a limiter that
 * cannot count refuses the attempt. Counted before the code is compared, so concurrent guesses
 * cannot pass together. The window equals the code's life.
 */
export const REGISTRATION_CODE_ATTEMPT_LIMIT = {
  limit: 3,
  windowSeconds: 10 * 60,
  keyPrefix: "rl:register-code:",
} as const;

/**
 * Code attempts against one account in a day, keyed by user id, whatever network address they come
 * from. FAIL CLOSED and counted before the code is compared, like the per-code limit above.
 */
export const REGISTRATION_CODE_DAILY_LIMIT = {
  limit: 10,
  windowSeconds: 24 * 60 * 60,
  keyPrefix: "rl:register-code-day:",
} as const;

/**
 * Email organisasi code tries against one domain in a day, across every account, keyed by the
 * domain. FAIL CLOSED and counted before the attempt is claimed, so many accounts guessing codes
 * for addresses at one organization cannot add up to an unbounded number of guesses.
 */
export const ORGANIZATION_EMAIL_DOMAIN_TRY_LIMIT = {
  limit: 50,
  windowSeconds: 24 * 60 * 60,
  keyPrefix: "rl:org-email-domain-try:",
} as const;

/**
 * Fixed-window limiter keyed by the ADDRESS a verification email is being requested for.
 *
 * This is the anti-amplification bound proper: without it, an attacker rotating IPs can have the
 * platform mail one person without limit, at the platform's own expense and against its sending
 * reputation. A real user needs one signup and, occasionally, one resend.
 *
 * ONE BUDGET SHARED BY /register AND /register/resend, which is the only shape that bounds what it
 * claims to. Both endpoints mail the same verification message to an address the caller names, so
 * a separate counter per route would let a caller alternate the two and draw both allowances
 * against one victim. The question the counter answers is "how many verification emails may this
 * address be sent", and that question does not have a per-route answer.
 *
 * COUNTED BEFORE THE ADDRESS IS LOOKED UP, deliberately. A counter that only advanced when a send
 * actually happened would cap known addresses and never cap unknown ones, so reaching the cap would
 * itself disclose that an account exists — the enumeration leak the uniform response is written to
 * avoid. Incrementing on every request keeps the over-limit signal identical either way.
 */
export const VERIFICATION_EMAIL_ADDRESS_LIMIT = {
  limit: 3,
  windowSeconds: 10 * 60,
  keyPrefix: "rl:verify-email-addr:",
} as const;

/**
 * Fixed-window limiter on POST /api/v1/auth/password-reset/request, keyed by client IP.
 *
 * The broad-sweep bound, fail OPEN (DEC-0098): a Redis outage must not stop a locked-out user from
 * asking for a reset link. It does not stop a distributed caller mailing one person; that is
 * PASSWORD_RESET_ADDRESS_LIMIT below.
 */
export const PASSWORD_RESET_IP_LIMIT = {
  limit: 10,
  windowSeconds: 60 * 60,
  keyPrefix: "rl:password-reset-ip:",
} as const;

/**
 * Fixed-window limiter keyed by the ADDRESS a reset link is being requested for.
 *
 * COUNTED BEFORE THE ACCOUNT IS LOOKED UP, for the reason given on VERIFICATION_EMAIL_ADDRESS_LIMIT:
 * a counter that only advanced for real accounts would disclose, by reaching its cap, that an
 * account exists. Unlike that limiter this one is NOT shared with another route; it bounds reset
 * mail only.
 */
export const PASSWORD_RESET_ADDRESS_LIMIT = {
  limit: 3,
  windowSeconds: 60 * 60,
  keyPrefix: "rl:password-reset-addr:",
} as const;

/**
 * Failed-attempt limiter on POST /api/v1/auth/password/change, keyed by user id. Counts only wrong
 * current-password guesses; a successful change clears it.
 *
 * FAIL CLOSED (DEC-0098), unlike LOGIN_FAILED_ATTEMPT_LIMIT: the caller already holds a session, so
 * a stolen session is guessing the current password to take the account over, and refusing when
 * Redis cannot confirm the count is the safe answer. Uses checkFailedAttemptLimitFailClosed and
 * recordFailedAttemptFailClosed.
 */
export const PASSWORD_CHANGE_FAILED_ATTEMPT_LIMIT = {
  limit: 5,
  windowSeconds: 15 * 60,
  keyPrefix: "rl:password-change-fail:",
} as const;

// Prefix for the single-use OAuth carrier nonce (auth-D2 / 6.5d-D2). The carrier's `jti` is appended
// and consumed via an atomic SET NX at finalize so a captured /auth/login?oauth=<carrier> URL cannot
// be redeemed a second time inside its 15-minute TTL.
export const OAUTH_CARRIER_NONCE_KEY_PREFIX = "oauth_carrier_consumed:";

/**
 * Fixed-window limiter across the three MFA lifecycle routes (enrol-confirm, challenge, recovery),
 * enforced FAIL-CLOSED in `withMfaRouteAuth`. Three properties of this one differ from every
 * limiter above it, and each is deliberate.
 *
 * KEYED BY USER ID, NOT BY IP. These routes are authenticated, so a stable non-spoofable identity
 * is already in hand, and the thing under attack is one account's factor. An IP key would hand an
 * attacker with a botnet a fresh bucket per host while punishing a shared campus NAT; a user-id key
 * cannot be rotated by the attacker at all. This is strictly stronger than the identify limiter's
 * best-effort IP keying, not a variation on it.
 *
 * ONE BUCKET FOR ALL THREE ROUTES. A TOTP guess and a recovery-code guess are attempts against the
 * same factor and already share the database lockout counter; letting them hold separate request
 * budgets would just mean the ceiling is really twice what it says. Enrol-confirm joins them because
 * an account that can reach it is one that has no verified factor to attack anyway.
 *
 * IT IS THE OUTER, CHEAPER BOUND, AND ON TWO OF THE THREE ROUTES IT IS NOT THE ONLY ONE. For
 * challenge and recovery the database counter (MFA_LOCKOUT_THRESHOLD, 5 per 15 minutes) is what
 * actually limits guesses, and it survives a Redis outage because it lives in Postgres; this limiter
 * only stops a flood before it reaches Postgres at all, so at 10 per minute a legitimate operator
 * making two or three calls never sees it.
 *
 * THAT SECOND BOUND DOES NOT COVER THE WHOLE LIFECYCLE, and the difference matters when reasoning
 * about what a Redis outage costs. The enrolment page calls `startMfaEnrolment` on every render,
 * which resets `failed_attempt_count` and `locked_until` — and that call sits outside this wrapper
 * entirely, so the page render is neither counted here nor bounded there. On that path this
 * limiter is not the outer bound; it is the only one, and it is not on it. Do not read the paragraph
 * above as "MFA is rate limited" — read it as "challenge and recovery are, twice over".
 */
export const MFA_ROUTE_RATE_LIMIT = {
  limit: 10,
  windowSeconds: 60,
  keyPrefix: "rl:mfa:",
} as const;

/**
 * Fixed-window limiter on the public competition reads over HTTP, keyed by client IP. Three routes
 * share the one bucket: GET /api/open/v1/competitions, GET
 * /api/open/v1/competitions/[institutionSlug]/[slug] and GET /api/v1/competitions. The tools of the
 * MCP address share it too, for every caller outside the Claude group. FAIL OPEN through
 * checkClientIpBound: a Redis outage must not take the public read down.
 */
export const PUBLIC_COMPETITION_READ_IP_LIMIT = {
  limit: 60,
  windowSeconds: 60,
  keyPrefix: "rl:public-competition-read:",
} as const;

/**
 * The limit on tool calls from Claude. Claude calls from a few addresses all its users share, so a
 * limit per address would count them as one. All of them share one count. FAIL OPEN: a Redis outage
 * must not take the public read down.
 */
export const MCP_CLAUDE_CALL_LIMIT = {
  limit: 3000,
  windowSeconds: 60,
  keyPrefix: "rl:mcp-claude:",
} as const;

// A second count of the allowed Claude calls. Passing it raises the alert and refuses nothing.
export const MCP_CLAUDE_HALF_LIMIT = {
  limit: 1500,
  windowSeconds: 60,
  keyPrefix: "rl:mcp-claude-half:",
} as const;

// The answer copies of MCP tool calls stored for all callers together. Above it nothing is stored
// and the answer is given as usual. A copy lives as long as the window, so two windows can overlap
// and twice the limit can be alive at once.
export const MCP_ANSWER_COPY_LIMIT = {
  limit: 1500,
  windowSeconds: 60,
  keyPrefix: "rl:mcp-answer-copy:",
} as const;

// The single-use key that holds the alert to one an hour.
export const MCP_CLAUDE_ALERT = {
  windowSeconds: 3600,
  keyPrefix: "mcp-claude-alert:",
} as const;

/** Permissions given to a connected app by one account, keyed by the user id. FAIL OPEN. */
export const CONNECTED_APP_CONSENT_LIMIT = {
  limit: 20,
  windowSeconds: 60,
  keyPrefix: "rl:connected-app-consent:",
} as const;

/** Calls of tools that need a person, keyed by the user id of that person. FAIL OPEN. */
export const CONNECTED_APP_PERSON_LIMIT = {
  limit: 60,
  windowSeconds: 60,
  keyPrefix: "rl:connected-app-person:",
} as const;

/** Calls of tools that write for a person, keyed by the user id of that person. FAIL OPEN. */
export const CONNECTED_APP_WRITE_LIMIT = {
  limit: 20,
  windowSeconds: 60,
  keyPrefix: "rl:connected-app-write:",
} as const;

/**
 * Contact lists of reposts that Claude gives one account, keyed by the user id. FAIL CLOSED: a
 * person still sees the contacts on the page, and the limit of calls a minute opens when Redis is
 * down.
 */
export const CONNECTED_APP_CONTACTS_LIMIT = {
  limit: 50,
  windowSeconds: 24 * 60 * 60,
  keyPrefix: "rl:connected-app-contacts:",
} as const;

/**
 * Posters of reposts that Claude gives one account, keyed by the user id. FAIL CLOSED: a person
 * still sees the posters on the page, and the limit of calls a minute opens when Redis is down.
 */
export const CONNECTED_APP_POSTERS_LIMIT = {
  limit: 50,
  windowSeconds: 24 * 60 * 60,
  keyPrefix: "rl:connected-app-posters:",
} as const;

/** Token endpoint requests for one connected app grant, keyed by the grant id. FAIL OPEN. */
export const CONNECTED_APP_GRANT_TOKEN_LIMIT = {
  limit: 60,
  windowSeconds: 60,
  keyPrefix: "rl:connected-app-grant:",
} as const;

/** Language saves of one account, keyed by the user id. FAIL OPEN. */
export const ACCOUNT_LANGUAGE_RATE_LIMIT = {
  limit: 30,
  windowSeconds: 60,
  keyPrefix: "rl:account-language:",
} as const;
