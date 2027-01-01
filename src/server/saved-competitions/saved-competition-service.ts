import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/saved-competitions/saved-competition-service");

import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import {
  deriveCompetitionPhaseByCabang,
  type CabangPhaseDates,
} from "@/lib/competitions/competition-phase";
import { buildStatusCondition } from "@/server/competitions/competition-public-service";
import { containsPattern, controlCharactersAsSpaces } from "@/server/db/like-pattern";
import { getDb, type Database } from "@/server/db/client";
import {
  competitions,
  competitionSaves,
  institutions,
  type CompetitionMode,
  type CompetitionTopic,
} from "@/server/db/schema";
import {
  cabangPhaseDatesSql,
  channelValueSql,
  repostOrganizerLineSql,
  repostSharedModeSql,
  repostTopicTokensSql,
} from "@/server/reposts/repost-public-sql";

// Visibility decision for the saved competitions list:
// - `draft` (unpublished) competitions are included but flagged as "unavailable" so the
//   student sees their bookmark is stale and can remove it.
// - A finished competition stays saved and available: its page remains public after the event,
//   which is the whole point of keeping it published.
// - A competition whose organizer is suspended is kept in the list but flagged "unavailable":
//   its public page is withheld, so marking it here is what stops the bookmark from becoming a
//   link to a 404. The row is flagged rather than dropped — silently removing saved items is the
//   stranding failure the archive retirement exists to avoid.
// - A taken-down repost is left out, in the rows and in the count. Its page answers with the removed
//   notice, so nothing is left for a saved item to point at.
// - `archived` is retained here only as tolerance for a value the database enum still carries.
//   No application path can produce it, so these guards are unreachable in practice.

export type SavedCompetitionStatus = "available" | "unavailable";

export type SavedCompetitionItem = {
  competitionId: string;
  slug: string;
  title: string;
  institutionSlug: string;
  institutionName: string;
  topics: CompetitionTopic[];
  mode: CompetitionMode | null;
  registrationEndAt: Date | null;
  // False for a repost whose close names no clock time, absent on a hosted competition.
  registrationEndHasTime?: boolean | null;
  // True for a repost whose last known day is over, false for every hosted competition.
  isFinished: boolean;
  savedAt: Date;
  savedStatus: SavedCompetitionStatus;
  // A private storage key. A page that shows the logo turns it into a signed address.
  institutionLogoR2Key: string | null;
};

export type SavedCompetitionsResult = {
  data: SavedCompetitionItem[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
};

export const SAVED_PAGE_SIZE = 20;

const resolvePage = (raw: number | undefined): number => {
  if (!raw || !Number.isFinite(raw) || raw < 1) return 1;
  return Math.floor(raw);
};

const resolveLimit = (raw: number | undefined): number => {
  if (!raw || !Number.isFinite(raw) || raw < 1) return SAVED_PAGE_SIZE;
  return raw;
};

// The organiser the saved card names: a repost's own organiser line, else the institution's name.
// The search and its suggestions read the same, so a candidate finds what the card shows.
const shownOrganizerSql = channelValueSql<string>(institutions.displayName, repostOrganizerLineSql);

const SAVED_COLUMNS = {
  competitionId: competitions.id,
  slug: competitions.slug,
  title: competitions.title,
  // A competition takes its topics and mode from its cabang, and a repost names its organiser.
  topics: sql<CompetitionTopic[]>`${repostTopicTokensSql}`,
  mode: repostSharedModeSql,
  registrationEndAt: competitions.registrationEndAt,
  // NULL on a hosted competition.
  registrationEndHasTime: competitions.registrationEndHasTime,
  cancelledAt: competitions.cancelledAt,
  // NULL on a hosted competition.
  cabangDates: cabangPhaseDatesSql,
  status: competitions.status,
  institutionSlug: institutions.slug,
  institutionDisplayName: shownOrganizerSql,
  institutionSuspendedAt: institutions.suspendedAt,
  institutionLogoR2Key: institutions.logoR2Key,
  savedAt: competitionSaves.savedAt,
} as const;

/**
 * Holds every other change a connected app makes to this person's saved list until the transaction
 * of tx ends, so that two saves at once cannot both stay under the daily limit. The site's own save
 * does not take it. Transaction-scoped for the pooling reason given at acquireOwnerCapLock.
 */
export const lockSavedListOf = async (tx: Database, userId: string): Promise<void> => {
  const lockKey = `saved_competition_list:${userId}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
};

export const saveCompetition = async (
  userId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<{ wasAlreadySaved: boolean }> => {
  // Validate competition exists (non-deleted) and is saveable.
  const [comp] = await db
    .select({ id: competitions.id, status: competitions.status })
    .from(competitions)
    .where(and(eq(competitions.id, competitionId), isNull(competitions.deletedAt)));

  if (!comp) {
    throw new SavedCompetitionError("competition_not_found", 404, "Competition not found");
  }

  if (comp.status === "archived") {
    throw new SavedCompetitionError(
      "competition_not_saveable",
      400,
      "Competition is no longer available",
    );
  }

  // Idempotent insert — composite PK conflict is swallowed.
  const insertedRows = await db
    .insert(competitionSaves)
    .values({ userId, competitionId })
    .onConflictDoNothing()
    .returning({ competitionId: competitionSaves.competitionId });
  return { wasAlreadySaved: insertedRows.length === 0 };
};

export const unsaveCompetition = async (
  userId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<{ wasSaved: boolean }> => {
  // Idempotent delete — no error if the row does not exist.
  const removedRows = await db
    .delete(competitionSaves)
    .where(
      and(eq(competitionSaves.userId, userId), eq(competitionSaves.competitionId, competitionId)),
    )
    .returning({ competitionId: competitionSaves.competitionId });
  return { wasSaved: removedRows.length > 0 };
};

/**
 * The id of the competition at this address when this person holds a save of it, public or not,
 * and null otherwise.
 */
export const findOwnSavedCompetitionId = async (
  userId: string,
  { institutionSlug, slug }: { institutionSlug: string; slug: string },
  db: Database = getDb(),
): Promise<string | null> => {
  const [row] = await db
    .select({ competitionId: competitionSaves.competitionId })
    .from(competitionSaves)
    .innerJoin(competitions, eq(competitions.id, competitionSaves.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(competitionSaves.userId, userId),
        eq(institutions.slug, institutionSlug),
        eq(competitions.slug, slug),
      ),
    );

  return row?.competitionId ?? null;
};

export const isSavedCompetition = async (
  userId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const [row] = await db
    .select({ competitionId: competitionSaves.competitionId })
    .from(competitionSaves)
    .where(
      and(eq(competitionSaves.userId, userId), eq(competitionSaves.competitionId, competitionId)),
    );

  return Boolean(row);
};

/** Where a saved competition's registration stands, as the saved page filters it. */
export type SavedRegistrationWindow = "open" | "closing" | "closed";

// The public list's own phases, so a lomba of several cabang sits in the same one on both lists. A
// cancelled lomba is neither open nor closing, as its card says Dibatalkan.
const registrationWindowCondition = (
  window: SavedRegistrationWindow,
  now: Date,
): SQL | undefined => {
  const phase = buildStatusCondition(window, sql`${now.toISOString()}::timestamptz`);
  if (window === "closed") return phase;
  return and(phase, isNull(competitions.cancelledAt));
};

const textCondition = (text: string): SQL | undefined => {
  const pattern = containsPattern(text);
  return or(ilike(competitions.title, pattern), ilike(shownOrganizerSql, pattern));
};

// Only a repost can be finished, and its cabang dates alone say so.
const isFinishedRepost = (
  cancelledAt: Date | null,
  cabangDates: CabangPhaseDates[] | null,
  now: Date,
): boolean => {
  const phaseInput = {
    cancelledAt,
    cabangDates,
    registrationStartAt: null,
    registrationEndAt: null,
    eventStartAt: null,
    eventEndAt: null,
    resultAnnouncementAt: null,
    hasPublishedResult: false,
  };
  return deriveCompetitionPhaseByCabang(phaseInput, now) === "finished";
};

export const listSavedCompetitions = async (
  userId: string,
  opts: {
    page?: number;
    limit?: number;
    // Cari: the typed text matched against the title or the organizer's name.
    text?: string;
    registrationWindow?: SavedRegistrationWindow;
    now?: Date;
  } = {},
  db: Database = getDb(),
): Promise<SavedCompetitionsResult> => {
  const page = resolvePage(opts.page);
  const limit = resolveLimit(opts.limit);
  const offset = (page - 1) * limit;
  const now = opts.now ?? new Date();
  const text = controlCharactersAsSpaces(opts.text ?? "").trim();

  // Include draft (unpublished) with a flag. The archived exclusion guards a value no live row
  // can hold; see the visibility note at the top of this file.
  const where = and(
    eq(competitionSaves.userId, userId),
    isNull(competitions.deletedAt),
    isNull(competitions.takenDownAt),
    ne(competitions.status, "archived"),
    text ? textCondition(text) : undefined,
    opts.registrationWindow ? registrationWindowCondition(opts.registrationWindow, now) : undefined,
  );

  const rows = await db
    .select(SAVED_COLUMNS)
    .from(competitionSaves)
    .innerJoin(competitions, eq(competitions.id, competitionSaves.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(where)
    .orderBy(desc(competitionSaves.savedAt), asc(competitionSaves.competitionId))
    .limit(limit)
    .offset(offset);

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(competitionSaves)
    .innerJoin(competitions, eq(competitions.id, competitionSaves.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(where);

  const total = countRow?.count ?? 0;

  const data: SavedCompetitionItem[] = rows.map((row) => ({
    competitionId: row.competitionId,
    slug: row.slug,
    title: row.title,
    institutionSlug: row.institutionSlug,
    institutionName: row.institutionDisplayName,
    topics: row.topics,
    mode: row.mode,
    registrationEndAt: row.registrationEndAt,
    ...(row.registrationEndHasTime === null
      ? {}
      : { registrationEndHasTime: row.registrationEndHasTime }),
    isFinished: isFinishedRepost(row.cancelledAt, row.cabangDates, now),
    savedAt: row.savedAt,
    institutionLogoR2Key: row.institutionLogoR2Key,
    savedStatus:
      row.status === "published" && row.institutionSuspendedAt === null
        ? "available"
        : "unavailable",
  }));

  return {
    data,
    meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
  };
};

export type SavedCompetitionDates = {
  cancelledAt: Date | null;
  eventStartAt: Date | null;
  eventEndAt: Date | null;
};

/** The dates of the named competitions that the saved list does not hold, by competition id. */
export const listSavedCompetitionDates = async (
  competitionIds: readonly string[],
  db: Database = getDb(),
): Promise<Map<string, SavedCompetitionDates>> => {
  const rows = await db
    .select({
      competitionId: competitions.id,
      cancelledAt: competitions.cancelledAt,
      eventStartAt: competitions.eventStartAt,
      eventEndAt: competitions.eventEndAt,
    })
    .from(competitions)
    .where(inArray(competitions.id, [...competitionIds]));

  return new Map(rows.map(({ competitionId, ...dates }) => [competitionId, dates]));
};

/** The titles and organizers of a candidate's saved competitions, for the search suggestions. */
export const listSavedCompetitionNames = async (
  userId: string,
  db: Database = getDb(),
): Promise<{ titles: string[]; organizers: string[] }> => {
  const rows = await db
    .selectDistinct({ title: competitions.title, organizer: shownOrganizerSql })
    .from(competitionSaves)
    .innerJoin(competitions, eq(competitions.id, competitionSaves.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(competitionSaves.userId, userId),
        isNull(competitions.deletedAt),
        isNull(competitions.takenDownAt),
        ne(competitions.status, "archived"),
      ),
    )
    .orderBy(asc(competitions.title));
  return {
    titles: [...new Set(rows.map((row) => row.title))],
    organizers: [...new Set(rows.map((row) => row.organizer))],
  };
};

export class SavedCompetitionError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const toSavedCompetitionErrorResponse = (error: SavedCompetitionError): Response => {
  return Response.json(
    { error: { code: error.code, message: error.message } },
    { status: error.status },
  );
};
