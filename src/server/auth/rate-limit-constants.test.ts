// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  REPOST_READING_ACCOUNT_DAY_LIMIT,
  REPOST_READING_ACCOUNT_HOUR_LIMIT,
  REPOST_READING_PLATFORM_DAY_LIMIT,
} from "@/server/auth/rate-limit-constants";

describe("the repost reader limits", () => {
  it("the reader limits are 10 an hour and 50 a day per account and 10000 a day for the site", () => {
    expect(REPOST_READING_ACCOUNT_HOUR_LIMIT.limit).toBe(10);
    expect(REPOST_READING_ACCOUNT_DAY_LIMIT.limit).toBe(50);
    expect(REPOST_READING_PLATFORM_DAY_LIMIT.limit).toBe(10000);
  });
});
