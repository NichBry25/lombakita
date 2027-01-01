import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/any-cabang-meets");

import { sql, type SQL } from "drizzle-orm";
import { competitionCategories } from "@/server/db/schema";

// True when any cabang of the outer competition meets the condition, which is written on the columns
// of competition_categories. The outer reference is the literal `competitions.id`: Drizzle can write
// a column of the selected table without its table name, and a bare "id" inside this subquery would
// name the cabang instead of the outer competition.
export const anyCabangMeets = (condition: SQL): SQL => sql`exists (
  select 1 from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
    and ${condition}
)`;
