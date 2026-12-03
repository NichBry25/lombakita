import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-address");

import { eq, sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { competitionAddressRedirects, competitions, institutions } from "@/server/db/schema";

type DbOrTx = Pick<Database, "select">;

/**
 * True when the public address of this slug in this workspace cannot be given to a competition:
 * any competition of the workspace holds the slug, deleted or not, or an old address that points at
 * a moved competition does. The unique index covers only the first case. A competition passed as
 * `exceptCompetitionId` does not count against itself: neither its own row nor an old address that
 * redirects to it.
 */
export const isCompetitionAddressTaken = async (
  db: DbOrTx,
  institutionId: string,
  slug: string,
  exceptCompetitionId: string | null = null,
): Promise<boolean> => {
  const heldByCompetition = sql`exists (
    select 1 from ${competitions}
    where ${competitions.institutionId} = ${institutions.id} and ${competitions.slug} = ${slug}
      and ${competitions.id} is distinct from ${exceptCompetitionId}
  )`;
  const heldByRedirect = sql`exists (
    select 1 from ${competitionAddressRedirects}
    where ${competitionAddressRedirects.oldInstitutionSlug} = ${institutions.slug}
      and ${competitionAddressRedirects.oldCompetitionSlug} = ${slug}
      and ${competitionAddressRedirects.competitionId} is distinct from ${exceptCompetitionId}
  )`;
  const [row] = await db
    .select({ isTaken: sql<boolean>`(${heldByCompetition} or ${heldByRedirect})` })
    .from(institutions)
    .where(eq(institutions.id, institutionId))
    .limit(1);
  return row?.isTaken === true;
};
