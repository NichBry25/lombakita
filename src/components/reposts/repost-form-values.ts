// What the repost form holds while it is edited, and how it becomes a request body. Every input is a
// string, as the browser gives it; an empty string means the field is empty.

import { MAX_REPOST_CATEGORIES } from "@/lib/reposts/repost-limits";

export type RepostContactValues = { name: string; phone: string; roleLabel: string };

// The last price of a cabang holds until its registration closes. Only the last row may say so.
export type RepostFeeWaveValues = { amount: string; endsOn: string; untilClose: boolean };

export type RepostCategoryValues = {
  // Names the card for React while cards are added, removed and moved. Never sent.
  key: string;
  title: string;
  // False while the title is still the one copied from the Lomba title.
  titleEdited: boolean;
  registrationEndDate: string;
  registrationEndTime: string;
  submissionDate: string;
  submissionTime: string;
  audience: string[];
  mode: string;
  minTeamSize: string;
  maxTeamSize: string;
  feeState: string;
  feeBasis: string;
  feeWaves: RepostFeeWaveValues[];
  prizeTotalAmount: string;
  prizeFirstAmount: string;
  topics: string[];
  description: string;
};

// A repost cabang may say that its post names no audience or no topic. The hosted editor shares
// RepostCategoryValues and never holds these two flags.
export type RepostCabangValues = RepostCategoryValues & {
  audienceNotStated: boolean;
  topicsNotStated: boolean;
};

export type RepostFormValues = {
  title: string;
  organizerDisplayName: string;
  organizerWebsiteUrl: string;
  originalPostUrl: string;
  sourcePlatform: string;
  sourcePlatformOther: string;
  sourceAccount: string;
  sourceTakenOn: string;
  registrationUrl: string;
  guidebookUrl: string;
  registrationStartDate: string;
  eventStartDate: string;
  eventEndDate: string;
  resultAnnouncementDate: string;
  awardingDate: string;
  location: string;
  locationCity: string;
  description: string;
  contacts: RepostContactValues[];
  categories: RepostCabangValues[];
};

let nextCategoryKey = 0;

export const newCategoryKey = (): string => {
  nextCategoryKey += 1;
  return `cabang-${nextCategoryKey}`;
};

export const emptyFeeWave = (): RepostFeeWaveValues => ({
  amount: "",
  endsOn: "",
  untilClose: false,
});

export const emptyCategory = (title = ""): RepostCategoryValues => ({
  key: newCategoryKey(),
  title,
  titleEdited: false,
  registrationEndDate: "",
  registrationEndTime: "",
  submissionDate: "",
  submissionTime: "",
  audience: [],
  mode: "",
  minTeamSize: "",
  maxTeamSize: "",
  feeState: "",
  feeBasis: "",
  feeWaves: [],
  prizeTotalAmount: "",
  prizeFirstAmount: "",
  topics: [],
  description: "",
});

export const emptyRepostCabang = (title = ""): RepostCabangValues => ({
  ...emptyCategory(title),
  audienceNotStated: false,
  topicsNotStated: false,
});

export const EMPTY_REPOST_FORM_VALUES: RepostFormValues = {
  title: "",
  organizerDisplayName: "",
  organizerWebsiteUrl: "",
  originalPostUrl: "",
  sourcePlatform: "",
  sourcePlatformOther: "",
  sourceAccount: "",
  sourceTakenOn: "",
  registrationUrl: "",
  guidebookUrl: "",
  registrationStartDate: "",
  eventStartDate: "",
  eventEndDate: "",
  resultAnnouncementDate: "",
  awardingDate: "",
  location: "",
  locationCity: "",
  description: "",
  contacts: [],
  categories: [],
};

export const canAddCategory = (values: RepostFormValues): boolean =>
  values.categories.length < MAX_REPOST_CATEGORIES;

export const textOrNull = (value: string): string | null => {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

export const amountOrNull = (value: string): number | null => {
  const digits = value.replace(/[.\s]/g, "");
  if (digits === "") return null;
  return Number(digits);
};

export const dateAndTimeOrNull = (date: string, time: string) => {
  if (date === "") return null;
  return { date, time: textOrNull(time) };
};

// The original post link of a WhatsApp source, a broadcast, may be absent.
export const originalPostLinkIsOptional = (sourcePlatform: string): boolean =>
  sourcePlatform === "whatsapp";

export const modeHasTeamSize = (mode: string): boolean => mode === "team" || mode === "both";

const feeWavesOf = (category: RepostCategoryValues) => {
  if (category.feeState !== "stated") return [];
  const lastIndex = category.feeWaves.length - 1;
  return category.feeWaves.map((wave, index) => ({
    amount: amountOrNull(wave.amount),
    endsOn: index === lastIndex ? null : textOrNull(wave.endsOn),
  }));
};

export const toCategoryRequest = (category: RepostCategoryValues) => ({
  title: category.title,
  registrationEnd: dateAndTimeOrNull(category.registrationEndDate, category.registrationEndTime),
  submissionDeadline: dateAndTimeOrNull(category.submissionDate, category.submissionTime),
  audience: category.audience,
  mode: textOrNull(category.mode),
  minTeamSize: modeHasTeamSize(category.mode) ? amountOrNull(category.minTeamSize) : null,
  maxTeamSize: modeHasTeamSize(category.mode) ? amountOrNull(category.maxTeamSize) : null,
  feeState: textOrNull(category.feeState),
  feeBasis: category.feeState === "stated" ? textOrNull(category.feeBasis) : null,
  feeWaves: feeWavesOf(category),
  prizeTotalAmount: amountOrNull(category.prizeTotalAmount),
  prizeFirstAmount: amountOrNull(category.prizeFirstAmount),
  topics: category.topics,
  description: textOrNull(category.description),
});

/** The request of one repost cabang: the fields a hosted cabang shares, then the two flags. */
export const toRepostCabangRequest = (category: RepostCabangValues) => ({
  ...toCategoryRequest(category),
  audienceNotStated: category.audienceNotStated,
  topicsNotStated: category.topicsNotStated,
});

/** The request body of a save: every field, so the saved repost mirrors the form. */
export const toRepostRequestBody = (values: RepostFormValues) => ({
  title: values.title,
  organizerDisplayName: textOrNull(values.organizerDisplayName),
  organizerWebsiteUrl: textOrNull(values.organizerWebsiteUrl),
  originalPostUrl: textOrNull(values.originalPostUrl),
  sourcePlatform: textOrNull(values.sourcePlatform),
  sourcePlatformOther: textOrNull(values.sourcePlatformOther),
  sourceAccount: textOrNull(values.sourceAccount),
  sourceTakenOn: textOrNull(values.sourceTakenOn),
  registrationUrl: textOrNull(values.registrationUrl),
  guidebookUrl: textOrNull(values.guidebookUrl),
  registrationStartDate: textOrNull(values.registrationStartDate),
  eventStartDate: textOrNull(values.eventStartDate),
  eventEndDate: textOrNull(values.eventEndDate),
  resultAnnouncementDate: textOrNull(values.resultAnnouncementDate),
  awardingDate: textOrNull(values.awardingDate),
  location: textOrNull(values.location),
  locationCity: values.location === "online" ? null : textOrNull(values.locationCity),
  description: values.description,
  contacts: values.contacts.map((contact) => ({
    name: contact.name,
    phone: textOrNull(contact.phone),
    roleLabel: textOrNull(contact.roleLabel),
  })),
  categories: values.categories.map(toRepostCabangRequest),
});
