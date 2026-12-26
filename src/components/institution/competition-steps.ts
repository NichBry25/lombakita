import {
  getMissingCompetitionPublishFieldKeys,
  type CompetitionPublishFormValues,
  type RequiredPublishField,
} from "@/lib/competitions/competition-publish-required-fields";

export type CompetitionStep = 1 | 2 | 3 | 4 | 5;

export const COMPETITION_STEP_COUNT = 5;

const STEP_BY_MISSING_FIELD: Record<RequiredPublishField, CompetitionStep> = {
  title: 1,
  location: 2,
  registrationStartAt: 3,
  eventStartAt: 3,
  eventEndAt: 3,
};

export const stepOfMissingField = (field: RequiredPublishField): CompetitionStep =>
  STEP_BY_MISSING_FIELD[field];

/** The steps that hold a field the competition still needs before it can be published. */
export const getCompetitionStepsWithMissingFields = (
  missingFields: readonly RequiredPublishField[],
): Set<CompetitionStep> => new Set(missingFields.map(stepOfMissingField));

/** The first step that holds a field the draft still needs before it can be published. */
export const getCompetitionResumeStep = (values: CompetitionPublishFormValues): CompetitionStep => {
  const missingSteps = getMissingCompetitionPublishFieldKeys(values).map(stepOfMissingField);
  if (missingSteps.length === 0) return 5;
  return Math.min(...missingSteps) as CompetitionStep;
};

export const getCompetitionStepHref = (
  institutionSlug: string,
  competitionSlug: string,
  step: CompetitionStep,
): string =>
  `/institution/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competitionSlug)}/edit?langkah=${step}`;
