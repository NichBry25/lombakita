import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/time-rule");

// Stands in the instructions of the server and in each tool that answers a time, because not every
// program passes the instructions on. The rule names 00:00 and 23:59 because the site stores them
// for a date without an hour (START_OF_DAY_WIB and END_OF_DAY_WIB in repost-wib.ts).
export const TIME_RULE =
  "Times ending in Z are UTC: tell them in Jakarta time (WIB, UTC+7). A close, end or result at " +
  "23:59 WIB and a start at 00:00 WIB usually stand for a date whose hour nobody stated: give " +
  "the date only and name no hour, unless the HasTime value beside it is true. When the person " +
  "asks for the hour of a close and no HasTime stands beside it, read_competition tells it for " +
  "each cabang, or read_my_competition for a draft.";
