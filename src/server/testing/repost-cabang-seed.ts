import { asc, eq } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionPrizes,
  competitions,
  type CompetitionLocation,
} from "@/server/db/schema";
import { cabangDateColumns, type RepostCabangInput } from "@/server/reposts/repost-category-fields";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { START_OF_DAY_WIB, wibInstant } from "@/server/reposts/repost-wib";

type SeedDb = Pick<Database, "select" | "update" | "delete">;

/** The values an unmoved repost holds on its own row. Each date is YYYY-MM-DD. */
export type UnmovedRepostValues = {
  registrationUrl?: string | null;
  guidebookUrl?: string | null;
  registrationStartDate?: string | null;
  eventStartDate?: string | null;
  eventEndDate?: string | null;
  resultAnnouncementDate?: string | null;
  awardingDate?: string | null;
  location?: CompetitionLocation | null;
  locationCity?: string | null;
  description?: string;
};

/** The rupiah amounts one cabang of an unmoved repost holds. */
export type UnmovedCabangAmounts = {
  prizeFirstAmount: number | null;
  prizeTotalAmount: number | null;
};

const NO_AMOUNTS: UnmovedCabangAmounts = { prizeFirstAmount: null, prizeTotalAmount: null };

// Test-only. Leaves an existing repost as the site stored it before cabang held their own values:
// the values on its row, and on each cabang only the amounts of its position.
export const plantUnmovedRepost = async (
  db: SeedDb,
  competitionId: string,
  values: UnmovedRepostValues,
  amounts: readonly UnmovedCabangAmounts[] = [],
): Promise<void> => {
  await db.delete(competitionPrizes).where(eq(competitionPrizes.competitionId, competitionId));

  const cabang = await db
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(competitionCategories.position));
  for (const [position, { id }] of cabang.entries()) {
    await db
      .update(competitionCategories)
      .set({
        registrationUrl: null,
        registrationUrlKey: null,
        guidebookUrl: null,
        guidebookFileId: null,
        registrationStartAt: null,
        eventStartAt: null,
        eventEndAt: null,
        resultAnnouncementAt: null,
        location: null,
        locationCity: null,
        ...(amounts[position] ?? NO_AMOUNTS),
      })
      .where(eq(competitionCategories.id, id));
  }

  const registrationUrl = values.registrationUrl ?? null;
  const awardingAt = values.awardingDate ? wibInstant(values.awardingDate, START_OF_DAY_WIB) : null;
  await db
    .update(competitions)
    .set({
      registrationUrl,
      registrationUrlKey: registrationUrl === null ? null : repostLinkKey(registrationUrl),
      guidebookUrl: values.guidebookUrl ?? null,
      ...cabangDateColumns(values),
      awardingAt,
      location: values.location ?? null,
      locationCity: values.locationCity ?? null,
      description: values.description ?? "",
      cabangFieldsMovedAt: null,
    })
    .where(eq(competitions.id, competitionId));
};

// Test-only. A stored or viewed cabang as a request sends it back.
export const requestCabangOf = (cabang: RepostCabangInput) => {
  const {
    // Destructured only to keep them off the request.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    prizeTotalAmount: _prizeTotalAmount,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    prizeFirstAmount: _prizeFirstAmount,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    topicsNotStated: _topicsNotStated,
    ...request
  } = cabang;
  return request;
};
