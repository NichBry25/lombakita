import { parseDatabaseHost } from "./local-database-host";

const POSTGRES_URL_START = /^postgres(ql)?:\/\//;

// An unescaped /, ? or # in a password ends the host early, which leaves the real @ behind it.
const AT_SIGN_PAST_THE_HOST = /:\/\/[^/?#]*[/?#][^@]*@/;

// The client reads a comma there as a list of hosts, so it can dial pieces of the password.
const COMMA_BEFORE_THE_PATH = /:\/\/[^/?#]*,/;

// Run before the client is made: the client can read another value as a database on localhost, or a
// piece of the password as the host, and its error can print the password. A % in the host is
// refused because an encoded @ leaves the whole user part in the host.
export const readPostgresDatabaseHost = (databaseUrl: string): string => {
  const host = POSTGRES_URL_START.test(databaseUrl) ? parseDatabaseHost(databaseUrl) : null;
  const isMisread =
    AT_SIGN_PAST_THE_HOST.test(databaseUrl) || COMMA_BEFORE_THE_PATH.test(databaseUrl);
  if (!host || host.includes("%") || isMisread) {
    throw new Error("DATABASE_URL must start with postgres:// or postgresql:// and name a host");
  }
  return host;
};
