import {
  newCategoryKey,
  type RepostCategoryValues,
  type RepostContactValues,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import type { RepostCategoryInput } from "@/server/reposts/repost-category-fields";
import type { RepostContactInput } from "@/server/reposts/repost-fields";
import type { RepostEditDetail } from "@/server/reposts/repost-write-steps";

const wibDateOrEmpty = (instant: Date | null): string =>
  instant === null ? "" : formatWibDateStamp(instant);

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

/** What the repost form shows for a saved repost. */
export const toRepostFormValues = ({
  repost,
  categories,
  contacts,
}: RepostEditDetail): RepostFormValues => ({
  title: repost.title,
  organizerDisplayName: textOrEmpty(repost.organizerDisplayName),
  organizerWebsiteUrl: textOrEmpty(repost.organizerWebsiteUrl),
  originalPostUrl: textOrEmpty(repost.originalPostUrl),
  sourcePlatform: textOrEmpty(repost.sourcePlatform),
  sourcePlatformOther: textOrEmpty(repost.sourcePlatformOther),
  sourceAccount: textOrEmpty(repost.sourceAccount),
  sourceTakenOn: textOrEmpty(repost.sourceTakenOn),
  registrationUrl: textOrEmpty(repost.registrationUrl),
  guidebookUrl: textOrEmpty(repost.guidebookUrl),
  registrationStartDate: wibDateOrEmpty(repost.registrationStartAt),
  eventStartDate: wibDateOrEmpty(repost.eventStartAt),
  eventEndDate: wibDateOrEmpty(repost.eventEndAt),
  resultAnnouncementDate: wibDateOrEmpty(repost.resultAnnouncementAt),
  location: textOrEmpty(repost.location),
  locationCity: textOrEmpty(repost.locationCity),
  description: repost.description ?? "",
  contacts: contacts.map(toContactValues),
  categories: categories.map(toCategoryValues),
});
