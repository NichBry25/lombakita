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
  location: string;
  locationCity: string;
  description: string;
  contacts: RepostContactValues[];
  categories: RepostCategoryValues[];
};

// The facts of the source a claim compares an organiser against. The form shows them read-only and
// leaves them out of a reading while a claim stands against the repost.
export const SOURCE_FIELDS_LOCKED_BY_CLAIM = [
  "organizerWebsiteUrl",
  "sourcePlatform",
  "sourcePlatformOther",
  "sourceAccount",
  "originalPostUrl",
] as const satisfies readonly (keyof RepostFormValues)[];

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
  location: "",
  locationCity: "",
  description: "",
  contacts: [],
  categories: [],
};

export const canAddCategory = (values: RepostFormValues): boolean =>
  values.categories.length < MAX_REPOST_CATEGORIES;

const textOrNull = (value: string): string | null => {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

const amountOrNull = (value: string): number | null => {
  const digits = value.replace(/[.\s]/g, "");
  if (digits === "") return null;
  return Number(digits);
};

const dateAndTimeOrNull = (date: string, time: string) => {
  if (date === "") return null;
  return { date, time: textOrNull(time) };
};

// The original post link of a WhatsApp source, a broadcast, may be absent.
export const originalPostLinkIsOptional = (sourcePlatform: string): boolean =>
  sourcePlatform === "whatsapp";

export const modeHasTeamSize = (mode: string): boolean => mode === "team" || mode === "both";

const feeWavesOf = (category: RepostCategoryValues) => {
  if (category.feeState !== "stated") return [];
  return category.feeWaves.map((wave) => ({
    amount: amountOrNull(wave.amount),
    endsOn: wave.untilClose ? null : textOrNull(wave.endsOn),
  }));
};

const toCategoryRequest = (category: RepostCategoryValues) => ({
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
  location: textOrNull(values.location),
  locationCity: values.location === "online" ? null : textOrNull(values.locationCity),
  description: values.description,
  contacts: values.contacts.map((contact) => ({
    name: contact.name,
    phone: textOrNull(contact.phone),
    roleLabel: textOrNull(contact.roleLabel),
  })),
  categories: values.categories.map(toCategoryRequest),
});
