import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/mcp-call-limit");

import { BlockList, isIP } from "node:net";
import { logger } from "@/lib/logger";
import {
  MCP_CLAUDE_ALERT,
  MCP_CLAUDE_CALL_LIMIT,
  MCP_CLAUDE_HALF_LIMIT,
  PUBLIC_COMPETITION_READ_IP_LIMIT,
} from "@/server/auth/rate-limit-constants";
import { checkClientIpBound, checkOptionalBound } from "@/server/auth/rate-limit-response";
import { describeFailureWithoutAddress } from "@/server/observability/describe-failure-without-address";
import { captureInSentryAfterResponse } from "@/server/observability/report-unexpected-error";
import { consumeSingleUseToken, type FixedWindowResult } from "@/server/redis/rate-limit";

export type CallerGroup = "claude" | "other";

export const MCP_CLAUDE_ALERT_MESSAGE =
  "Claude callers used more than half of the shared MCP limit";

// The one subject every Claude call is counted under.
const CLAUDE_SUBJECT = "shared";

// The addresses Anthropic publishes for the calls Claude makes to tools.
const CLAUDE_ADDRESSES = new BlockList();
CLAUDE_ADDRESSES.addSubnet("160.79.104.0", 21, "ipv4");
CLAUDE_ADDRESSES.addSubnet("153.61.216.0", 21, "ipv4");

// BlockList judges an IPv4-mapped IPv6 address by the IPv4 rules itself.
export const callerGroupOf = (clientIp: string): CallerGroup => {
  const family = isIP(clientIp);
  if (family === 0) return "other";
  const isClaude = CLAUDE_ADDRESSES.check(clientIp, family === 6 ? "ipv6" : "ipv4");
  return isClaude ? "claude" : "other";
};

const sendClaudeAlert = (): void => {
  captureInSentryAfterResponse({
    logEvent: "mcp.claude_alert",
    where: "mcp_claude_alert",
    capture: (Sentry) => Sentry.captureMessage(MCP_CLAUDE_ALERT_MESSAGE, { level: "warning" }),
  });
};

// Nothing is refused here, and no failure reaches the caller.
const alertOnHalfOfClaudeLimit = async (): Promise<void> => {
  try {
    const half = await checkOptionalBound(CLAUDE_SUBJECT, MCP_CLAUDE_HALF_LIMIT);
    if (half.allowed) return;
    const isFirstThisHour = await consumeSingleUseToken({
      key: `${MCP_CLAUDE_ALERT.keyPrefix}${CLAUDE_SUBJECT}`,
      ttlSeconds: MCP_CLAUDE_ALERT.windowSeconds,
    });
    if (isFirstThisHour) sendClaudeAlert();
  } catch (error) {
    logger.warn("mcp.claude_alert.failed", { detail: describeFailureWithoutAddress(error) });
  }
};

/**
 * Counts one tool call. All Claude callers share one count, and every other address has the bound
 * of the public competition reads, in the same bucket.
 */
export const checkMcpCallLimit = async (clientIp: string): Promise<FixedWindowResult> => {
  if (callerGroupOf(clientIp) === "other") {
    return checkClientIpBound(clientIp, PUBLIC_COMPETITION_READ_IP_LIMIT);
  }

  const rate = await checkOptionalBound(CLAUDE_SUBJECT, MCP_CLAUDE_CALL_LIMIT);
  if (rate.allowed) await alertOnHalfOfClaudeLimit();
  return rate;
};
