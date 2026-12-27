import {
  textOrEmpty,
  toContactValues,
  toRepostCabangValues,
} from "@/components/reposts/repost-form-initial-values";
import type {
  RepostCabangValues,
  RepostFormValues,
  RepostGuidebookFileValues,
} from "@/components/reposts/repost-form-values";
import { cabangNameMatchesTitle } from "@/lib/reposts/repost-cabang-name";
import { MAX_REPOST_CATEGORIES } from "@/lib/reposts/repost-limits";
import { SOURCE_FIELDS_LOCKED_BY_CLAIM } from "@/lib/reposts/repost-source-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";

const TEXT_FIELDS = [
  "title",
  "organizerDisplayName",
  "organizerWebsiteUrl",
  "originalPostUrl",
  "sourcePlatform",
  "sourcePlatformOther",
  "sourceAccount",
  "sourceTakenOn",
] as const satisfies readonly (keyof RepostFormValues & keyof RepostInput)[];

type ProposalOptions = {
  areSourceFieldsLocked?: boolean;
  // The guidebook files of the form, among which a proposed cabang's named file is looked up.
  guidebookFiles?: RepostGuidebookFileValues[];
};

const isLockedSourceField = (field: string): boolean =>
  SOURCE_FIELDS_LOCKED_BY_CLAIM.includes(field);

/**
 * The form values a reading proposes. A field the proposal does not hold is left out, and so are
 * the source fields while a claim locks them.
 */
export const proposalToFormValues = (
  proposal: RepostInput,
  { areSourceFieldsLocked = false, guidebookFiles = [] }: ProposalOptions = {},
): Partial<RepostFormValues> => {
  const proposed: Partial<RepostFormValues> = {};
  for (const field of TEXT_FIELDS) {
    if (areSourceFieldsLocked && isLockedSourceField(field)) continue;
    const text = textOrEmpty(proposal[field] ?? null);
    if (text !== "") proposed[field] = text;
  }
  if (proposal.contacts && proposal.contacts.length > 0) {
    proposed.contacts = proposal.contacts.map(toContactValues);
  }
  if (proposal.categories && proposal.categories.length > 0) {
    proposed.categories = proposal.categories.map((category) => {
      const namedFile = guidebookFiles.find((file) => file.id === category.guidebookFileId);
      return toRepostCabangValues(category, namedFile ?? null);
    });
  }
  return proposed;
};

const hasNoGuidebookFile = (cabang: RepostCabangValues): boolean => cabang.guidebookFile === null;

/**
 * The proposed cabang with the guidebook files of the form, because a save deletes a file no cabang
 * names. A file of the form goes to the proposed cabang with the name of the cabang that holds it.
 * Each other file goes to the proposed cabang the reading named for it, and the file of a form's
 * only cabang to the first one without a file. A file that has no place keeps its own cabang, after
 * the proposed ones. Only a list that is full gives such a file to the first proposed cabang without
 * one.
 */
export const withGuidebookFilesKept = (
  proposed: RepostCabangValues[],
  current: RepostCabangValues[],
): RepostCabangValues[] => {
  const kept: RepostCabangValues[] = proposed.map((cabang) => ({
    ...cabang,
    guidebookFile: null,
  }));
  const giveFile = (at: number, file: RepostGuidebookFileValues) => {
    kept[at] = { ...kept[at]!, guidebookFile: file };
  };

  // Every match by name is placed first, so no other file takes a named cabang's place.
  const unmatched: RepostCabangValues[] = [];
  for (const cabang of current) {
    const { title, guidebookFile } = cabang;
    if (guidebookFile === null) continue;
    const sameNameAt = kept.findIndex(
      (entry) => hasNoGuidebookFile(entry) && cabangNameMatchesTitle(entry.title, title),
    );
    if (title.trim() === "" || sameNameAt === -1) unmatched.push(cabang);
    else giveFile(sameNameAt, guidebookFile);
  }

  const unplaced: RepostCabangValues[] = [];
  for (const cabang of unmatched) {
    const file = cabang.guidebookFile!;
    const namedAt = kept.findIndex(
      (entry, at) => hasNoGuidebookFile(entry) && proposed[at]?.guidebookFile?.id === file.id,
    );
    if (namedAt === -1) unplaced.push(cabang);
    else giveFile(namedAt, file);
  }

  for (const cabang of unplaced) {
    const firstFreeAt = kept.findIndex(hasNoGuidebookFile);
    const isOnlyCabang = current.length === 1 && firstFreeAt !== -1;
    const hasRoom = kept.length < MAX_REPOST_CATEGORIES;
    if (!isOnlyCabang && hasRoom) kept.push(cabang);
    else giveFile(firstFreeAt, cabang.guidebookFile!);
  }
  return kept;
};
