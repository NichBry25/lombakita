/**
 * Counts where a submitted team and its registrations disagree, in the database DATABASE_URL names.
 * It reads in a read-only transaction and prints the database host and three numbers, with no
 * person's data. Each number is 0 on a sound database.
 *
 * Run:  DATABASE_URL=<connection string> npm run count:team-registration-mismatches
 *
 * DATABASE_URL is read from the shell only, so a run cannot count a local database by falling back
 * to .env.local.
 */

import postgres from "postgres";
import { parseDatabaseHost } from "../lib/local-database-host";

type TeamRegistrationMismatchCounts = {
  membersWithoutRow: number;
  rowsWithoutMember: number;
  submittedTeamsInCancelledCabang: number;
};

// A cabang charges when it holds a fee wave.
const countTeamRegistrationMismatches = async (
  transaction: postgres.TransactionSql,
): Promise<TeamRegistrationMismatchCounts> => {
  // The postgres-js types give TransactionSql no call signature, so it cannot be a template tag.
  const sql = transaction as unknown as postgres.Sql;
  const [counts] = await sql<TeamRegistrationMismatchCounts[]>`
    select
      (
        select count(*)::int
        from team_memberships m
        join teams t on t.id = m.team_id
        join users u on u.id = m.user_id
        where m.status = 'active'
          and u.status <> 'deactivated'
          and t.status = 'submitted'
          and exists (
            select 1 from competition_category_fee_waves w where w.category_id = t.category_id
          )
          and exists (
            select 1 from competition_registrations r
            where r.team_id = t.id and r.status = 'confirmed'
          )
          and not exists (
            select 1 from competition_registrations r
            where r.team_id = t.id and r.student_id = m.user_id and r.status = 'confirmed'
          )
      ) as "membersWithoutRow",
      (
        select count(*)::int
        from competition_registrations r
        where r.team_id is not null
          and r.status = 'confirmed'
          and not exists (
            select 1 from team_memberships m
            where m.team_id = r.team_id and m.user_id = r.student_id and m.status = 'active'
          )
      ) as "rowsWithoutMember",
      (
        select count(*)::int
        from teams t
        join competitions c on c.id = t.competition_id
        join competition_categories k on k.id = t.category_id
        where t.status = 'submitted'
          and (c.cancelled_at is not null or k.cancelled_at is not null)
      ) as "submittedTeamsInCancelledCabang"`;
  return counts!;
};

const POSTGRES_URL_START = /^postgres(ql)?:\/\//;

// An unescaped /, ? or # in a password ends the host early, which leaves the real @ behind it.
const AT_SIGN_PAST_THE_HOST = /:\/\/[^/?#]*[/?#][^@]*@/;

// Run before the client is made: the client can read another value as a database on localhost, or a
// piece of the password as the host, and its error can print the password. A % in the host is
// refused because an encoded @ leaves the whole user part in the host.
const readPostgresDatabaseHost = (databaseUrl: string): string => {
  const host = POSTGRES_URL_START.test(databaseUrl) ? parseDatabaseHost(databaseUrl) : null;
  if (!host || host.includes("%") || AT_SIGN_PAST_THE_HOST.test(databaseUrl)) {
    throw new Error("DATABASE_URL must start with postgres:// or postgresql:// and name a host");
  }
  return host;
};

const main = async (): Promise<void> => {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");

  const host = readPostgresDatabaseHost(databaseUrl);
  console.log(`Database host: ${host}`);

  const sql = postgres(databaseUrl, { max: 1, prepare: false });
  try {
    const counts = await sql.begin("read only", countTeamRegistrationMismatches);
    console.log(
      `Active members of a submitted paid team without a confirmed row: ${counts.membersWithoutRow}`,
    );
    console.log(
      `Confirmed team rows whose person is not an active member of that team: ${counts.rowsWithoutMember}`,
    );
    console.log(
      `Submitted teams in a cancelled cabang or a cancelled lomba: ${counts.submittedTeamsInCancelledCabang}`,
    );
  } finally {
    await sql.end();
  }
};

// The message alone, because a connection error object can carry the connection string.
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
