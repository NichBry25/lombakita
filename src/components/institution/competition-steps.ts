import {
  getMissingCompetitionPublishFields,
  type CompetitionPublishFormValues,
} from "@/lib/competitions/competition-publish-required-fields";

export type CompetitionStep = 1 | 2 | 3 | 4 | 5;

export const COMPETITION_STEP_COUNT = 5;

export const COMPETITION_STEP_TITLES: Record<CompetitionStep, string> = {
  1: "Informasi dasar",
  2: "Detail dan peserta",
  3: "Jadwal",
  4: "Pembayaran dan pembatalan",
  5: "Tinjau dan terbitkan",
};

// Keyed by the labels getMissingCompetitionPublishFields reports.
const STEP_BY_MISSING_FIELD_LABEL: Record<string, CompetitionStep> = {
  Judul: 1,
  Deskripsi: 1,
  Lokasi: 2,
  "Pendaftaran mulai": 3,
  "Acara mulai": 3,
  "Acara berakhir": 3,
};

export const stepOfMissingField = (label: string): CompetitionStep => {
  const step = STEP_BY_MISSING_FIELD_LABEL[label];
  if (step === undefined) {
    throw new Error(`No competition step holds the missing field "${label}"`);
  }
  return step;
};

/** The steps that hold a field the competition still needs before it can be published. */
export const getCompetitionStepsWithMissingFields = (
  missingFieldLabels: readonly string[],
): Set<CompetitionStep> => new Set(missingFieldLabels.map(stepOfMissingField));

/** The first step that holds a field the draft still needs before it can be published. */
export const getCompetitionResumeStep = (values: CompetitionPublishFormValues): CompetitionStep => {
  const missingSteps = getMissingCompetitionPublishFields(values).map(stepOfMissingField);
  if (missingSteps.length === 0) return 5;
  return Math.min(...missingSteps) as CompetitionStep;
};

export const getCompetitionStepHref = (
  institutionSlug: string,
  competitionSlug: string,
  step: CompetitionStep,
): string =>
  `/institution/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competitionSlug)}/edit?langkah=${step}`;
