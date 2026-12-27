import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/observability/describe-failure-without-address");

const MISMATCH_TEXT = /^(database|role|bucket): observed "/;
// Admits codes such as ENOTFOUND or 28P01, and nothing that holds a dot or a colon.
const DRIVER_CODE = /^[A-Z0-9_]+$/;

// A driver's message can hold a connection address, so only the error's class name and short code
// are passed on. A mismatch text is this repository's own and holds database, role and bucket names
// only.
export const describeFailureWithoutAddress = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return "non-Error value";
  }

  if (MISMATCH_TEXT.test(error.message)) {
    return error.message;
  }

  const { code } = error as { code?: unknown };

  if (typeof code === "string" && DRIVER_CODE.test(code)) {
    return `${error.constructor.name} ${code}`;
  }

  return error.constructor.name;
};
