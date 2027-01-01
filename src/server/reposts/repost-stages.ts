import { asc, eq } from "drizzle-orm";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { REPOST_STAGE_FIELD_LABELS, stageFieldKey } from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_STAGE_TITLE_LENGTH, MAX_REPOST_STAGES } from "@/lib/reposts/repost-limits";
import {
  holdsLinkOrPhoneNumber,
  withoutUnseenNameCharacters,
} from "@/lib/reposts/repost-prize-text";
import type { Database } from "@/server/db/client";
import { competitionRounds } from "@/server/db/schema";
import {
  isBody,
  readDate,
  readText,
  type Body,
  type FieldRef,
} from "@/server/reposts/repost-body-readers";
import { wibStampOrNull } from "@/server/reposts/repost-category-fields";
import { invalidRepostValue } from "@/server/reposts/repost-error";
import type { TransactionClient } from "@/server/reposts/repost-staff-mutation";
import { END_OF_DAY_WIB, START_OF_DAY_WIB, wibInstant } from "@/server/reposts/repost-wib";

// The dated stages a post prints besides the dates of its cabang. A repost holds them as rounds of
// the competition. Each date is YYYY-MM-DD, and a stage of a single day has no last day.
// No server-only assert: parseRepostInput reaches this module, and a form test runs it under jsdom.

export type RepostStageInput = { title: string; startDate: string; endDate: string | null };

const SENTENCES = REPOST_VALUE_WORDS.id;
const LIST_KEY = "stages";
const LIST_LABEL = SENTENCES.fieldNames.stages;

const stageFieldRef = (position: number, field: keyof RepostStageInput): FieldRef => ({
  key: stageFieldKey(position, field),
  label: REPOST_STAGE_FIELD_LABELS[field],
});

export const readStageTitle = (stage: Body, position: number): string => {
  const ref = stageFieldRef(position, "title");
  const writtenTitle = readText(stage, "title", ref, MAX_REPOST_STAGE_TITLE_LENGTH);
  const title = withoutUnseenNameCharacters(writtenTitle ?? "");
  if (title === "") {
    throw invalidRepostValue(ref.key, SENTENCES.fixed.stage_title_missing, {
      reason: "stage_title_missing",
    });
  }
  if (holdsLinkOrPhoneNumber(title)) {
    throw invalidRepostValue(ref.key, SENTENCES.fixed.stage_holds_contact, {
      reason: "stage_holds_contact",
    });
  }
  return title;
};

const readStageDates = (
  stage: Body,
  position: number,
): Pick<RepostStageInput, "startDate" | "endDate"> => {
  const startRef = stageFieldRef(position, "startDate");
  const endRef = stageFieldRef(position, "endDate");
  const startDate = readDate(stage, "startDate", startRef);
  if (startDate === null) {
    throw invalidRepostValue(startRef.key, SENTENCES.fixed.stage_start_missing, {
      reason: "stage_start_missing",
    });
  }
  const endDate = readDate(stage, "endDate", endRef);
  if (endDate !== null && endDate < startDate) {
    throw invalidRepostValue(endRef.key, SENTENCES.fixed.stage_ends_before_start, {
      reason: "stage_ends_before_start",
    });
  }
  return { startDate, endDate: endDate === startDate ? null : endDate };
};

const readRepostStage = (raw: unknown, position: number): RepostStageInput => {
  if (!isBody(raw)) {
    throw invalidRepostValue(stageFieldKey(position, "title"), `${LIST_LABEL} tidak valid.`);
  }
  const title = readStageTitle(raw, position);
  return { title, ...readStageDates(raw, position) };
};

/** The stage list of a request, in the order it was sent. */
export const readRepostStages = (raw: unknown): RepostStageInput[] => {
  if (!Array.isArray(raw)) {
    throw invalidRepostValue(LIST_KEY, `${LIST_LABEL} harus berupa daftar.`);
  }
  if (raw.length > MAX_REPOST_STAGES) {
    const sentence = SENTENCES.limited.too_many_stages(LIST_LABEL, MAX_REPOST_STAGES);
    throw invalidRepostValue(LIST_KEY, sentence, {
      reason: "too_many_stages",
      limit: MAX_REPOST_STAGES,
    });
  }
  return raw.map(readRepostStage);
};

export const loadRepostStages = async (
  db: Pick<Database, "select">,
  competitionId: string,
): Promise<RepostStageInput[]> => {
  const rows = await db
    .select({
      title: competitionRounds.title,
      startsAt: competitionRounds.startsAt,
      endsAt: competitionRounds.endsAt,
    })
    .from(competitionRounds)
    .where(eq(competitionRounds.competitionId, competitionId))
    .orderBy(asc(competitionRounds.sortOrder));
  return rows.map(({ title, startsAt, endsAt }) => ({
    title,
    // A repost writes every round with a first day.
    startDate: wibStampOrNull(startsAt) as string,
    endDate: wibStampOrNull(endsAt),
  }));
};

export const replaceRepostStages = async (
  tx: TransactionClient,
  competitionId: string,
  stages: readonly RepostStageInput[],
): Promise<void> => {
  await tx.delete(competitionRounds).where(eq(competitionRounds.competitionId, competitionId));
  if (stages.length === 0) return;
  await tx.insert(competitionRounds).values(
    stages.map(({ title, startDate, endDate }, sortOrder) => ({
      competitionId,
      sortOrder,
      title,
      startsAt: wibInstant(startDate, START_OF_DAY_WIB),
      endsAt: endDate === null ? null : wibInstant(endDate, END_OF_DAY_WIB),
    })),
  );
};
