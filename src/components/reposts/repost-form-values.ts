// What the repost form holds while it is edited, and how it becomes a request body. Every input is a
// string, as the browser gives it; an empty string means the field is empty.

import { isTypedWebsiteSent, type TypedWebsite } from "@/components/reposts/repost-typed-website";
import { cabangNameAddsNothing } from "@/lib/reposts/repost-cabang-name";
import { MAX_REPOST_CATEGORIES } from "@/lib/reposts/repost-limits";
import { withoutUnseenNameCharacters } from "@/lib/reposts/repost-prize-text";

export type RepostContactValues = { name: string; phone: string; roleLabel: string };

// The last price without a name holds until the registration of its cabang closes. Only a repost
// price has a name.
export type RepostFeeWaveValues = {
  amount: string;
  endsOn: string;
  untilClose: boolean;
  name?: string;
};

// One dated stage of the whole repost, besides the dates of its cabang.
export type RepostStageValues = {
  // Names the row for React while rows are added and removed. Never sent.
  key: string;
  title: string;
  startDate: string;
  endDate: string;
};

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

export type RepostPrizeValues = { title: string; description: string };

export type RepostGuidebookFileValues = {
  id: string;
  fileName: string;
  // An ISO instant.
  uploadedAt: string;
  // Null while the listing is not public, when the file has no address that opens it.
  openPath: string | null;
};

// One guidebook of the whole repost. It holds a file, or else it is a link.
export type RepostGuidebookValues = {
  // Names the row for React while rows are added and removed. Never sent.
  key: string;
  name: string;
  url: string;
  file: RepostGuidebookFileValues | null;
};

// A repost cabang may say that its post names no audience, and holds its own link, text on how to
// register, dates, place and prize rows. The hosted editor shares RepostCategoryValues and holds none
// of these.
export type RepostCabangValues = RepostCategoryValues & {
  audienceNotStated: boolean;
  registrationUrl: string;
  registrationInstructions: string;
  registrationStartDate: string;
  eventStartDate: string;
  eventEndDate: string;
  resultAnnouncementDate: string;
  location: string;
  locationCity: string;
  prizes: RepostPrizeValues[];
};

export type RepostFormValues = {
  title: string;
  organizerDisplayName: string;
  organizerWebsiteUrl: string;
  organizerWebsiteTyped: boolean;
  originalPostUrl: string;
  sourcePlatform: string;
  sourcePlatformOther: string;
  sourceAccount: string;
  sourceTakenOn: string;
  contacts: RepostContactValues[];
  categories: RepostCabangValues[];
  stages: RepostStageValues[];
  guidebooks: RepostGuidebookValues[];
};

let nextCategoryKey = 0;

export const newCategoryKey = (): string => {
  nextCategoryKey += 1;
  return `cabang-${nextCategoryKey}`;
};

let nextGuidebookKey = 0;

export const newGuidebookKey = (): string => {
  nextGuidebookKey += 1;
  return `guidebook-${nextGuidebookKey}`;
};

let nextStageKey = 0;

export const newStageKey = (): string => {
  nextStageKey += 1;
  return `stage-${nextStageKey}`;
};

export const isNamedPrice = ({ name = "" }: RepostFeeWaveValues): boolean =>
  withoutUnseenNameCharacters(name) !== "";

/** The position of the price that holds until the registration closes, or -1 when all have a name. */
export const openEndedPricePositionOf = (waves: readonly RepostFeeWaveValues[]): number =>
  waves.findLastIndex((wave) => !isNamedPrice(wave));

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
  registrationUrl: "",
  registrationInstructions: "",
  registrationStartDate: "",
  eventStartDate: "",
  eventEndDate: "",
  resultAnnouncementDate: "",
  location: "",
  locationCity: "",
  prizes: [],
});

/**
 * A new cabang that starts with how to register, the dates and the place of the first one. The event
 * dates are not copied, because the form types none.
 */
export const cabangStartingFrom = (first: RepostCabangValues | undefined): RepostCabangValues => {
  const empty = emptyRepostCabang();
  if (first === undefined) return empty;
  return {
    ...empty,
    registrationUrl: first.registrationUrl,
    registrationInstructions: first.registrationInstructions,
    registrationStartDate: first.registrationStartDate,
    registrationEndDate: first.registrationEndDate,
    registrationEndTime: first.registrationEndTime,
    submissionDate: first.submissionDate,
    submissionTime: first.submissionTime,
    resultAnnouncementDate: first.resultAnnouncementDate,
    location: first.location,
    locationCity: first.locationCity,
  };
};

export const EMPTY_REPOST_FORM_VALUES: RepostFormValues = {
  title: "",
  organizerDisplayName: "",
  organizerWebsiteUrl: "",
  organizerWebsiteTyped: false,
  originalPostUrl: "",
  sourcePlatform: "",
  sourcePlatformOther: "",
  sourceAccount: "",
  sourceTakenOn: "",
  contacts: [],
  categories: [],
  stages: [],
  guidebooks: [],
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

export const modeHasTeamSize = (mode: string): boolean => mode === "team" || mode === "both";

// A cabang that also takes one participant alone has one as its smallest team size.
export const BOTH_MODE_SMALLEST_TEAM_SIZE = 1;

const feeWavesOf = (category: RepostCategoryValues) => {
  if (category.feeState !== "stated") return [];
  const lastIndex = category.feeWaves.length - 1;
  return category.feeWaves.map((wave, index) => ({
    amount: amountOrNull(wave.amount),
    endsOn: index === lastIndex ? null : textOrNull(wave.endsOn),
  }));
};

// Every repost price says its name, null when it has none.
const repostFeeWavesOf = (category: RepostCategoryValues) => {
  if (category.feeState !== "stated") return [];
  const openEndedPosition = openEndedPricePositionOf(category.feeWaves);
  return category.feeWaves.map((wave, index) => ({
    amount: amountOrNull(wave.amount),
    endsOn: index === openEndedPosition ? null : textOrNull(wave.endsOn),
    name: textOrNull(wave.name ?? ""),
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

/**
 * The request of one repost cabang: the fields a hosted cabang shares without the two rupiah
 * amounts, the Audiens flag, then every value of its own. A blank prize row is sent, so the server
 * refuses it at its place.
 */
export const toRepostCabangRequest = (category: RepostCabangValues) => {
  const {
    // Destructured only to keep the rupiah amounts off the request.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    prizeTotalAmount: _prizeTotalAmount,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    prizeFirstAmount: _prizeFirstAmount,
    ...shared
  } = toCategoryRequest(category);
  return {
    ...shared,
    feeWaves: repostFeeWavesOf(category),
    minTeamSize: category.mode === "both" ? BOTH_MODE_SMALLEST_TEAM_SIZE : shared.minTeamSize,
    audienceNotStated: category.audienceNotStated,
    registrationUrl: textOrNull(category.registrationUrl),
    registrationInstructions: textOrNull(category.registrationInstructions),
    registrationStartDate: textOrNull(category.registrationStartDate),
    eventStartDate: textOrNull(category.eventStartDate),
    eventEndDate: textOrNull(category.eventEndDate),
    resultAnnouncementDate: textOrNull(category.resultAnnouncementDate),
    location: textOrNull(category.location),
    locationCity: textOrNull(category.locationCity),
    prizes: category.prizes.map(({ title, description }) => ({ title, description })),
  };
};

// A link entry with an empty link is sent, so the server refuses it at its place.
const toRepostGuidebookRequest = ({ name, url, file }: RepostGuidebookValues) => ({
  name,
  url: file === null ? textOrNull(url) : null,
  fileId: file?.id ?? null,
});

const isBlankStage = ({ title, startDate, endDate }: RepostStageValues): boolean =>
  title.trim() === "" && startDate === "" && endDate === "";

/** The form positions of the stage rows a save sends, in the order it sends them. */
export const sentStagePositionsOf = (stages: readonly RepostStageValues[]): number[] =>
  stages.flatMap((stage, position) => (isBlankStage(stage) ? [] : [position]));

// A row with something in it is sent as it stands, so the server refuses it at its place.
const toRepostStageRequest = ({ title, startDate, endDate }: RepostStageValues) => ({
  title,
  startDate: textOrNull(startDate),
  endDate: textOrNull(endDate),
});

// An only cabang whose name adds nothing to the Judul is saved under the Judul.
const cabangToSaveOf = ({ title, categories }: RepostFormValues): RepostCabangValues[] => {
  const [only] = categories;
  if (categories.length !== 1 || only === undefined) return categories;
  if (!cabangNameAddsNothing(only.title, title)) return categories;
  return [{ ...only, title }];
};

export const typedWebsiteOfForm = (values: RepostFormValues): TypedWebsite => ({
  url: values.organizerWebsiteUrl,
  typed: values.organizerWebsiteTyped,
});

/**
 * The request body of a save: every field, so the saved repost mirrors the form. Whether the website
 * was typed is said only when it differs from `websiteStart`.
 */
export const toRepostRequestBody = (
  values: RepostFormValues,
  websiteStart: TypedWebsite = typedWebsiteOfForm(values),
) => ({
  title: values.title,
  organizerDisplayName: textOrNull(values.organizerDisplayName),
  organizerWebsiteUrl: textOrNull(values.organizerWebsiteUrl),
  ...(isTypedWebsiteSent(websiteStart, typedWebsiteOfForm(values))
    ? { organizerWebsiteTyped: values.organizerWebsiteTyped }
    : {}),
  originalPostUrl: textOrNull(values.originalPostUrl),
  sourcePlatform: textOrNull(values.sourcePlatform),
  sourcePlatformOther: textOrNull(values.sourcePlatformOther),
  sourceAccount: textOrNull(values.sourceAccount),
  sourceTakenOn: textOrNull(values.sourceTakenOn),
  contacts: values.contacts.map((contact) => ({
    name: contact.name,
    phone: textOrNull(contact.phone),
    roleLabel: textOrNull(contact.roleLabel),
  })),
  categories: cabangToSaveOf(values).map(toRepostCabangRequest),
  stages: sentStagePositionsOf(values.stages).map((position) =>
    toRepostStageRequest(values.stages[position]!),
  ),
  guidebooks: values.guidebooks.map(toRepostGuidebookRequest),
});
