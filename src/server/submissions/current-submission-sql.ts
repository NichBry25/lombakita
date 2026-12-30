import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/submissions/current-submission-sql");

// The current submission of a registration, for queries that have competition_registrations in
// their FROM. A live registration of a team reads the live rows of its team, and a cancelled one
// reads its own row and the rows cancelled with it.

import { sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { DEIDENTIFIED_TEXT } from "@/server/accounts/deidentified-identity";
import { competitionRegistrations, competitionSubmissions } from "@/server/db/schema";

const ownSubmission = alias(competitionSubmissions, "own_submission");
const teamRow = alias(competitionRegistrations, "team_row");
const teamSubmission = alias(competitionSubmissions, "team_submission");
const currentSubmission = alias(competitionSubmissions, "current_submission");

const registrationReadsTeamRow = sql`(
  ${teamRow.teamId} = ${competitionRegistrations.teamId}
  and ${teamRow.competitionId} = ${competitionRegistrations.competitionId}
  and (
    (${competitionRegistrations.status} <> 'cancelled' and ${teamRow.status} <> 'cancelled')
    or (
      ${competitionRegistrations.status} = 'cancelled'
      and ${teamRow.status} = 'cancelled'
      and (
        ${teamRow.id} = ${competitionRegistrations.id}
        or ${teamRow.cancelledAt} = ${competitionRegistrations.cancelledAt}
      )
    )
  )
)`;

// Never a selected field by itself: in a query on one table Drizzle drops the table name from the
// columns of such a field, and the subquery then compares its own table with itself.
export const currentSubmissionIdSql = () => sql<string | null>`(case
  when ${competitionRegistrations.teamId} is null then (
    select ${ownSubmission.id}
    from ${competitionSubmissions} as ${ownSubmission}
    where ${ownSubmission.registrationId} = ${competitionRegistrations.id}
  )
  else (
    select ${teamSubmission.id}
    from ${competitionRegistrations} as ${teamRow}
    inner join ${competitionSubmissions} as ${teamSubmission}
      on ${teamSubmission.registrationId} = ${teamRow.id}
    where ${registrationReadsTeamRow}
    order by
      (${teamSubmission.fileKey} = ${DEIDENTIFIED_TEXT}),
      ${teamSubmission.submittedAt} desc,
      ${teamSubmission.id} desc
    limit 1
  )
end)`;

export const currentSubmissionIdOfRegistrationSql = (registrationId: string) =>
  sql<string | null>`(
    select ${currentSubmissionIdSql()}
    from ${competitionRegistrations}
    where ${competitionRegistrations.id} = ${registrationId}
  )`;

// Reads rows of a team only. A person has at most the row that the upsert itself locks.
export const highestReadVersionOfRegistrationSql = (registrationId: string) => sql<number>`(
  select coalesce(max(${teamSubmission.version}), 0)
  from ${competitionRegistrations}
  inner join ${competitionRegistrations} as ${teamRow} on ${registrationReadsTeamRow}
  inner join ${competitionSubmissions} as ${teamSubmission}
    on ${teamSubmission.registrationId} = ${teamRow.id}
  where ${competitionRegistrations.id} = ${registrationId}
)`;

// The writer of the current text when the upload carries the same text, else the uploader.
export const writerOfUploadedTextSql = (
  registrationId: string,
  description: string,
  uploaderId: string,
) => sql<string>`coalesce((
  select coalesce(${currentSubmission.descriptionById}, ${currentSubmission.submittedById})
  from ${competitionSubmissions} as ${currentSubmission}
  where ${currentSubmission.id} = ${currentSubmissionIdOfRegistrationSql(registrationId)}
    and ${currentSubmission.description} = ${description}::text
), ${uploaderId})`;
