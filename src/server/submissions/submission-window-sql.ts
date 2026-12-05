import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/submissions/submission-window-sql");

// The submission window of a registration, for queries that have competition_registrations and
// competitions in their FROM and left-join competitionCategories on registrationCabangJoinOn().

import { sql, type SQL } from "drizzle-orm";
import { competitionCategories, competitionRegistrations, competitions } from "@/server/db/schema";

export const registrationCabangJoinOn = (): SQL =>
  sql`${competitionCategories.id} = ${competitionRegistrations.categoryId} and ${competitionCategories.competitionId} = ${competitionRegistrations.competitionId}`;

// A registration with no cabang closes its submissions at its competition's event end.
export const registrationSubmissionClosesAtSql = () =>
  sql<Date | null>`case when ${competitionRegistrations.categoryId} is null then ${competitions.eventEndAt} else ${competitionCategories.submissionDeadlineAt} end`.mapWith(
    competitions.eventEndAt,
  );
