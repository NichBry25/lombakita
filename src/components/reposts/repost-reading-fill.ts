import {
  textOrEmpty,
  toCategoryValues,
  toContactValues,
} from "@/components/reposts/repost-form-initial-values";
import type { RepostFormValues } from "@/components/reposts/repost-form-values";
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
  "registrationUrl",
  "guidebookUrl",
  "registrationStartDate",
  "eventStartDate",
  "eventEndDate",
  "resultAnnouncementDate",
  "location",
  "locationCity",
  "description",
] as const satisfies readonly (keyof RepostFormValues & keyof RepostInput)[];

/** The form values a reading proposes. A field the proposal does not hold is left out. */
export const proposalToFormValues = (proposal: RepostInput): Partial<RepostFormValues> => {
  const proposed: Partial<RepostFormValues> = {};
  for (const field of TEXT_FIELDS) {
    const text = textOrEmpty(proposal[field] ?? null);
    if (text !== "") proposed[field] = text;
  }
  if (proposal.contacts && proposal.contacts.length > 0) {
    proposed.contacts = proposal.contacts.map(toContactValues);
  }
  if (proposal.categories && proposal.categories.length > 0) {
    proposed.categories = proposal.categories.map(toCategoryValues);
  }
  return proposed;
};
