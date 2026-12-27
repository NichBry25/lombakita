import {
  newCategoryKey,
  type RepostCabangValues,
  type RepostCategoryValues,
  type RepostContactValues,
  type RepostGuidebookFileValues,
} from "@/components/reposts/repost-form-values";
import { cabangNameMatchesTitle } from "@/lib/reposts/repost-cabang-name";
import type {
  RepostCabangInput,
  RepostCategoryInput,
} from "@/server/reposts/repost-category-fields";
import type { RepostContactInput } from "@/server/reposts/repost-fields";

export const textOrEmpty = (value: string | null): string => value ?? "";

const numberOrEmpty = (value: number | string | null): string =>
  value === null ? "" : String(Number(value));

export const toContactValues = (contact: RepostContactInput): RepostContactValues => ({
  name: contact.name,
  phone: textOrEmpty(contact.phone),
  roleLabel: textOrEmpty(contact.roleLabel),
});

export const toCategoryValues = (category: RepostCategoryInput): RepostCategoryValues => ({
  key: newCategoryKey(),
  title: category.title,
  titleEdited: true,
  registrationEndDate: category.registrationEnd?.date ?? "",
  registrationEndTime: category.registrationEnd?.time ?? "",
  submissionDate: category.submissionDeadline?.date ?? "",
  submissionTime: category.submissionDeadline?.time ?? "",
  audience: category.audience,
  mode: textOrEmpty(category.mode),
  minTeamSize: numberOrEmpty(category.minTeamSize),
  maxTeamSize: numberOrEmpty(category.maxTeamSize),
  feeState: textOrEmpty(category.feeState),
  feeBasis: textOrEmpty(category.feeBasis),
  // The last price always holds until registration closes, whatever end date it was stored with.
  feeWaves: category.feeWaves.map((wave, index) => ({
    amount: numberOrEmpty(wave.amount),
    endsOn: textOrEmpty(wave.endsOn),
    untilClose: index === category.feeWaves.length - 1,
  })),
  prizeTotalAmount: numberOrEmpty(category.prizeTotalAmount),
  prizeFirstAmount: numberOrEmpty(category.prizeFirstAmount),
  topics: category.topics,
  description: textOrEmpty(category.description),
});

// The two rupiah amounts are left empty, because the repost form neither shows nor sends them.
export const toRepostCabangValues = (
  category: RepostCabangInput,
  guidebookFile: RepostGuidebookFileValues | null = null,
): RepostCabangValues => ({
  ...toCategoryValues(category),
  prizeTotalAmount: "",
  prizeFirstAmount: "",
  audienceNotStated: category.audienceNotStated,
  registrationUrl: category.registrationUrl ?? "",
  guidebookUrl: category.guidebookUrl ?? "",
  registrationStartDate: category.registrationStartDate ?? "",
  eventStartDate: category.eventStartDate ?? "",
  eventEndDate: category.eventEndDate ?? "",
  resultAnnouncementDate: category.resultAnnouncementDate ?? "",
  location: category.location ?? "",
  locationCity: category.locationCity ?? "",
  prizes: (category.prizes ?? []).map(({ title, description }) => ({ title, description })),
  guidebookFile,
});

/**
 * A list of one cabang whose name is the Judul keeps following the Judul, as a new form's does, so
 * a name nobody typed never stays behind when the Judul is renamed.
 */
export const withOnlyCabangFollowingTitle = (
  categories: RepostCabangValues[],
  title: string,
): RepostCabangValues[] => {
  const [only] = categories;
  if (categories.length !== 1 || only === undefined) return categories;
  if (!cabangNameMatchesTitle(only.title, title)) return categories;
  return [{ ...only, titleEdited: false }];
};
