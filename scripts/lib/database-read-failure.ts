import { pgErrorCode } from "@/server/db/pg-error-code";

// The code alone: a driver message can name the database role, and an error object can carry the
// connection string.
export const refuseUnreadableDatabase = (error: unknown): never => {
  const code = pgErrorCode(error);
  const sentence = "The database could not be read";
  throw new Error(code === undefined ? sentence : `${sentence} (${code})`);
};
