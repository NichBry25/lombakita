import { sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  competitionDocumentRequests,
  competitionRegistrations,
  competitionResults,
  financePaymentEvents,
  financePayments,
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
// a team's payment, documents and result may sit on any of its rows, so each predicate reads every
// row of the team.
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

export const entryHasRequestedDocumentSql = () =>
  sql<boolean>`exists (
    select 1
    from ${competitionDocumentRequests}
    inner join ${competitionRegistrations} as ${entryRow}
      on ${entryRow.id} = ${competitionDocumentRequests.registrationId}
    where ${competitionDocumentRequests.status} = 'requested'
      and ${entryRowIsRegistrationOfEntry}
  )`;

export const entryHoldsDocumentRequestSql = () =>
  sql<boolean>`exists (
    select 1
    from ${competitionDocumentRequests}
    inner join ${competitionRegistrations} as ${entryRow}
      on ${entryRow.id} = ${competitionDocumentRequests.registrationId}
    where ${entryRowIsRegistrationOfEntry}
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
