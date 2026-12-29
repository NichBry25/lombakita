import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-link-guard");

import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { categoryFieldKey } from "@/lib/reposts/repost-field-labels";
import type { Database } from "@/server/db/client";
import { competitionCategories, competitions, institutions } from "@/server/db/schema";
import { RepostError, type RepostLinkRemovalReason } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";
import { isPersonLink } from "@/server/reposts/repost-person-link";
import { hasOpenWholeListingRequest } from "@/server/reposts/repost-takedown-kind";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

const LINK_LOCK_NAMESPACE = "repost_link:";

/**
 * Which reposts count as holding a link. "reserving" is every repost that is not a draft, so live
 * listings and takedowns that still block. "removed" is the taken-down part of those.
 * "listings_only" is every published repost.
 */
type LinkHolderPopulation = "reserving" | "removed" | "listings_only";

/** One cabang as the link check reads it, in position order. */
export type CabangLink = { title: string; linkKey: string | null };

/** A staff write is told the address of the listing that holds its link, whichever link matched. */
export type LinkCheckOptions = { isStaffWrite?: boolean };

// Two lomba can share one person or profile, so the key of a person link marks no duplicate.
const lombaLinkKey = (key: string | null): string | null =>
  key === null || isPersonLink(key) ? null : key;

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

const heldCabang = alias(competitionCategories, "held_cabang");

// A cabang key counts only while the repost's values stand on its cabang. The outer row is written
// out, so no column of the same name binds to the cabang table.
const holdsAnyCabangKey = (keys: readonly string[]) =>
  and(
    isNotNull(competitions.cabangFieldsMovedAt),
    sql`EXISTS (
      SELECT 1 FROM ${competitionCategories} AS ${heldCabang}
      WHERE ${heldCabang.competitionId} = competitions.id
        AND ${inArray(heldCabang.registrationUrlKey, [...keys])}
    )`,
  );

const holdsAnySignUpKey = (keys: readonly string[]) => {
  const lombaKeys = keys.filter((key) => !isPersonLink(key));
  return or(inArray(competitions.registrationUrlKey, lombaKeys), holdsAnyCabangKey(lombaKeys));
};

const holdsAnyKey = (keys: readonly string[]) =>
  or(inArray(competitions.originalPostUrlKey, [...keys]), holdsAnySignUpKey(keys));

const holderPopulationFilter = (population: LinkHolderPopulation) => {
  if (population === "listings_only") return eq(competitions.status, "published");
  const isNotDraft = ne(competitions.status, "draft");
  if (population === "reserving") return isNotDraft;
  return and(isNotDraft, isNotNull(competitions.takenDownAt));
};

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

const holdsSignUpLink = async (
  tx: TransactionClient,
  competitionId: string,
  keys: readonly string[],
): Promise<boolean> => {
  const [match] = await tx
    .select({ id: competitions.id })
    .from(competitions)
    .where(and(eq(competitions.id, competitionId), holdsAnySignUpKey(keys)));
  return match !== undefined;
};

const refusalForHolder = async (
  tx: TransactionClient,
  holder: LinkHolder,
  writeKeys: readonly string[],
  { isStaffWrite = false }: LinkCheckOptions,
): Promise<RepostError> => {
  if (holder.takenDownAt !== null) {
    const reason = await removalReasonOf(tx, holder);
    return new RepostError("repost_link_removed", 409, REMOVED_LINK_MESSAGES[reason], { reason });
  }
  // The source post link of a repost is not public, so a poster whose write matched no sign-up link
  // of the listing is not told which listing it is. Staff see that link anyway.
  const isNamed =
    holder.status === "published" &&
    (isStaffWrite || (await holdsSignUpLink(tx, holder.id, writeKeys)));
  return new RepostError("repost_link_exists", 409, "Lomba ini sudah ada di Lombakita.", {
    ...(isNamed ? { listingPath: `/competitions/${holder.institutionSlug}/${holder.slug}` } : {}),
  });
};

const assertNoRepostHoldsAnyKey = async (
  tx: TransactionClient,
  competitionId: string,
  keys: readonly string[],
  writeKeys: readonly string[],
  options: LinkCheckOptions,
): Promise<void> => {
  if (keys.length === 0) return;
  const holder = await findLinkHolder(tx, competitionId, keys, "reserving");
  if (holder) throw await refusalForHolder(tx, holder, writeKeys, options);
};

const cabangNameOf = (title: string, position: number): string =>
  title.trim() === "" ? `Cabang ${position + 1}` : `Cabang "${title}"`;

const assertNoCabangLinkWasRemoved = async (
  tx: TransactionClient,
  competitionId: string,
  cabang: readonly CabangLink[],
): Promise<void> => {
  for (const [position, { title, linkKey }] of cabang.entries()) {
    if (linkKey === null) continue;
    const holder = await findLinkHolder(tx, competitionId, [linkKey], "removed");
    if (!holder) continue;
    const reason = await removalReasonOf(tx, holder);
    const message = `${cabangNameOf(title, position)}: ${REMOVED_LINK_MESSAGES[reason]}`;
    throw new RepostError("repost_link_removed", 409, message, {
      fields: [categoryFieldKey(position, "registrationUrl")],
      reason,
    });
  }
};

// A repost is a duplicate through its cabang only when every one of them is already listed. One
// cabang with no link, or with a link nobody holds, makes it new.
const assertSomeCabangIsNotListed = async (
  tx: TransactionClient,
  competitionId: string,
  cabang: readonly CabangLink[],
  writeKeys: readonly string[],
  options: LinkCheckOptions,
): Promise<void> => {
  let firstHolder: LinkHolder | undefined;
  for (const { linkKey } of cabang) {
    if (linkKey === null) return;
    const holder = await findLinkHolder(tx, competitionId, [linkKey], "reserving");
    if (!holder) return;
    firstHolder ??= holder;
  }
  if (firstHolder) throw await refusalForHolder(tx, firstHolder, writeKeys, options);
};

/**
 * Takes the locks of every given key and refuses when another repost holds any of `linkKeys`, when
 * a removed repost holds the key of any cabang, or when live reposts hold the key of every cabang.
 * A cabang whose link is a person link is read as one without a link.
 * It runs inside the transaction of the write it guards, so the write sees the committed answer of
 * every writer that held the lock before it.
 */
export const assertRepostLinksFree = async (
  tx: TransactionClient,
  competitionId: string,
  linkKeys: readonly (string | null)[],
  cabang: readonly CabangLink[] = [],
  options: LinkCheckOptions = {},
): Promise<void> => {
  const lombaCabang = cabang.map(({ title, linkKey }) => ({
    title,
    linkKey: lombaLinkKey(linkKey),
  }));
  const cabangKeys = lombaCabang.map((entry) => entry.linkKey);
  const writeKeys = sortedUniqueKeys([...linkKeys, ...cabangKeys]);
  await lockLinkKeys(tx, writeKeys);
  const askedKeys = sortedUniqueKeys(linkKeys);
  await assertNoRepostHoldsAnyKey(tx, competitionId, askedKeys, writeKeys, options);
  await assertNoCabangLinkWasRemoved(tx, competitionId, lombaCabang);
  await assertSomeCabangIsNotListed(tx, competitionId, lombaCabang, writeKeys, options);
};

/** The title and link key of each stored cabang of one repost, in position order. */
export const loadStoredCabangLinks = async (
  tx: TransactionClient,
  competitionId: string,
): Promise<CabangLink[]> =>
  tx
    .select({
      title: competitionCategories.title,
      linkKey: competitionCategories.registrationUrlKey,
    })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(competitionCategories.position));

/**
 * Checks every link a stored repost holds: the keys of its row, and the keys of its cabang while
 * its values stand there.
 */
export const assertStoredRepostLinksFree = async (
  tx: TransactionClient,
  repost: RepostRow,
  options: LinkCheckOptions = {},
): Promise<void> => {
  const cabang =
    repost.cabangFieldsMovedAt === null ? [] : await loadStoredCabangLinks(tx, repost.id);
  const rowKeys = [repost.originalPostUrlKey, lombaLinkKey(repost.registrationUrlKey)];
  await assertRepostLinksFree(tx, repost.id, rowKeys, cabang, options);
};

/**
 * The id of the live listing that holds any of the given link keys, or null. A repost that is not
 * published is not named, though its link still blocks a save. It takes no lock and writes nothing.
 */
export const findRepostLinkHolderId = async (
  db: Database,
  linkKeys: readonly (string | null)[],
): Promise<string | null> => {
  const lombaKeys = linkKeys.map(lombaLinkKey);
  const keys = sortedUniqueKeys(lombaKeys);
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
