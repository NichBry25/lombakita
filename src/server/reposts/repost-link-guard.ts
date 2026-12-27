import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-link-guard");

import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { competitions, institutions } from "@/server/db/schema";
import { RepostError, type RepostLinkRemovalReason } from "@/server/reposts/repost-error";
import { hasOpenWholeListingRequest } from "@/server/reposts/repost-takedown-kind";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

const LINK_LOCK_NAMESPACE = "repost_link:";

/**
 * Which reposts count as holding a link. "reserving" is every repost the unique indexes cover: all
 * but drafts, so live listings and takedowns that still block. "listings_only" is only live
 * listings.
 */
export type LinkHolderPopulation = "reserving" | "listings_only";

const sortedUniqueKeys = (keys: readonly (string | null)[]): string[] => {
  const present = keys.filter((key): key is string => key !== null);
  return [...new Set(present)].sort();
};

// The two unique indexes see one column each, so a link equal to another repost's other column is
// only caught by checking under a lock. The locks are taken in sorted order so two writers that
// share keys cannot wait on each other in a circle.
const lockLinkKeys = async (tx: TransactionClient, keys: readonly string[]): Promise<void> => {
  for (const key of keys) {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`${LINK_LOCK_NAMESPACE}${key}`}))`,
    );
  }
};

const holdsAnyKey = (keys: readonly string[]) =>
  or(
    inArray(competitions.originalPostUrlKey, [...keys]),
    inArray(competitions.registrationUrlKey, [...keys]),
  );

const holderPopulationFilter = (population: LinkHolderPopulation) =>
  population === "listings_only"
    ? eq(competitions.status, "published")
    : ne(competitions.status, "draft");

const findLinkHolder = async (
  reader: Pick<Database, "select">,
  competitionId: string | null,
  keys: readonly string[],
  population: LinkHolderPopulation,
) => {
  const [holder] = await reader
    .select({
      id: competitions.id,
      slug: competitions.slug,
      status: competitions.status,
      takenDownAt: competitions.takenDownAt,
      takenDownKind: competitions.takenDownKind,
      claimedAt: competitions.claimedAt,
      institutionSlug: institutions.slug,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        competitionId === null ? undefined : ne(competitions.id, competitionId),
        ne(competitions.channel, "hosted"),
        isNull(competitions.deletedAt),
        isNull(competitions.linksReleasedAt),
        or(isNull(competitions.takenDownKind), ne(competitions.takenDownKind, "poster")),
        holdsAnyKey(keys),
        holderPopulationFilter(population),
      ),
    )
    .orderBy(sql`${competitions.status} = 'published' DESC`)
    .limit(1);
  return holder;
};

type LinkHolder = NonNullable<Awaited<ReturnType<typeof findLinkHolder>>>;

const REMOVED_LINK_MESSAGES: Record<RepostLinkRemovalReason, string> = {
  organizer_request: "Tautan ini pernah diturunkan atas permintaan penyelenggara.",
  open_request:
    "Tautan ini sudah dipakai info lomba yang sedang diminta penyelenggaranya untuk diturunkan.",
  claimed: "Tautan ini sudah dipakai info lomba yang sudah diklaim penyelenggaranya.",
  staff: "Tautan ini sudah dipakai info lomba yang diturunkan tim Lombakita.",
};

const removalReasonOf = async (
  tx: TransactionClient,
  holder: LinkHolder,
): Promise<RepostLinkRemovalReason> => {
  if (holder.takenDownKind === "organizer_request") return "organizer_request";
  if (await hasOpenWholeListingRequest(tx, holder.id)) return "open_request";
  if (holder.claimedAt !== null) return "claimed";
  return "staff";
};

const refusalForHolder = async (
  tx: TransactionClient,
  holder: LinkHolder,
): Promise<RepostError> => {
  if (holder.takenDownAt !== null) {
    const reason = await removalReasonOf(tx, holder);
    return new RepostError("repost_link_removed", 409, REMOVED_LINK_MESSAGES[reason], { reason });
  }
  const isLive = holder.status === "published";
  return new RepostError("repost_link_exists", 409, "Lomba ini sudah ada di Lombakita.", {
    ...(isLive ? { listingPath: `/competitions/${holder.institutionSlug}/${holder.slug}` } : {}),
  });
};

/**
 * Takes the locks of the given link keys and refuses when another repost holds any of them, in
 * either link column. It runs inside the transaction of the write it guards, so the write sees the
 * committed answer of every writer that held the lock before it.
 */
export const assertRepostLinksFree = async (
  tx: TransactionClient,
  competitionId: string,
  linkKeys: readonly (string | null)[],
  population: LinkHolderPopulation,
): Promise<void> => {
  const keys = sortedUniqueKeys(linkKeys);
  if (keys.length === 0) return;

  await lockLinkKeys(tx, keys);
  const holder = await findLinkHolder(tx, competitionId, keys, population);
  if (holder) throw await refusalForHolder(tx, holder);
};

/**
 * The id of the live listing that holds any of the given link keys, or null. A repost that is not
 * published is not named, though its link still blocks a save. It takes no lock and writes nothing.
 */
export const findRepostLinkHolderId = async (
  db: Database,
  linkKeys: readonly (string | null)[],
): Promise<string | null> => {
  const keys = sortedUniqueKeys(linkKeys);
  if (keys.length === 0) return null;
  const holder = await findLinkHolder(db, null, keys, "listings_only");
  return holder?.id ?? null;
};

const UNIQUE_VIOLATION = "23505";
const LINK_INDEX_NAMES = [
  "competitions_repost_original_post_url_key_unique_idx",
  "competitions_repost_registration_url_key_unique_idx",
];

/** True when the database refused a write because another repost already holds the link. */
export const isRepostLinkUniqueViolation = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) return false;
  const {
    code,
    constraint,
    constraint_name: constraintName,
    detail,
    cause,
  } = error as {
    code?: string;
    constraint?: string;
    constraint_name?: string;
    detail?: string;
    cause?: unknown;
  };
  if (code === UNIQUE_VIOLATION) {
    // postgres-js does not always fill the constraint name of a unique index, so the detail
    // line, which names the key column, is read as well.
    const name = constraint ?? constraintName ?? "";
    const detailText = detail ?? "";
    return (
      LINK_INDEX_NAMES.includes(name) ||
      detailText.includes("(original_post_url_key)") ||
      detailText.includes("(registration_url_key)")
    );
  }
  return cause !== undefined && isRepostLinkUniqueViolation(cause);
};

export const repostLinkExistsError = (): RepostError =>
  new RepostError("repost_link_exists", 409, "Lomba ini sudah ada di Lombakita.");
