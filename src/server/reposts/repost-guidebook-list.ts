// No server-only guard: the request reader of the repost form loads this module, and page tests run
// that reader in a browser environment.
import { and, asc, eq, ne } from "drizzle-orm";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import {
  guidebookFieldKey,
  REPOST_GUIDEBOOK_FIELD_LABELS,
  UNNAMED_GUIDEBOOK,
} from "@/lib/reposts/repost-field-labels";
import {
  MAX_REPOST_GUIDEBOOK_NAME_LENGTH,
  MAX_REPOST_GUIDEBOOKS,
} from "@/lib/reposts/repost-limits";
import {
  isRefusedGuidebookName,
  withoutUnseenNameCharacters,
} from "@/lib/reposts/repost-prize-text";
import type { Database } from "@/server/db/client";
import { competitionCategories, competitions, repostGuidebooks } from "@/server/db/schema";
import {
  isBody,
  readLink,
  readText,
  type Body,
  type FieldRef,
} from "@/server/reposts/repost-body-readers";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import { repostLinkKey } from "@/server/reposts/repost-link-key";

export type RepostGuidebookInput = { name: string; url: string | null; fileId: string | null };

/** What a cabang holds of the guidebooks written before the list, with the title that names it. */
export type OldGuidebookHolder = {
  title: string;
  guidebookUrl: string | null;
  guidebookFileId: string | null;
};

const SENTENCES = REPOST_VALUE_WORDS.id;
const MAX_FILE_ID_LENGTH = 200;

const guidebookRef = (
  position: number,
  field: keyof typeof REPOST_GUIDEBOOK_FIELD_LABELS,
): FieldRef => ({
  key: guidebookFieldKey(position, field),
  label: REPOST_GUIDEBOOK_FIELD_LABELS[field],
});

const targetFieldOf = ({ url }: Pick<RepostGuidebookInput, "url">): "url" | "fileId" =>
  url === null ? "fileId" : "url";

/** The value two entries share when they are the same guidebook: the same file, or the same link key. */
export const guidebookIdentityOf = ({
  url,
  fileId,
}: Pick<RepostGuidebookInput, "url" | "fileId">): string =>
  url === null ? `file:${fileId}` : `link:${repostLinkKey(url) ?? url}`;

/** Refuses a typed guidebook name that isRefusedGuidebookName refuses. */
export const assertGuidebookNameHoldsNoLink = (name: string, fieldKey: string): void => {
  if (!isRefusedGuidebookName(name)) return;
  throw invalidRepostValue(fieldKey, SENTENCES.fixed.guidebook_name_link, {
    reason: "guidebook_name_link",
  });
};

/** The name a request gives a guidebook, without the characters nobody sees. Null when none is left. */
export const readVisibleGuidebookName = (raw: Body, ref: FieldRef): string | null => {
  const writtenName = readText(raw, "name", ref, MAX_REPOST_GUIDEBOOK_NAME_LENGTH);
  if (writtenName === null) return null;
  const visibleName = withoutUnseenNameCharacters(writtenName);
  return visibleName === "" ? null : visibleName;
};

const readGuidebook = (raw: unknown, position: number): RepostGuidebookInput => {
  const urlRef = guidebookRef(position, "url");
  if (!isBody(raw)) throw invalidRepostValue(urlRef.key, "Dokumen lomba tidak valid.");
  const name = readVisibleGuidebookName(raw, guidebookRef(position, "name"));
  const url = readLink(raw, "url", urlRef);
  const fileId = readText(raw, "fileId", guidebookRef(position, "fileId"), MAX_FILE_ID_LENGTH);
  if ((url === null) === (fileId === null)) {
    throw invalidRepostValue(urlRef.key, SENTENCES.fixed.guidebook_link_or_file, {
      reason: "guidebook_link_or_file",
    });
  }
  return { name: name ?? UNNAMED_GUIDEBOOK, url, fileId };
};

const assertNoRepeatedGuidebook = (guidebooks: readonly RepostGuidebookInput[]): void => {
  const seen = new Set<string>();
  guidebooks.forEach((guidebook, position) => {
    const identity = guidebookIdentityOf(guidebook);
    if (seen.has(identity)) {
      const field = guidebookFieldKey(position, targetFieldOf(guidebook));
      throw invalidRepostValue(field, SENTENCES.fixed.guidebook_repeated, {
        reason: "guidebook_repeated",
      });
    }
    seen.add(identity);
  });
};

/** The guidebook list of a request, each entry a link or a file. */
export const readRepostGuidebooks = (raw: unknown): RepostGuidebookInput[] => {
  if (!Array.isArray(raw)) {
    throw invalidRepostValue("guidebooks", "Daftar dokumen lomba tidak valid.");
  }
  const guidebooks = raw.map(readGuidebook);
  assertNoRepeatedGuidebook(guidebooks);
  return guidebooks;
};

const tooManyGuidebooksError = (): RepostError => {
  const sentence = SENTENCES.limited.too_many_guidebooks("guidebooks", MAX_REPOST_GUIDEBOOKS);
  return invalidRepostValue("guidebooks", sentence, {
    reason: "too_many_guidebooks",
    limit: MAX_REPOST_GUIDEBOOKS,
  });
};

// Old values can make a stored list longer than the limit, and such a list must still save.
export const assertGuidebookListWithinLimit = (
  sent: readonly RepostGuidebookInput[],
  stored: readonly RepostGuidebookInput[],
): void => {
  if (sent.length <= MAX_REPOST_GUIDEBOOKS || sent.length <= stored.length) return;
  throw tooManyGuidebooksError();
};

// A name the repost holds already is never refused, so a stored name the rule refuses still saves.
export const assertNewGuidebookNamesHoldNoLink = (
  sent: readonly RepostGuidebookInput[],
  stored: readonly RepostGuidebookInput[],
): void => {
  // A sent name has lost its unseen characters, so a stored one is compared without them too.
  const storedNames = new Set(stored.map(({ name }) => withoutUnseenNameCharacters(name)));
  sent.forEach(({ name }, position) => {
    if (storedNames.has(name)) return;
    assertGuidebookNameHoldsNoLink(name, guidebookFieldKey(position, "name"));
  });
};

/** The text cut to the length of a guidebook name, never between the halves of one character. */
export const cutToNameLength = (text: string): string => {
  const head = text.slice(0, MAX_REPOST_GUIDEBOOK_NAME_LENGTH);
  const endsInHalfCharacter = /[\uD800-\uDBFF]$/.test(head);
  const whole = endsInHalfCharacter ? head.slice(0, -1) : head;
  return whole.trimEnd();
};

const cabangNameOf = (title: string, position: number): string =>
  title.trim() === "" ? `Cabang ${position + 1}` : title;

const nameOfOldGuidebook = (
  holders: readonly number[],
  cabang: readonly OldGuidebookHolder[],
): string => {
  if (holders.length === cabang.length) return UNNAMED_GUIDEBOOK;
  const names = holders.map((position) => cabangNameOf(cabang[position]?.title ?? "", position));
  return cutToNameLength(names.join(", "));
};

type OldGuidebook = { url: string | null; fileId: string | null; holders: number[] };

// Each old link or file once, in cabang order, with the positions of the cabang that hold it.
const oldGuidebooksOfCabang = (
  cabang: readonly OldGuidebookHolder[],
): Map<string, OldGuidebook> => {
  const byIdentity = new Map<string, OldGuidebook>();
  cabang.forEach(({ guidebookUrl, guidebookFileId }, position) => {
    const link = guidebookUrl === null ? [] : [{ url: guidebookUrl, fileId: null }];
    const file = guidebookFileId === null ? [] : [{ url: null, fileId: guidebookFileId }];
    for (const value of [...link, ...file]) {
      const identity = guidebookIdentityOf(value);
      const found = byIdentity.get(identity);
      if (found) found.holders.push(position);
      else byIdentity.set(identity, { ...value, holders: [position] });
    }
  });
  return byIdentity;
};

/**
 * The listed guidebooks, then every old value that is not among them. `rowUrl` is the guidebook
 * link of the repost row while the values stand there, and null otherwise.
 */
export const withOldGuidebooks = (
  listed: readonly RepostGuidebookInput[],
  cabang: readonly OldGuidebookHolder[],
  rowUrl: string | null,
): RepostGuidebookInput[] => {
  const listedIdentities = new Set(listed.map(guidebookIdentityOf));
  const unlisted = [...oldGuidebooksOfCabang(cabang)]
    .filter(([identity]) => !listedIdentities.has(identity))
    .map(([, { url, fileId, holders }]) => ({
      name: nameOfOldGuidebook(holders, cabang),
      url,
      fileId,
    }));
  const rowGuidebook = { name: UNNAMED_GUIDEBOOK, url: rowUrl, fileId: null };
  const addsRowGuidebook =
    rowUrl !== null && !listedIdentities.has(guidebookIdentityOf(rowGuidebook));
  return [...listed, ...unlisted, ...(addsRowGuidebook ? [rowGuidebook] : [])];
};

/** The guidebooks of one repost in display order, the old values of its cabang and row included. */
export const loadRepostGuidebooks = async (
  db: Pick<Database, "select">,
  competitionId: string,
): Promise<RepostGuidebookInput[]> => {
  const [repost] = await db
    .select({
      cabangFieldsMovedAt: competitions.cabangFieldsMovedAt,
      guidebookUrl: competitions.guidebookUrl,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);
  if (!repost) return [];
  const listed = await db
    .select({
      name: repostGuidebooks.name,
      url: repostGuidebooks.url,
      fileId: repostGuidebooks.fileId,
    })
    .from(repostGuidebooks)
    .where(eq(repostGuidebooks.competitionId, competitionId))
    .orderBy(asc(repostGuidebooks.position));
  const cabang = await db
    .select({
      title: competitionCategories.title,
      guidebookUrl: competitionCategories.guidebookUrl,
      guidebookFileId: competitionCategories.guidebookFileId,
    })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(competitionCategories.position));
  const rowUrl = repost.cabangFieldsMovedAt === null ? repost.guidebookUrl : null;
  return withOldGuidebooks(listed, cabang, rowUrl);
};

/**
 * Replaces the guidebook list of one repost and empties the old guidebook values of its cabang and
 * its row, so a guidebook that left the list does not come back from them. The caller holds the
 * competition row lock.
 */
export const writeRepostGuidebooks = async (
  tx: Pick<Database, "insert" | "update" | "delete">,
  competitionId: string,
  guidebooks: readonly RepostGuidebookInput[],
): Promise<void> => {
  await tx.delete(repostGuidebooks).where(eq(repostGuidebooks.competitionId, competitionId));
  if (guidebooks.length > 0) {
    await tx
      .insert(repostGuidebooks)
      .values(guidebooks.map((guidebook, position) => ({ competitionId, position, ...guidebook })));
  }
  await tx
    .update(competitionCategories)
    .set({ guidebookUrl: null, guidebookFileId: null })
    .where(eq(competitionCategories.competitionId, competitionId));
  await tx
    .update(competitions)
    .set({ guidebookUrl: null })
    .where(and(eq(competitions.id, competitionId), ne(competitions.channel, "hosted")));
};
