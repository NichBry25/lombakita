import { sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  competitionDocumentRequests,
  competitionRegistrations,
  competitionResults,
  financePaymentEvents,
  financePayments,
  teams,
} from "@/server/db/schema";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/participants/entry-status-sql");

const entryRow = alias(competitionRegistrations, "entry_row");

const entryRowIsRegistrationOfEntry = sql`(
  ${entryRow.competitionId} = ${competitionRegistrations.competitionId}
  and (
    ${entryRow.id} = ${competitionRegistrations.id}
    or (
      ${competitionRegistrations.teamId} is not null
      and ${entryRow.teamId} = ${competitionRegistrations.teamId}
    )
  )
)`;

// An entry is one individual registration or one team, as the minimum of participants counts it:
// a team's payment, documents and result may sit on any of its rows. The payment predicate reads
// every row of the team. The two document predicates read only the rows that are not cancelled, and
// both are false for a cancelled registration.
export const entryHasSucceededPaymentSql = () =>
  sql<boolean>`exists (
    select 1
    from ${financePayments}
    inner join ${financePaymentEvents} on ${financePaymentEvents.paymentId} = ${financePayments.id}
    inner join ${competitionRegistrations} as ${entryRow}
      on ${entryRow.id} = ${financePayments.competitionRegistrationId}
    where ${financePaymentEvents.eventType} = 'succeeded'
      and ${financePayments.grossAmount} > 0
      and ${entryRowIsRegistrationOfEntry}
  )`;

export const entryHasRequestedDocumentSql = () => sql<boolean>`(
  ${competitionRegistrations.status} <> 'cancelled'
  and exists (
    select 1
    from ${competitionDocumentRequests}
    inner join ${competitionRegistrations} as ${entryRow}
      on ${entryRow.id} = ${competitionDocumentRequests.registrationId}
    where ${competitionDocumentRequests.status} = 'requested'
      and ${entryRow.status} <> 'cancelled'
      and ${entryRowIsRegistrationOfEntry}
  )
)`;

export const entryHoldsDocumentRequestSql = () => sql<boolean>`(
  ${competitionRegistrations.status} <> 'cancelled'
  and exists (
    select 1
    from ${competitionDocumentRequests}
    inner join ${competitionRegistrations} as ${entryRow}
      on ${entryRow.id} = ${competitionDocumentRequests.registrationId}
    where ${entryRow.status} <> 'cancelled'
      and ${entryRowIsRegistrationOfEntry}
  )
)`;

const otherRow = alias(competitionRegistrations, "other_row");

// A cancelled registration keeps its row and registering again adds one. The older row is replaced
// by a row of the same student in the same competition, cabang and team that is still open or came
// later.
export const registrationIsReplacedSql = () =>
  sql<boolean>`(${competitionRegistrations.status} = 'cancelled' and exists (
    select 1
    from ${competitionRegistrations} as ${otherRow}
    where ${otherRow.studentId} = ${competitionRegistrations.studentId}
      and ${otherRow.competitionId} = ${competitionRegistrations.competitionId}
      and ${otherRow.categoryId} is not distinct from ${competitionRegistrations.categoryId}
      and ${otherRow.teamId} is not distinct from ${competitionRegistrations.teamId}
      and (
        ${otherRow.status} <> 'cancelled'
        or (${otherRow.registeredAt}, ${otherRow.id})
          > (${competitionRegistrations.registeredAt}, ${competitionRegistrations.id})
      )
  ))`;

// An entry is listed and counted as one row: the person's, or the captain's of a team, and never a
// row that a later registration replaces. A query that asks this left-joins teams.
export const registrationStandsForEntrySql = () => sql<boolean>`(
  (
    ${competitionRegistrations.registrationType} = 'individual'
    or ${competitionRegistrations.studentId} = ${teams.captainId}
  )
  and not ${registrationIsReplacedSql()}
)`;

export const registrationHasPublishedResultSql = () =>
  sql<boolean>`exists (
    select 1
    from ${competitionResults}
    where ${competitionResults.registrationId} = ${competitionRegistrations.id}
      and ${competitionResults.resultStatus} = 'published'
  )`;

export const countEntriesWhereSql = (condition: SQL): SQL<number> =>
  sql<number>`count(distinct coalesce(${competitionRegistrations.teamId}, ${competitionRegistrations.id})) filter (where ${condition})::int`;
