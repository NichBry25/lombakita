import {
  textOrEmpty,
  toContactValues,
  toRepostCabangValues,
} from "@/components/reposts/repost-form-initial-values";
import type { RepostCabangValues, RepostFormValues } from "@/components/reposts/repost-form-values";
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
};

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
    proposed.categories = proposal.categories.map(toRepostCabangValues);
  }
  return proposed;
};

/** A proposed cabang with no text on how to register keeps the one the form holds at its place. */
export const withRegistrationInstructionsKept = (
  proposed: RepostCabangValues[],
  current: RepostCabangValues[],
): RepostCabangValues[] =>
  proposed.map((cabang, position) => {
    if (cabang.registrationInstructions !== "") return cabang;
    const registrationInstructions = current[position]?.registrationInstructions ?? "";
    return { ...cabang, registrationInstructions };
  });
