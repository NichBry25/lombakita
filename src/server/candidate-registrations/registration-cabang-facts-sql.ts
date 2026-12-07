import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/candidate-registrations/registration-cabang-facts-sql");

// The cabang facts a candidate's own registration is shown with, for queries that left-join
// competitionCategories on registrationCabangJoinOn(). A competition of one cabang names no cabang.

import { sql } from "drizzle-orm";
import { competitionCategories, competitions } from "@/server/db/schema";
import { repostCategoryCountSql } from "@/server/reposts/repost-public-sql";

export const registrationCloseOfCabangSql = () =>
  sql<Date | null>`${competitionCategories.registrationEndAt}`.mapWith(
    competitions.registrationEndAt,
  );

export const registrationCabangTitleSql = () =>
  sql<
    string | null
  >`case when ${repostCategoryCountSql} >= 2 then ${competitionCategories.title} else null end`;
