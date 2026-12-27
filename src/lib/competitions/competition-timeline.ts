import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PUBLISH_LOCK_WORDS } from "@/lib/language/words/publish-lock-words";

export type CompetitionTimelineField =
  | "registrationStartAt"
  | "registrationEndAt"
  | "eventStartAt"
  | "eventEndAt"
  | "resultAnnouncementAt";

export type CompetitionTimelineInput = Record<
  CompetitionTimelineField,
  Date | string | null | undefined
>;

export type CompetitionTimelineError = {
  field: CompetitionTimelineField;
  relatedField: CompetitionTimelineField;
  message: string;
};

const toTimestamp = (value: Date | string | null | undefined): number | null => {
  if (!value) return null;
  const timestamp = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(timestamp) ? null : timestamp;
};

export const REGISTRATION_END_PAST_MESSAGE =
  "Tanggal berakhir pendaftaran sudah lewat. Pilih tanggal mendatang agar lomba dapat diterbitkan.";

// The client counterpart of the publish checklist's `not_in_future` rule on `registrationEndAt`
// (competition-core.ts). It is the one timeline rule that reads the clock, so it stays out of
// `validateCompetitionTimeline`, whose errors also block saving a draft.
export const isRegistrationEndPast = (
  registrationEndAt: Date | string | null | undefined,
  now: number = Date.now(),
): boolean => {
  const timestamp = toTimestamp(registrationEndAt);
  return timestamp !== null && timestamp <= now;
};

export const validateCompetitionTimeline = (
  timeline: CompetitionTimelineInput,
  language: AppLanguage,
): CompetitionTimelineError[] => {
  const words = wordsIn(PUBLISH_LOCK_WORDS, language).timeline;
  const registrationStart = toTimestamp(timeline.registrationStartAt);
  const registrationEnd = toTimestamp(timeline.registrationEndAt);
  const eventStart = toTimestamp(timeline.eventStartAt);
  const eventEnd = toTimestamp(timeline.eventEndAt);
  const resultAnnouncement = toTimestamp(timeline.resultAnnouncementAt);
  const errors: CompetitionTimelineError[] = [];

  if (
    registrationStart !== null &&
    registrationEnd !== null &&
    registrationEnd <= registrationStart
  ) {
    errors.push({
      field: "registrationEndAt",
      relatedField: "registrationStartAt",
      message: words.registrationEndNotAfterStart,
    });
  }
  if (registrationEnd !== null && eventStart !== null && eventStart <= registrationEnd) {
    errors.push({
      field: "eventStartAt",
      relatedField: "registrationEndAt",
      message: words.eventStartNotAfterRegistrationEnd,
    });
  }
  if (eventStart !== null && eventEnd !== null && eventEnd <= eventStart) {
    errors.push({
      field: "eventEndAt",
      relatedField: "eventStartAt",
      message: words.eventEndNotAfterStart,
    });
  }
  if (eventEnd !== null && resultAnnouncement !== null && resultAnnouncement < eventEnd) {
    errors.push({
      field: "resultAnnouncementAt",
      relatedField: "eventEndAt",
      message: words.resultBeforeEventEnd,
    });
  }

  return errors;
};
