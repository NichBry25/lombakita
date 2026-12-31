"use client";

import { Fragment, useState, type ReactNode } from "react";
import Link from "next/link";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  FormInput,
  FormLabel,
  FormTextarea,
  Icon,
  IconButton,
  InfoHint,
  ScrollArrowsTrack,
} from "@/components/ui";
import type {
  CompetitionSchedule,
  ScheduleCabangDate,
  ScheduleMainPoint,
} from "@/components/institution/competition-editor-parts";
import { hasImplausibleTypedYear } from "@/lib/competitions/plausible-year";
import { DATE_LOCALES, spellShortMonth } from "@/lib/dates/date-format";
import { toDateTimeLocalValue } from "@/lib/dates/date-time-local";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PUBLISH_LOCK_WORDS } from "@/lib/language/words/publish-lock-words";
import { TIMELINE_EDITOR_WORDS } from "@/lib/language/words/timeline-editor-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";

/** A stage as the editor holds it. `anchorGap` keeps a stage without a date in the gap it was added. */
export type StageRow = {
  key: string;
  title: string;
  platformLabel: string;
  // datetime-local values ("YYYY-MM-DDTHH:MM"), empty while not set.
  startsAt: string;
  endsAt: string;
  description: string;
  anchorGap?: StageGap;
};

// Ruled 7A: stages are added only between Pendaftaran tutup and Acara mulai, and between Acara
// mulai and Acara berakhir.
export type StageGap = "beforeEvent" | "duringEvent";

type Region = "beforeClose" | StageGap | "afterEvent";

type PointKey = string;

type TrackPoint =
  | { kind: "main"; key: PointKey; at: number | null; point: ScheduleMainPoint }
  | {
      kind: "cabang";
      key: PointKey;
      at: number | null;
      label: string;
      dates: ScheduleCabangDate[];
    }
  | { kind: "stage"; key: PointKey; at: number | null; endAt: number | null; stage: StageRow };

type TrackEntry =
  | TrackPoint
  | { kind: "gap"; key: string; gap: StageGap; suggestion: string | null };

// ---------------------------------------------------------------------------------- Dates

const momentOfLocal = (value: string): number | null => {
  if (value === "") return null;
  const moment = new Date(value).getTime();
  return Number.isNaN(moment) ? null : moment;
};

// A cabang date without a time counts as the end of that day in WIB.
export const momentOfCabangDate = ({ date, time }: ScheduleCabangDate): number =>
  Date.parse(`${date}T${time ?? "23:59"}:00+07:00`);

const earliestCabangMoment = (dates: ScheduleCabangDate[]): number | null => {
  const moments = dates.map(momentOfCabangDate).filter((moment) => !Number.isNaN(moment));
  return moments.length > 0 ? Math.min(...moments) : null;
};

const latestCabangMoment = (dates: ScheduleCabangDate[]): number | null => {
  const moments = dates.map(momentOfCabangDate).filter((moment) => !Number.isNaN(moment));
  return moments.length > 0 ? Math.max(...moments) : null;
};

const dateFormatsIn = (language: AppLanguage) => {
  const locale = DATE_LOCALES[language];
  return {
    dayMonthYear: new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    }),
    dayMonth: new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }),
    dayOnly: new Intl.DateTimeFormat(locale, { day: "numeric" }),
    monthYear: new Intl.DateTimeFormat(locale, { month: "short", year: "numeric" }),
    wibDateTime: new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Jakarta",
    }),
  };
};

const TIMELINE_DATE_FORMATS: Record<AppLanguage, ReturnType<typeof dateFormatsIn>> = {
  id: dateFormatsIn("id"),
  en: dateFormatsIn("en"),
};

// "29 Nov 2026", "23–26 Des" within one month, "31 Des – 2 Jan" across months.
const dateTextOf = (at: number, endAt: number | null, language: AppLanguage): string => {
  const { dayMonthYear, dayMonth, dayOnly, monthYear } = TIMELINE_DATE_FORMATS[language];
  const spelled = (text: string) => spellShortMonth(text, language);
  const start = new Date(at);
  if (endAt === null || dayMonthYear.format(start) === dayMonthYear.format(new Date(endAt))) {
    return spelled(dayMonthYear.format(start));
  }
  const end = new Date(endAt);
  if (monthYear.format(start) === monthYear.format(end)) {
    return spelled(`${dayOnly.format(start)}–${dayMonth.format(end)}`);
  }
  return `${spelled(dayMonth.format(start))} – ${spelled(dayMonth.format(end))}`;
};

// -------------------------------------------------------------------------------- Ordering

const mainPointOf = (schedule: CompetitionSchedule, key: ScheduleMainPoint["key"]) =>
  schedule.mainPoints.find((point) => point.key === key);

type Boundaries = { close: number | null; eventStart: number | null; eventEnd: number | null };

const regionOf = (stage: StageRow, at: number | null, bounds: Boundaries): Region => {
  if (at === null) return stage.anchorGap ?? "duringEvent";
  if (bounds.close !== null && at < bounds.close) return "beforeClose";
  if (bounds.eventStart !== null && at < bounds.eventStart) return "beforeEvent";
  if (bounds.eventEnd !== null && at > bounds.eventEnd) return "afterEvent";
  if (bounds.eventStart === null && stage.anchorGap === "beforeEvent") return "beforeEvent";
  return "duringEvent";
};

const byMoment = (first: TrackPoint, second: TrackPoint): number => {
  if (first.at === null || second.at === null) return first.at === null ? 1 : -1;
  return first.at - second.at;
};

const stagePointsOf = (stages: StageRow[], bounds: Boundaries): Record<Region, TrackPoint[]> => {
  const regions: Record<Region, TrackPoint[]> = {
    beforeClose: [],
    beforeEvent: [],
    duringEvent: [],
    afterEvent: [],
  };
  for (const stage of stages) {
    const at = momentOfLocal(stage.startsAt) ?? momentOfLocal(stage.endsAt);
    const endAt = momentOfLocal(stage.startsAt) === null ? null : momentOfLocal(stage.endsAt);
    regions[regionOf(stage, at, bounds)].push({ kind: "stage", key: stage.key, at, endAt, stage });
  }
  for (const region of Object.values(regions)) region.sort(byMoment);
  return regions;
};

const mainTrackPoint = (point: ScheduleMainPoint | undefined): TrackPoint[] =>
  point ? [{ kind: "main", key: point.key, at: momentOfLocal(point.value), point }] : [];

const gapEntry = (
  gap: StageGap,
  stagesInGap: TrackPoint[],
  offersSuggestion: boolean,
  language: AppLanguage,
): TrackEntry => {
  const { suggestedStage } = wordsIn(TIMELINE_EDITOR_WORDS, language);
  return {
    kind: "gap",
    key: `gap-${gap}`,
    gap,
    suggestion: offersSuggestion && stagesInGap.length === 0 ? suggestedStage[gap] : null,
  };
};

/** Every point of the Linimasa in date order, with a gap where a stage can be added. */
const trackEntriesOf = (
  schedule: CompetitionSchedule,
  stages: StageRow[],
  canAddStages: boolean,
  language: AppLanguage,
): TrackEntry[] => {
  const words = wordsIn(TIMELINE_EDITOR_WORDS, language);
  const registrationStart = mainPointOf(schedule, "registrationStart");
  const eventStart = mainPointOf(schedule, "eventStart");
  const eventEnd = mainPointOf(schedule, "eventEnd");
  const close: TrackPoint = {
    kind: "cabang",
    key: "registrationClose",
    at: earliestCabangMoment(schedule.registrationCloses),
    label: words.registrationClosePoint,
    dates: schedule.registrationCloses,
  };
  const results: TrackPoint = {
    kind: "cabang",
    key: "results",
    at: latestCabangMoment(schedule.resultAnnouncements),
    label: words.resultsPoint,
    dates: schedule.resultAnnouncements,
  };
  const bounds: Boundaries = {
    close: close.at,
    eventStart: eventStart ? momentOfLocal(eventStart.value) : null,
    eventEnd: eventEnd ? momentOfLocal(eventEnd.value) : null,
  };
  const regions = stagePointsOf(stages, bounds);
  const suggests = schedule.offersSuggestedStages;
  const gapOf = (gap: StageGap): TrackEntry[] =>
    canAddStages ? [gapEntry(gap, regions[gap], suggests, language)] : [];
  return [
    ...mainTrackPoint(registrationStart),
    ...regions.beforeClose,
    close,
    ...regions.beforeEvent,
    ...gapOf("beforeEvent"),
    ...mainTrackPoint(eventStart),
    ...regions.duringEvent,
    ...gapOf("duringEvent"),
    ...mainTrackPoint(eventEnd),
    ...regions.afterEvent,
    results,
  ];
};

// The neighbours a new stage in a gap sits between, for its suggested start halfway.
const gapNeighbours = (
  schedule: CompetitionSchedule,
  gap: StageGap,
): [number | null, number | null] => {
  const eventStart = momentOfLocal(mainPointOf(schedule, "eventStart")?.value ?? "");
  if (gap === "beforeEvent") {
    return [earliestCabangMoment(schedule.registrationCloses), eventStart];
  }
  return [eventStart, momentOfLocal(mainPointOf(schedule, "eventEnd")?.value ?? "")];
};

const halfwayOf = ([first, second]: [number | null, number | null]): string =>
  first === null || second === null ? "" : toDateTimeLocalValue((first + second) / 2);

// A draft opens on its first main date without a value; otherwise the next date ahead of today.
const defaultSelectionOf = (points: TrackPoint[], now: number): PointKey | null => {
  const firstEmptyMain = points.find((point) => point.kind === "main" && point.at === null);
  if (firstEmptyMain) return firstEmptyMain.key;
  const nextAhead = points.find((point) => point.at !== null && point.at >= now);
  return (nextAhead ?? points[0])?.key ?? null;
};

// ---------------------------------------------------------------------------------- Track

type PointState = "done" | "next" | "later";

const pointStatesOf = (points: TrackPoint[], now: number): Map<PointKey, PointState> => {
  const nextKey = points.find((point) => point.at !== null && point.at >= now)?.key;
  return new Map(
    points.map((point) => {
      if (point.at !== null && point.at < now) return [point.key, "done"];
      return [point.key, point.key === nextKey ? "next" : "later"];
    }),
  );
};

function PointButton({
  entry,
  state,
  isSelected,
  onSelect,
}: {
  entry: TrackPoint;
  state: PointState;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const language = useLanguage();
  const words = useWords(TIMELINE_EDITOR_WORDS);
  const label =
    entry.kind === "main"
      ? entry.point.label
      : entry.kind === "cabang"
        ? entry.label
        : entry.stage.title || words.newStage;
  const endAt = entry.kind === "stage" ? entry.endAt : null;
  return (
    <button
      type="button"
      className="linimasa-edit-point"
      data-kind={entry.kind}
      data-state={state}
      aria-pressed={isSelected}
      onClick={onSelect}
    >
      <span className="linimasa-edit-dot" aria-hidden="true" />
      <span className="linimasa-edit-label">{label}</span>
      {entry.at !== null ? (
        <span className="linimasa-edit-date data-text">
          <time dateTime={new Date(entry.at).toISOString()}>
            {dateTextOf(entry.at, endAt, language)}
          </time>
        </span>
      ) : entry.kind === "stage" ? (
        <span className="linimasa-edit-date">{words.noDate}</span>
      ) : (
        <span className="linimasa-edit-missing">{words.notSet}</span>
      )}
    </button>
  );
}

// Every gap on the line is the same dashed dot with a plus. A suggested stage carries its name under it.
function GapButton({ suggestion, onAdd }: { suggestion: string | null; onAdd: () => void }) {
  const words = useWords(TIMELINE_EDITOR_WORDS);
  return (
    <button type="button" className="linimasa-edit-suggestion" onClick={onAdd}>
      <span className="linimasa-edit-dot" aria-hidden="true">
        <Icon name="plus" size="sm" />
      </span>
      {suggestion === null ? (
        <span className="sr-only">{words.addStageName}</span>
      ) : (
        <>
          <span className="linimasa-edit-label">{suggestion}</span>
          <span className="sr-only">{words.addSuggestionSuffix}</span>
        </>
      )}
    </button>
  );
}

function TodayPill({ now }: { now: number }) {
  const language = useLanguage();
  const words = useWords(TIMELINE_EDITOR_WORDS);
  const today = TIMELINE_DATE_FORMATS[language].dayMonth.format(new Date(now));
  return (
    <li className="linimasa-edit-today" aria-hidden="true">
      <span>
        {words.todayLead}{" "}
        <time dateTime={new Date(now).toISOString()}>{spellShortMonth(today, language)}</time>
      </span>
    </li>
  );
}

// Today sits before the first dated point after it, unless every dated point is behind or ahead.
const todayIndexOf = (entries: TrackEntry[], now: number): number | null => {
  const dated = entries.filter(
    (entry): entry is TrackPoint => entry.kind !== "gap" && entry.at !== null,
  );
  const first = dated[0];
  const last = dated.at(-1);
  if (!first || !last || now < (first.at ?? 0) || now > (last.at ?? 0)) return null;
  const index = entries.findIndex(
    (entry) => entry.kind !== "gap" && entry.at !== null && entry.at >= now,
  );
  return index === -1 ? null : index;
};

// ---------------------------------------------------------------------------------- Panels

function MainPointPanel({
  point,
  headingId,
  isClosed,
}: {
  point: ScheduleMainPoint;
  headingId: string;
  isClosed?: boolean;
}) {
  const words = useWords(TIMELINE_EDITOR_WORDS);
  const { required } = useWords(UI_WORDS).fieldMarker;
  const inputId = `linimasa-${point.key}`;
  const errorId = `${inputId}-error`;
  const describedBy = [point.error ? errorId : null, point.lockId].filter(Boolean).join(" ");
  return (
    <div className="stack-md">
      <h3 id={headingId} className="linimasa-edit-panel-title">
        {point.label}
        {point.required ? (
          <>
            <span className="form-label-marker" aria-hidden="true">
              {" *"}
            </span>
            <span className="sr-only">{required}</span>
          </>
        ) : null}
      </h3>
      <div className="form-field linimasa-edit-date-field">
        <span className="form-label-row">
          <label className="form-label" id={`${inputId}-label`} htmlFor={inputId}>
            {words.dateAndTime}
          </label>
          {point.lockHint}
        </span>
        <FormInput
          id={inputId}
          type="datetime-local"
          value={point.value}
          disabled={isClosed}
          onChange={(event) => point.onChange(event.target.value)}
          min={point.min}
          max={point.max}
          aria-labelledby={`${headingId} ${inputId}-label`}
          aria-invalid={point.isInvalid ? true : undefined}
          aria-describedby={describedBy || undefined}
        />
        {point.error ? (
          <p className="form-error" id={errorId}>
            {point.error}
          </p>
        ) : null}
        {point.lockError}
      </div>
    </div>
  );
}

/** A moment as its date and clock time in WIB. The text does not name the zone. */
export const wibDateTimeText = (moment: number, language: AppLanguage): string => {
  const { wibDateTime } = TIMELINE_DATE_FORMATS[language];
  const text = wibDateTime.format(new Date(moment));
  return spellShortMonth(text, language);
};

// A date that names no moment, such as one with a mistyped year, is printed as it stands.
export const cabangDateText = (date: ScheduleCabangDate, language: AppLanguage): string => {
  const moment = momentOfCabangDate(date);
  if (!Number.isNaN(moment)) return wibDateTimeText(moment, language);
  return date.time === null ? date.date : `${date.date} ${date.time}`;
};

const cabangDateTimeAttribute = (date: ScheduleCabangDate): string => {
  const moment = momentOfCabangDate(date);
  return Number.isNaN(moment) ? date.date : new Date(moment).toISOString();
};

function CabangPointPanel({
  label,
  dates,
  cabangStepHref,
  headingId,
}: {
  label: string;
  dates: ScheduleCabangDate[];
  cabangStepHref: string;
  headingId: string;
}) {
  const language = useLanguage();
  const words = useWords(TIMELINE_EDITOR_WORDS);
  return (
    <div className="stack-md">
      <h3 id={headingId} className="linimasa-edit-panel-title">
        {label}
      </h3>
      {dates.length > 0 ? (
        <dl className="linimasa-edit-cabang-dates">
          {dates.map((date) => (
            <div key={date.cabangTitle}>
              <dt>{date.cabangTitle}</dt>
              <dd className="data-text">
                <time dateTime={cabangDateTimeAttribute(date)}>
                  {cabangDateText(date, language)}
                </time>
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="muted-copy">{words.notSetLine}</p>
      )}
      <p className="form-help">
        {words.branchDatesLead}
        <Link href={cabangStepHref}>{words.changeBranchDatesLink}</Link>
      </p>
    </div>
  );
}

function StageDateField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { timeline } = useWords(PUBLISH_LOCK_WORDS);
  const error = hasImplausibleTypedYear(value) ? timeline.implausibleYear : null;
  const errorId = `${id}-error`;
  return (
    <div className="form-field">
      <FormLabel htmlFor={id}>{label}</FormLabel>
      <FormInput
        id={id}
        type="datetime-local"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      {error ? (
        <p className="form-error" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

function StagePanel({
  stage,
  index,
  headingId,
  onChange,
  onRemove,
}: {
  stage: StageRow;
  index: number;
  headingId: string;
  onChange: (patch: Partial<StageRow>) => void;
  onRemove: () => void;
}) {
  const words = useWords(TIMELINE_EDITOR_WORDS);
  return (
    <div className="stack-md">
      <div className="linimasa-edit-panel-head">
        <h3 id={headingId} className="linimasa-edit-panel-title">
          {stage.title || words.newStage}
        </h3>
        <span className="status-badge">{words.stageBadge}</span>
        <IconButton
          icon="trash"
          label={words.deleteStageName(index + 1)}
          variant="outline"
          className="remove-row-button"
          onClick={onRemove}
        />
      </div>
      <div className="form-grid">
        <div className="form-field">
          <FormLabel htmlFor={`round-title-${index}`} required>
            {words.stageName}
          </FormLabel>
          <FormInput
            id={`round-title-${index}`}
            value={stage.title}
            maxLength={160}
            onChange={(event) => onChange({ title: event.target.value })}
          />
        </div>
        <div className="form-field">
          <FormLabel htmlFor={`round-platform-${index}`}>{words.format}</FormLabel>
          <FormInput
            id={`round-platform-${index}`}
            value={stage.platformLabel}
            maxLength={80}
            placeholder={words.formatPlaceholder}
            onChange={(event) => onChange({ platformLabel: event.target.value })}
          />
        </div>
        <StageDateField
          id={`round-start-${index}`}
          label={words.start}
          value={stage.startsAt}
          onChange={(startsAt) => onChange({ startsAt })}
        />
        <StageDateField
          id={`round-end-${index}`}
          label={words.end}
          value={stage.endsAt}
          onChange={(endsAt) => onChange({ endsAt })}
        />
      </div>
      <div className="form-field">
        <FormLabel htmlFor={`round-desc-${index}`}>{words.description}</FormLabel>
        <FormTextarea
          id={`round-desc-${index}`}
          rows={3}
          value={stage.description}
          maxLength={2000}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------- Card

/**
 * Linimasa: every date of the competition on one line in date order, the three main dates the
 * organiser sets here, the cabang dates set on each cabang, and the stages. Choosing a point opens
 * its fields under the line. A "+" in the two ruled gaps adds a stage there.
 */
export function LinimasaEditorCard({
  schedule,
  stages,
  newStageKey,
  onAddStage,
  onChangeStage,
  onRemoveStage,
  nowMoment,
  canAddStages,
  stageStatus,
}: {
  schedule: CompetitionSchedule;
  stages: StageRow[];
  newStageKey: () => string;
  onAddStage: (stage: StageRow) => void;
  onChangeStage: (key: string, patch: Partial<StageRow>) => void;
  onRemoveStage: (key: string) => void;
  nowMoment: number;
  // False while the stages are not read, so nothing is added over a list the page does not hold.
  canAddStages: boolean;
  // Shown under the line while the stages load or failed to load.
  stageStatus: ReactNode;
}) {
  const language = useLanguage();
  const words = useWords(TIMELINE_EDITOR_WORDS);
  const entries = trackEntriesOf(schedule, stages, canAddStages, language);
  const points = entries.filter((entry): entry is TrackPoint => entry.kind !== "gap");
  const states = pointStatesOf(points, nowMoment);
  const todayIndex = todayIndexOf(entries, nowMoment);
  const [selectedKey, setSelectedKey] = useState<PointKey | null>(null);

  // A date the shell finds out of order opens, so its error is in view.
  const invalidKey = schedule.mainPoints.find((point) => point.isInvalid)?.key ?? null;
  const [shownInvalidKey, setShownInvalidKey] = useState<PointKey | null>(null);
  if (invalidKey !== shownInvalidKey) {
    setShownInvalidKey(invalidKey);
    if (invalidKey !== null) setSelectedKey(invalidKey);
  }

  const selected =
    points.find((point) => point.key === selectedKey) ??
    points.find((point) => point.key === defaultSelectionOf(points, nowMoment)) ??
    null;
  const headingId = "linimasa-panel-heading";

  const addStage = (gap: StageGap, title: string) => {
    const stage: StageRow = {
      key: newStageKey(),
      title,
      platformLabel: "",
      startsAt: halfwayOf(gapNeighbours(schedule, gap)),
      endsAt: "",
      description: "",
      anchorGap: gap,
    };
    onAddStage(stage);
    setSelectedKey(stage.key);
  };

  const panelOf = (point: TrackPoint): ReactNode => {
    if (point.kind === "main") {
      return (
        <MainPointPanel
          point={point.point}
          headingId={headingId}
          isClosed={schedule.mainDatesAreClosed}
        />
      );
    }
    if (point.kind === "cabang") {
      return (
        <CabangPointPanel
          label={point.label}
          dates={point.dates}
          cabangStepHref={schedule.cabangStepHref}
          headingId={headingId}
        />
      );
    }
    const index = stages.findIndex((stage) => stage.key === point.key);
    return (
      <StagePanel
        stage={point.stage}
        index={index}
        headingId={headingId}
        onChange={(patch) => onChangeStage(point.key, patch)}
        onRemove={() => {
          onRemoveStage(point.key);
          setSelectedKey(null);
        }}
      />
    );
  };

  return (
    <section className="content-section linimasa-edit" aria-labelledby="linimasa-edit-heading">
      <div className="section-heading">
        <span className="form-label-row">
          <h2 id="linimasa-edit-heading" className="section-title">
            {words.heading}
          </h2>
          <InfoHint text={words.hint} />
        </span>
      </div>
      {/* The line opens on today, with the dates just behind it in view. */}
      <ScrollArrowsTrack
        className="linimasa-edit-frame"
        trackClassName="linimasa-edit-track"
        startSelector=".linimasa-edit-today"
      >
        <ol className="linimasa-edit-line">
          {entries.map((entry, index) => (
            <Fragment key={entry.key}>
              {index === todayIndex ? <TodayPill now={nowMoment} /> : null}
              <li
                className="linimasa-edit-item"
                data-kind={entry.kind}
                data-passed={todayIndex !== null && index < todayIndex ? "true" : undefined}
              >
                {entry.kind === "gap" ? (
                  <GapButton
                    suggestion={entry.suggestion}
                    onAdd={() => addStage(entry.gap, entry.suggestion ?? "")}
                  />
                ) : (
                  <PointButton
                    entry={entry}
                    state={states.get(entry.key) ?? "later"}
                    isSelected={selected?.key === entry.key}
                    onSelect={() => setSelectedKey(entry.key)}
                  />
                )}
              </li>
            </Fragment>
          ))}
        </ol>
      </ScrollArrowsTrack>
      {stageStatus}
      {selected ? <div className="linimasa-edit-panel">{panelOf(selected)}</div> : null}
    </section>
  );
}
