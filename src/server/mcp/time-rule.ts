import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/time-rule");

// Stands in the instructions of the server and in each tool that answers a time, because not every
// program passes the instructions on.
export const TIME_RULE =
  "Times ending in Z are UTC: tell them in Jakarta time (WIB, UTC+7). 00:00 or 23:59 WIB can " +
  "stand for a date whose hour nobody stated: then give the date only and name no hour, unless " +
  "the HasTime value beside it is true.";
