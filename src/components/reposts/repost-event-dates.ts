// The event dates of the cabang, shown as one stage row of the repost. The form types no event date.

import {
  newStageKey,
  type RepostCabangValues,
  type RepostStageValues,
} from "@/components/reposts/repost-form-values";
import { eventDatesStageOf } from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_STAGES } from "@/lib/reposts/repost-limits";

type CabangAndStages = { categories: RepostCabangValues[]; stages: RepostStageValues[] };

const eventStageOfCabang = (cabang: RepostCabangValues) =>
  eventDatesStageOf(cabang.eventStartDate, cabang.eventEndDate);

// The stage of the event dates every cabang holds, or null when they differ or are empty.
const sharedEventStageOf = (categories: RepostCabangValues[]) => {
  const [first, ...others] = categories;
  if (first === undefined) return null;
  const holdsSamePair = others.every(
    (cabang) =>
      cabang.eventStartDate === first.eventStartDate && cabang.eventEndDate === first.eventEndDate,
  );
  return holdsSamePair ? eventStageOfCabang(first) : null;
};

const isSameStage = (
  row: RepostStageValues,
  stage: NonNullable<ReturnType<typeof eventDatesStageOf>>,
): boolean => {
  const rowStage = eventDatesStageOf(row.startDate, row.endDate);
  return (
    row.title.trim() === stage.title &&
    rowStage?.startDate === stage.startDate &&
    rowStage.endDate === stage.endDate
  );
};

/**
 * Event dates that every cabang shares become one stage row, and leave the cabang. A row of the same
 * name and days is not added twice. The dates stay in the cabang when they differ, or when the list
 * has no room for their row.
 */
export const withEventDatesAsStage = (
  categories: RepostCabangValues[],
  stages: RepostStageValues[],
): CabangAndStages => {
  const stage = sharedEventStageOf(categories);
  if (stage === null) return { categories, stages };
  const isHeld = stages.some((row) => isSameStage(row, stage));
  if (!isHeld && stages.length >= MAX_REPOST_STAGES) return { categories, stages };

  const row = { ...stage, key: newStageKey(), endDate: stage.endDate ?? "" };
  return {
    categories: categories.map((cabang) => ({
      ...cabang,
      eventStartDate: "",
      eventEndDate: "",
    })),
    stages: isHeld ? stages : [...stages, row],
  };
};
