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

type ProposalOptions = { areSourceFieldsLocked?: boolean };

const isLockedSourceField = (field: string): boolean =>
  SOURCE_FIELDS_LOCKED_BY_CLAIM.includes(field);

/**
 * The form values a reading proposes. A field the proposal does not hold is left out, and so are
 * the source fields while a claim locks them.
 */
export const proposalToFormValues = (
  proposal: RepostInput,
  { areSourceFieldsLocked = false }: ProposalOptions = {},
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
    proposed.categories = proposal.categories.map((category) => toRepostCabangValues(category));
  }
  return proposed;
};

const hasNoGuidebookFile = (cabang: RepostCabangValues): boolean => cabang.guidebookFile === null;

/**
 * The proposed cabang with the guidebook files of the form, because a reading proposes none and a
 * save deletes a file no cabang names. A file goes to the cabang of the same name, else to the one
 * at the same position, else to the first one without a file.
 */
export const withGuidebookFilesKept = (
  proposed: RepostCabangValues[],
  current: RepostCabangValues[],
): RepostCabangValues[] => {
  const kept = [...proposed];
  const giveFile = (at: number, file: RepostGuidebookFileValues) => {
    kept[at] = { ...kept[at]!, guidebookFile: file };
  };
  // Every match by name is placed first, so a match by position never takes a named cabang's place.
  const unplaced: { position: number; file: RepostGuidebookFileValues }[] = [];
  current.forEach(({ title, guidebookFile }, position) => {
    if (guidebookFile === null) return;
    const namedAt = kept.findIndex(
      (cabang) => hasNoGuidebookFile(cabang) && cabangNameMatchesTitle(cabang.title, title),
    );
    if (title.trim() === "" || namedAt === -1) unplaced.push({ position, file: guidebookFile });
    else giveFile(namedAt, guidebookFile);
  });
  for (const { position, file } of unplaced) {
    const samePosition = kept[position];
    const isFree = samePosition !== undefined && hasNoGuidebookFile(samePosition);
    const at = isFree ? position : kept.findIndex(hasNoGuidebookFile);
    if (at !== -1) giveFile(at, file);
  }
  return kept;
};
