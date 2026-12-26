import { competitionFieldLabelIn } from "@/lib/competitions/fields";
import type { AppLanguage } from "@/lib/language/app-languages";

export type CompetitionPublishFormValues = {
  title: string;
  location: string;
  registrationStartAt: string;
  eventStartAt: string;
  eventEndAt: string;
};

export type RequiredPublishField = keyof CompetitionPublishFormValues;

const REQUIRED_PUBLISH_FIELDS: ReadonlyArray<RequiredPublishField> = [
  "title",
  "location",
  "registrationStartAt",
  "eventStartAt",
  "eventEndAt",
];

export const getMissingCompetitionPublishFieldKeys = (
  values: CompetitionPublishFormValues,
): RequiredPublishField[] => REQUIRED_PUBLISH_FIELDS.filter((field) => values[field].trim() === "");

/** The labels of the fields the competition still needs before it can be published. */
export const getMissingCompetitionPublishFields = (
  values: CompetitionPublishFormValues,
  language: AppLanguage,
): string[] =>
  getMissingCompetitionPublishFieldKeys(values).map((field) =>
    competitionFieldLabelIn(field, language),
  );
