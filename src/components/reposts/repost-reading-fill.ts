import {
  textOrEmpty,
  toContactValues,
  toRepostCabangValues,
} from "@/components/reposts/repost-form-initial-values";
import {
  newGuidebookKey,
  type RepostCabangValues,
  type RepostFormValues,
  type RepostGuidebookFileValues,
  type RepostGuidebookValues,
  type RepostStageValues,
  toRepostStageValues,
} from "@/components/reposts/repost-form-values";
import { isUnnamedGuidebook } from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_GUIDEBOOKS, MAX_REPOST_STAGES } from "@/lib/reposts/repost-limits";
import { SOURCE_FIELDS_LOCKED_BY_CLAIM } from "@/lib/reposts/repost-source-fields";
import { normalizeSearchText } from "@/lib/text/search-match";
import type { RepostInput } from "@/server/reposts/repost-fields";
import { repostLinkKey } from "@/server/reposts/repost-link-key";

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
  // The files of the list that was sent to be read. A proposed entry names its file by id.
  guidebookFiles?: RepostGuidebookFileValues[];
};

const isLockedSourceField = (field: string): boolean =>
  SOURCE_FIELDS_LOCKED_BY_CLAIM.includes(field);

const toGuidebookValues = (
  guidebooks: NonNullable<RepostInput["guidebooks"]>,
  files: RepostGuidebookFileValues[],
): RepostGuidebookValues[] =>
  guidebooks.flatMap(({ name, url, fileId }) => {
    const file = files.find((candidate) => candidate.id === fileId) ?? null;
    if (fileId !== null && file === null) return [];
    return [{ key: newGuidebookKey(), name, url: url ?? "", file }];
  });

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
    proposed.categories = proposal.categories.map(toRepostCabangValues);
  }
  if (proposal.stages && proposal.stages.length > 0) {
    proposed.stages = proposal.stages.map(toRepostStageValues);
  }
  const guidebooks = toGuidebookValues(proposal.guidebooks ?? [], guidebookFiles);
  if (guidebooks.length > 0) proposed.guidebooks = guidebooks;
  return proposed;
};

// A stage of one day may hold its first day again as its last.
const stageIdentityOf = ({ title, startDate, endDate }: RepostStageValues): string => {
  const lastDay = endDate === startDate ? "" : endDate;
  return JSON.stringify([normalizeSearchText(title), startDate, lastDay]);
};

const byFirstDay = (one: RepostStageValues, other: RepostStageValues): number =>
  one.startDate.localeCompare(other.startDate);

/**
 * The proposed stages that no row of the list matches by name and days, in the order of their first
 * day.
 */
export const newStagesOf = (
  current: RepostStageValues[],
  proposed: RepostStageValues[],
): RepostStageValues[] => {
  const held = new Set(current.map(stageIdentityOf));
  return proposed.filter((stage) => !held.has(stageIdentityOf(stage))).sort(byFirstDay);
};

/** The list with the new stages behind it, up to the limit, so that the rows it holds stay. */
export const withProposedStages = (
  current: RepostStageValues[],
  proposed: RepostStageValues[],
): RepostStageValues[] =>
  [...current, ...newStagesOf(current, proposed)].slice(0, MAX_REPOST_STAGES);

const guidebookIdentityOf = ({ url, file }: RepostGuidebookValues): string => {
  if (file !== null) return `file:${file.id}`;
  const trimmedUrl = url.trim();
  return repostLinkKey(trimmedUrl) ?? trimmedUrl;
};

const withProposedName = (
  entry: RepostGuidebookValues,
  proposed: RepostGuidebookValues[],
): RepostGuidebookValues => {
  if (!isUnnamedGuidebook(entry.name)) return entry;
  const identity = guidebookIdentityOf(entry);
  const named = proposed.find(
    (candidate) =>
      guidebookIdentityOf(candidate) === identity && !isUnnamedGuidebook(candidate.name),
  );
  return named === undefined ? entry : { ...entry, name: named.name };
};

const missingLinksOf = (
  current: RepostGuidebookValues[],
  proposed: RepostGuidebookValues[],
): RepostGuidebookValues[] => {
  const held = new Set(current.map(guidebookIdentityOf));
  return proposed.filter(
    (guidebook) => guidebook.file === null && !held.has(guidebookIdentityOf(guidebook)),
  );
};

const addedLinksOf = (
  current: RepostGuidebookValues[],
  proposed: RepostGuidebookValues[],
): RepostGuidebookValues[] => {
  const room = Math.max(MAX_REPOST_GUIDEBOOKS - current.length, 0);
  return missingLinksOf(current, proposed).slice(0, room);
};

/** The entries that get a proposed name, as they would read, then the links Pakai would add. */
export const guidebookChangesOf = (
  current: RepostGuidebookValues[],
  proposed: RepostGuidebookValues[],
): RepostGuidebookValues[] => {
  const renamed = current
    .map((entry) => withProposedName(entry, proposed))
    .filter((entry, position) => entry.name !== current[position]?.name);
  return [...renamed, ...addedLinksOf(current, proposed)];
};

/**
 * The form's list with what a reading proposes. No entry is removed and no typed name is changed,
 * and a missing link is added only while the list has room.
 */
export const withProposedGuidebooks = (
  current: RepostGuidebookValues[],
  proposed: RepostGuidebookValues[],
): RepostGuidebookValues[] => {
  const named = current.map((entry) => withProposedName(entry, proposed));
  return [...named, ...addedLinksOf(current, proposed)];
};

const comparableNameOf = ({ title }: RepostCabangValues): string => title.trim().toLowerCase();

// Cabang of one name stand for each other in their order: the first proposed for the first in the
// form, the second for the second. A cabang without a name has the same name as no other.
const cabangOfSameName = (
  cabang: RepostCabangValues,
  proposed: RepostCabangValues[],
  current: RepostCabangValues[],
): RepostCabangValues | undefined => {
  const name = comparableNameOf(cabang);
  if (name === "") return undefined;
  const hasSameName = (other: RepostCabangValues): boolean => comparableNameOf(other) === name;
  const turn = proposed.filter(hasSameName).indexOf(cabang);
  return current.filter(hasSameName)[turn];
};

// The form's cabang a proposed one stands for: the one of the same name, or the only one when the
// form and the proposal hold one cabang each.
const formCabangOf = (
  cabang: RepostCabangValues,
  proposed: RepostCabangValues[],
  current: RepostCabangValues[],
): RepostCabangValues | undefined => {
  const holdsOneEach = proposed.length === 1 && current.length === 1;
  return holdsOneEach ? current[0] : cabangOfSameName(cabang, proposed, current);
};

/** A proposed cabang with no text on how to register keeps the one of its cabang in the form. */
export const withRegistrationInstructionsKept = (
  proposed: RepostCabangValues[],
  current: RepostCabangValues[],
): RepostCabangValues[] =>
  proposed.map((cabang) => {
    if (cabang.registrationInstructions !== "") return cabang;
    const source = formCabangOf(cabang, proposed, current);
    return { ...cabang, registrationInstructions: source?.registrationInstructions ?? "" };
  });

/** A proposed cabang with no event dates keeps those of its cabang in the form. */
export const withEventDatesKept = (
  proposed: RepostCabangValues[],
  current: RepostCabangValues[],
): RepostCabangValues[] =>
  proposed.map((cabang) => {
    if (cabang.eventStartDate !== "" || cabang.eventEndDate !== "") return cabang;
    const source = formCabangOf(cabang, proposed, current);
    if (source === undefined) return cabang;
    const { eventStartDate, eventEndDate } = source;
    return { ...cabang, eventStartDate, eventEndDate };
  });
