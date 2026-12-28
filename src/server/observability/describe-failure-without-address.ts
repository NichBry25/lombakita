import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/observability/describe-failure-without-address");

const MISMATCH_TEXT = /^(database|role|bucket): observed "/;
// Admits codes such as ENOTFOUND or 28P01, and nothing that holds a dot or a colon.
const DRIVER_CODE = /^[A-Z0-9_]+$/;

const readDriverCode = (error: Error): string | null => {
  const { code } = error as { code?: unknown };
  return typeof code === "string" && DRIVER_CODE.test(code) ? code : null;
};

// Drizzle wraps what the driver threw, so the driver's code sits on the cause.
const readCauseCode = (error: Error): string | null =>
  error.cause instanceof Error ? readDriverCode(error.cause) : null;

// A driver's message can hold a connection address, so only the error's class name and a short code
// are passed on. A mismatch text is this repository's own and holds database, role and bucket names
// only.
export const describeFailureWithoutAddress = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return "non-Error value";
  }

  if (MISMATCH_TEXT.test(error.message)) {
    return error.message;
  }

  const code = readDriverCode(error) ?? readCauseCode(error);
  return code === null ? error.constructor.name : `${error.constructor.name} ${code}`;
};
