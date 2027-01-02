// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  ACCOUNT_LANGUAGE_RATE_LIMIT,
  CONNECTED_APP_CONTACTS_LIMIT,
  CONNECTED_APP_POSTERS_LIMIT,
  MCP_CLAUDE_ALERT,
  MCP_CLAUDE_CALL_LIMIT,
  MCP_CLAUDE_HALF_LIMIT,
  PUBLIC_COMPETITION_READ_IP_LIMIT,
  REPOST_READING_ACCOUNT_DAY_LIMIT,
  REPOST_READING_ACCOUNT_HOUR_LIMIT,
  REPOST_READING_PLATFORM_DAY_LIMIT,
} from "@/server/auth/rate-limit-constants";

describe("the public competition read limit", () => {
  it("the public competition reads allow 60 requests in 60 seconds per address", () => {
    expect(PUBLIC_COMPETITION_READ_IP_LIMIT.limit).toBe(60);
    expect(PUBLIC_COMPETITION_READ_IP_LIMIT.windowSeconds).toBe(60);
  });
});

describe("the contact list limit of a connected app", () => {
  it("allows 50 contact lists in 24 hours per account", () => {
    expect(CONNECTED_APP_CONTACTS_LIMIT).toEqual({
      limit: 50,
      windowSeconds: 86400,
      keyPrefix: "rl:connected-app-contacts:",
    });
  });
});

describe("the poster limit of a connected app", () => {
  it("allows 50 posters in 24 hours per account", () => {
    expect(CONNECTED_APP_POSTERS_LIMIT).toEqual({
      limit: 50,
      windowSeconds: 86400,
      keyPrefix: "rl:connected-app-posters:",
    });
  });
});

describe("the repost reader limits", () => {
  it("the reader limits are 10 an hour and 50 a day per account and 10000 a day for the site", () => {
    expect(REPOST_READING_ACCOUNT_HOUR_LIMIT.limit).toBe(10);
    expect(REPOST_READING_ACCOUNT_DAY_LIMIT.limit).toBe(50);
    expect(REPOST_READING_PLATFORM_DAY_LIMIT.limit).toBe(10000);
  });
});

describe("the MCP call limits", () => {
  it("all Claude callers share 3000 calls in 60 seconds, with one alert an hour above 1500", () => {
    expect(MCP_CLAUDE_CALL_LIMIT).toEqual({
      limit: 3000,
      windowSeconds: 60,
      keyPrefix: "rl:mcp-claude:",
    });
    expect(MCP_CLAUDE_HALF_LIMIT).toEqual({
      limit: 1500,
      windowSeconds: 60,
      keyPrefix: "rl:mcp-claude-half:",
    });
    expect(MCP_CLAUDE_ALERT).toEqual({ windowSeconds: 3600, keyPrefix: "mcp-claude-alert:" });
  });
});

describe("the language save limit", () => {
  it("allows 30 saves in 60 seconds per account", () => {
    expect(ACCOUNT_LANGUAGE_RATE_LIMIT).toEqual({
      limit: 30,
      windowSeconds: 60,
      keyPrefix: "rl:account-language:",
    });
  });
});
