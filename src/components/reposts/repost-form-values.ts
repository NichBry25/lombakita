// What the repost form holds while it is edited, and how it becomes a request body. Every input is a
// string, as the browser gives it; an empty string means the field is empty.

export type RepostContactValues = { name: string; phone: string; roleLabel: string };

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
  registrationEndDate: string;
  registrationEndTime: string;
  eventStartDate: string;
  eventEndDate: string;
  resultAnnouncementDate: string;
  topics: string[];
  audience: string[];
  mode: string;
  minTeamSize: string;
  maxTeamSize: string;
  location: string;
  locationCity: string;
  feeState: string;
  feeAmount: string;
  feeBasis: string;
  prizeTotalAmount: string;
  firstPlaceAmount: string;
  posterR2Key: string;
  description: string;
  contacts: RepostContactValues[];
};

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
  registrationEndDate: "",
  registrationEndTime: "",
  eventStartDate: "",
  eventEndDate: "",
  resultAnnouncementDate: "",
  topics: [],
  audience: [],
  mode: "",
  minTeamSize: "",
  maxTeamSize: "",
  location: "",
  locationCity: "",
  feeState: "",
  feeAmount: "",
  feeBasis: "",
  prizeTotalAmount: "",
  firstPlaceAmount: "",
  posterR2Key: "",
  description: "",
  contacts: [],
};

const textOrNull = (value: string): string | null => {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

const amountOrNull = (value: string): number | null => {
  const digits = value.replace(/[.\s]/g, "");
  if (digits === "") return null;
  return Number(digits);
};

const registrationEndOf = (values: RepostFormValues) => {
  if (values.registrationEndDate === "") return null;
  return { date: values.registrationEndDate, time: textOrNull(values.registrationEndTime) };
};

// The original post link of a WhatsApp source, a broadcast, may be absent.
export const originalPostLinkIsOptional = (sourcePlatform: string): boolean =>
  sourcePlatform === "whatsapp";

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
  registrationEnd: registrationEndOf(values),
  eventStartDate: textOrNull(values.eventStartDate),
  eventEndDate: textOrNull(values.eventEndDate),
  resultAnnouncementDate: textOrNull(values.resultAnnouncementDate),
  topics: values.topics,
  audience: values.audience,
  mode: textOrNull(values.mode),
  minTeamSize: amountOrNull(values.minTeamSize),
  maxTeamSize: amountOrNull(values.maxTeamSize),
  location: textOrNull(values.location),
  locationCity: values.location === "online" ? null : textOrNull(values.locationCity),
  feeState: textOrNull(values.feeState),
  feeAmount: values.feeState === "stated" ? amountOrNull(values.feeAmount) : null,
  feeBasis: values.feeState === "stated" ? textOrNull(values.feeBasis) : null,
  prizeTotalAmount: amountOrNull(values.prizeTotalAmount),
  firstPlaceAmount: amountOrNull(values.firstPlaceAmount),
  posterR2Key: textOrNull(values.posterR2Key),
  description: values.description,
  contacts: values.contacts.map((contact) => ({
    name: contact.name,
    phone: textOrNull(contact.phone),
    roleLabel: textOrNull(contact.roleLabel),
  })),
});
