import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/candidate-registrations/registration-cabang-facts-sql");

// The cabang facts a candidate's own registration is shown with, for queries that left-join
// competitionCategories on registrationCabangJoinOn(). A registration with no cabang reads its
// competition's close, and a competition of one cabang names no cabang.

import { sql } from "drizzle-orm";
import { competitionCategories, competitionRegistrations, competitions } from "@/server/db/schema";
import { repostCategoryCountSql } from "@/server/reposts/repost-public-sql";

export const registrationCloseOfCabangSql = () =>
  sql<Date | null>`case when ${competitionRegistrations.categoryId} is null then ${competitions.registrationEndAt} else ${competitionCategories.registrationEndAt} end`.mapWith(
    competitions.registrationEndAt,
  );

export const registrationCabangTitleSql = () =>
  sql<
    string | null
  >`case when ${repostCategoryCountSql} >= 2 then ${competitionCategories.title} else null end`;
