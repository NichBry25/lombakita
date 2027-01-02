"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, CheckboxField, Panel } from "@/components/ui";
import {
  isNamedPrice,
  openEndedPricePositionOf,
  type RepostCabangValues,
  type RepostCategoryValues,
  type RepostFeeWaveValues,
  type RepostFormValues,
  type RepostGuidebookValues,
  type RepostStageValues,
} from "@/components/reposts/repost-form-values";
import {
  guidebookChangesOf,
  newStagesOf,
  withProposedGuidebooks,
  withProposedStages,
} from "@/components/reposts/repost-reading-fill";
import {
  checkNotesOf,
  checkRowsOf,
  joinParts,
  longDateOf,
  repostCheckFieldLabelsOf,
  type CheckRow,
  type RepostCheckNotes,
} from "@/components/reposts/repost-reading-check-rows";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { formatRupiah } from "@/lib/finance/payment-display";
import { repostCabangFieldLabelsIn } from "@/lib/reposts/repost-field-labels";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { AI_FILL_WORDS, type FeeBasisSuffix } from "@/lib/language/words/ai-fill-words";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { MAX_REPOST_STAGES } from "@/lib/reposts/repost-limits";
import { separatorBefore } from "@/lib/text/indonesian-list";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import type {
  NotFilledIn,
  NotFilledInField,
  ShownPrice,
  ShownPriceDay,
  ShownStage,
  StageWithYearToCheck,
} from "@/server/reposts/repost-reading-left-out";
import type { UnreadGuidebook } from "@/server/reposts/repost-reading-service";
import type { PricesOver } from "@/server/reposts/repost-reading-warnings";
import type { WebsiteSkipReason } from "@/server/reposts/repost-reading-website";
import { isCalendarDate } from "@/server/reposts/repost-wib";

export { joinParts, longDateOf } from "@/components/reposts/repost-reading-check-rows";

type FieldKey = keyof RepostFormValues;
// The guidebook and stage lists are added to and never replaced, so their rows are built apart from
// the others.
type ReplaceableFieldKey = Exclude<FieldKey, "guidebooks" | "stages">;

export type ReadingRowDisplay = {
  label: string;
  lines: string[];
  // A link or a contact a reader must open or call to be sure of.
  needsCheck: boolean;
  replacesCurrent: boolean;
};

type ReadingRow = ReadingRowDisplay & { key: FieldKey };

const LINK_FIELDS: readonly FieldKey[] = ["organizerWebsiteUrl", "originalPostUrl"];

const DATE_FIELDS: readonly FieldKey[] = ["sourceTakenOn"];

const CATEGORY_KEYS_THAT_ARE_NOT_INPUT: readonly string[] = ["key", "titleEdited", "title"];

const domainOf = (link: string): string | null => {
  try {
    return new URL(link).hostname;
  } catch {
    return null;
  }
};

// A ticked Tidak disebut is something the poster chose, and an unticked one is no input.
const isFilled = (value: unknown): boolean => {
  if (typeof value === "boolean") return value;
  return Array.isArray(value) ? value.length > 0 : value !== "";
};

const categoryHoldsInput = (category: RepostCategoryValues): boolean => {
  if (category.titleEdited && category.title !== "") return true;
  return Object.entries(category).some(
    ([field, value]) => !CATEGORY_KEYS_THAT_ARE_NOT_INPUT.includes(field) && isFilled(value),
  );
};

const fieldHoldsInput = (key: ReplaceableFieldKey, current: RepostFormValues): boolean => {
  if (key === "categories") return current.categories.some(categoryHoldsInput);
  if (key === "contacts") {
    return current.contacts.some((contact) => Object.values(contact).some(isFilled));
  }
  return current[key] !== "";
};

const feeWaveLineOf = (
  wave: RepostFeeWaveValues,
  isOpenEnded: boolean,
  language: AppLanguage,
): string => {
  const words = wordsIn(AI_FILL_WORDS, language);
  const amount = formatRupiah(Number(wave.amount), "IDR", language);
  const price = isNamedPrice(wave) ? `${wave.name} ${amount}` : amount;
  if (isOpenEnded) {
    return `${price} ${wordsIn(BRANCH_EDITOR_WORDS, language).untilRegistrationCloses}`;
  }
  if (wave.endsOn !== "") return words.feeUntil(price, longDateOf(wave.endsOn, language));
  return price;
};

export const feeOf = (category: RepostCategoryValues, language: AppLanguage): string | null => {
  const { feeStateOptions } = wordsIn(BRANCH_EDITOR_WORDS, language);
  const stateLabel = feeStateOptions.find((option) => option.value === category.feeState);
  if (category.feeState !== "stated") return stateLabel?.label ?? null;
  if (category.feeWaves.length === 0) return stateLabel?.label ?? null;
  const openEndedPosition = openEndedPricePositionOf(category.feeWaves);
  const periods = category.feeWaves
    .map((wave, index) => feeWaveLineOf(wave, index === openEndedPosition, language))
    .join(", ");
  return wordsIn(AI_FILL_WORDS, language).feePeriods(periods);
};

const closeOf = (category: RepostCategoryValues, language: AppLanguage): string | null => {
  if (category.registrationEndDate === "") return null;
  const words = wordsIn(AI_FILL_WORDS, language);
  const date = words.closesOn(longDateOf(category.registrationEndDate, language));
  return category.registrationEndTime === ""
    ? date
    : words.dateAndTime(date, category.registrationEndTime);
};

const categoryLineOf = (category: RepostCategoryValues, language: AppLanguage): string =>
  joinParts(category.title, closeOf(category, language), feeOf(category, language));

const submissionOf = (category: RepostCategoryValues, language: AppLanguage): string | null => {
  if (category.submissionDate === "") return null;
  const label = wordsIn(COMPETITION_FIELD_WORDS, language).branch.submissionDeadline;
  const date = `${label} ${longDateOf(category.submissionDate, language)}`;
  return category.submissionTime === ""
    ? date
    : wordsIn(AI_FILL_WORDS, language).dateAndTime(date, category.submissionTime);
};

const modeOf = (category: RepostCategoryValues, language: AppLanguage): string | null =>
  getCompetitionModeLabel(category.mode, language) || null;

const daysLineOf = (cabang: RepostCabangValues, language: AppLanguage): string => {
  const { branch } = wordsIn(COMPETITION_FIELD_WORDS, language);
  const dayOf = (label: string, date: string): string | null =>
    date === "" ? null : `${label} ${longDateOf(date, language)}`;
  return joinParts(
    dayOf(branch.registrationStartDate, cabang.registrationStartDate),
    dayOf(branch.eventStartDate, cabang.eventStartDate),
    dayOf(branch.eventEndDate, cabang.eventEndDate),
    dayOf(branch.resultAnnouncementDate, cabang.resultAnnouncementDate),
  );
};

const placeLineOf = (cabang: RepostCabangValues, language: AppLanguage): string =>
  joinParts(getCompetitionLocationLabel(cabang.location, language), cabang.locationCity);

const linkLineOf = (label: string, link: string, language: AppLanguage): string => {
  if (link === "") return "";
  return wordsIn(AI_FILL_WORDS, language).linkLine(label, link, domainOf(link));
};

const labelledLineOf = (label: string, text: string, language: AppLanguage): string => {
  if (text === "") return "";
  return wordsIn(AI_FILL_WORDS, language).labelledLine(label, text);
};

const prizeLinesOf = (cabang: RepostCabangValues, language: AppLanguage): string[] => {
  const { prizeLine } = wordsIn(AI_FILL_WORDS, language);
  return cabang.prizes.map(({ title, description }) => prizeLine(joinParts(title, description)));
};

const categoryLinesOf = (cabang: RepostCabangValues, language: AppLanguage): string[] => {
  const { branch } = wordsIn(COMPETITION_FIELD_WORDS, language);
  const lines = [
    categoryLineOf(cabang, language),
    joinParts(submissionOf(cabang, language), modeOf(cabang, language)),
    daysLineOf(cabang, language),
    placeLineOf(cabang, language),
    linkLineOf(branch.registrationUrl, cabang.registrationUrl, language),
    labelledLineOf(branch.registrationInstructions, cabang.registrationInstructions, language),
    ...prizeLinesOf(cabang, language),
  ];
  return lines.filter((line) => line !== "");
};

const holdsWayToRegister = (cabang: RepostCabangValues): boolean =>
  cabang.registrationUrl !== "" || cabang.registrationInstructions !== "";

const rowNeedsCheck = (key: ReplaceableFieldKey, proposed: Partial<RepostFormValues>): boolean => {
  if (key === "categories") return (proposed.categories ?? []).some(holdsWayToRegister);
  return key === "contacts" || LINK_FIELDS.includes(key);
};

const textLinesOf = (key: ReplaceableFieldKey, text: string, language: AppLanguage): string[] => {
  if (LINK_FIELDS.includes(key)) {
    const domain = domainOf(text);
    return domain === null ? [text] : [wordsIn(AI_FILL_WORDS, language).linkDomain(domain), text];
  }
  if (DATE_FIELDS.includes(key)) return [longDateOf(text, language)];
  if (key === "sourcePlatform") {
    const { sourcePlatformOptions } = wordsIn(BRANCH_EDITOR_WORDS, language);
    return [sourcePlatformOptions.find((option) => option.value === text)?.label ?? text];
  }
  return [text];
};

const rowLabelOf = (
  key: ReplaceableFieldKey,
  proposed: Partial<RepostFormValues>,
  language: AppLanguage,
): string => {
  const fieldLabels = wordsIn(COMPETITION_FIELD_WORDS, language).repost;
  if (key === "categories") {
    const cabangCount = proposed.categories?.length;
    return cabangCount === 1
      ? wordsIn(BRANCH_EDITOR_WORDS, language).onlyBranchHeading
      : `${fieldLabels.categories} (${cabangCount})`;
  }
  if (key === "contacts") return `${fieldLabels.contacts} (${proposed.contacts?.length})`;
  return fieldLabels[key];
};

const rowLinesOf = (
  key: ReplaceableFieldKey,
  proposed: Partial<RepostFormValues>,
  language: AppLanguage,
): string[] => {
  if (key === "categories") {
    return (proposed.categories ?? []).flatMap((category) => categoryLinesOf(category, language));
  }
  if (key === "contacts") {
    return (proposed.contacts ?? []).map((contact) =>
      joinParts(contact.name, contact.roleLabel, contact.phone),
    );
  }
  return textLinesOf(key, String(proposed[key]), language);
};

const guidebookLineOf = (guidebook: RepostGuidebookValues, language: AppLanguage): string => {
  if (guidebook.file !== null) return joinParts(guidebook.name, guidebook.file.fileName);
  return linkLineOf(guidebook.name, guidebook.url, language);
};

// No row when the form already holds every proposed entry with a name.
const guidebookRowOf = (
  proposed: RepostGuidebookValues[],
  current: RepostGuidebookValues[],
  language: AppLanguage,
): ReadingRow | null => {
  const changes = guidebookChangesOf(current, proposed);
  if (changes.length === 0) return null;
  const { heading } = wordsIn(REPOST_FORM_WORDS, language).guidebooks;
  return {
    key: "guidebooks",
    label: `${heading} (${changes.length})`,
    lines: changes.map((guidebook) => guidebookLineOf(guidebook, language)),
    needsCheck: changes.some((guidebook) => guidebook.url !== ""),
    replacesCurrent: false,
  };
};

const stageLineOf = (
  { title, startDate, endDate }: RepostStageValues,
  language: AppLanguage,
): string => {
  const firstDay = longDateOf(startDate, language);
  if (endDate === "") return joinParts(title, firstDay);
  const { startLabel, endLabel } = wordsIn(REPOST_FORM_WORDS, language).stages;
  const lastDay = longDateOf(endDate, language);
  return joinParts(title, `${startLabel} ${firstDay}`, `${endLabel} ${lastDay}`);
};

const roomForStages = (current: RepostStageValues[]): number =>
  Math.max(MAX_REPOST_STAGES - current.length, 0);

// The proposed stages that the form does not hold yet and has room for.
const fittingStagesOf = (
  proposed: RepostStageValues[],
  current: RepostStageValues[],
): RepostStageValues[] => newStagesOf(current, proposed).slice(0, roomForStages(current));

// No row when no new stage fits the form.
const stageRowOf = (
  proposed: RepostStageValues[],
  current: RepostStageValues[],
  language: AppLanguage,
): ReadingRow | null => {
  const fitting = fittingStagesOf(proposed, current);
  if (fitting.length === 0) return null;
  const { heading } = wordsIn(REPOST_FORM_WORDS, language).stages;
  return {
    key: "stages",
    label: `${heading} (${fitting.length})`,
    lines: fitting.map((stage) => stageLineOf(stage, language)),
    needsCheck: false,
    replacesCurrent: false,
  };
};

const yearToCheckLinesOf = (
  stagesWithYearToCheck: StageWithYearToCheck[],
  proposed: RepostStageValues[],
  current: RepostStageValues[],
  language: AppLanguage,
): string[] => {
  const { yearNotPrinted } = wordsIn(AI_FILL_WORDS, language);
  const isYearToCheck = (stage: RepostStageValues): boolean =>
    stagesWithYearToCheck.some(
      ({ title, startDate }) => title === stage.title && startDate === stage.startDate,
    );
  return fittingStagesOf(proposed, current)
    .filter(isYearToCheck)
    .map(({ title, startDate }) =>
      joinParts(title, longDateOf(startDate, language), yearNotPrinted),
    );
};

const pricesOverLinesOf = (pricesOver: PricesOver[], language: AppLanguage): string[] => {
  const words = wordsIn(AI_FILL_WORDS, language);
  return pricesOver.map(({ cabangTitle, lastDay }) =>
    joinParts(cabangTitle, words.pricesOver(longDateOf(lastDay, language))),
  );
};

const ranksNotInPrizesLinesOf = (ranks: string[], language: AppLanguage): string[] =>
  ranks.length === 0 ? [] : [wordsIn(AI_FILL_WORDS, language).ranksNotInPrizes(ranks.join(", "))];

// The limit and the names of the new stages the form has no room for, when there are any.
const stageLimitLinesOf = (
  proposed: RepostStageValues[],
  current: RepostStageValues[],
  language: AppLanguage,
): string[] => {
  const leftOut = newStagesOf(current, proposed).slice(roomForStages(current));
  if (leftOut.length === 0) return [];
  const { heading } = wordsIn(REPOST_FORM_WORDS, language).stages;
  const { limited } = wordsIn(REPOST_VALUE_WORDS, language);
  const names = leftOut.map(({ title }) => title).join(", ");
  return [limited.too_many_stages(heading, MAX_REPOST_STAGES), names];
};

const readingRowsOf = (
  proposed: Partial<RepostFormValues>,
  current: RepostFormValues,
  language: AppLanguage,
): ReadingRow[] =>
  (Object.keys(proposed) as FieldKey[]).flatMap((key) => {
    if (key === "guidebooks") {
      const row = guidebookRowOf(proposed.guidebooks ?? [], current.guidebooks, language);
      return row === null ? [] : [row];
    }
    if (key === "stages") {
      const row = stageRowOf(proposed.stages ?? [], current.stages, language);
      return row === null ? [] : [row];
    }
    return [
      {
        key,
        label: rowLabelOf(key, proposed, language),
        lines: rowLinesOf(key, proposed, language),
        needsCheck: rowNeedsCheck(key, proposed),
        replacesCurrent: fieldHoldsInput(key, current),
      },
    ];
  });

// A row the editor has not toggled is checked only while its field is empty, so a value typed
// after the panel opened is never replaced unless the editor ticks that row.
const checkedRowsOf = (
  rows: ReadingRow[],
  toggled: Record<string, boolean>,
): Record<string, boolean> =>
  Object.fromEntries(rows.map((row) => [row.key, toggled[row.key] ?? !row.replacesCurrent]));

const pickCheckedValues = (
  proposed: Partial<RepostFormValues>,
  rows: ReadingRow[],
  checked: Record<string, boolean>,
): Partial<RepostFormValues> => {
  const picked: Record<string, unknown> = {};
  for (const row of rows) {
    if (checked[row.key]) picked[row.key] = proposed[row.key];
  }
  return picked as Partial<RepostFormValues>;
};

export const leftOutImageLineOf = (position: number, language: AppLanguage): string =>
  wordsIn(AI_FILL_WORDS, language).leftOutImage(position + 1);

/** The line that says why the website page was not read, or null when there is nothing to say. */
export const websiteSkipLineOf = (
  reason: WebsiteSkipReason | null,
  language: AppLanguage,
): string | null => {
  if (reason === null) return null;
  const words = wordsIn(AI_FILL_WORDS, language);
  return words.websiteSkipped(words.websiteSkips[reason]);
};

/** The line that names the guidebook files that were not read, or null when there is none. */
export const unreadGuidebooksLineOf = (
  unreadGuidebooks: UnreadGuidebook[],
  language: AppLanguage,
): string | null => {
  if (unreadGuidebooks.length === 0) return null;
  const { branchName } = wordsIn(BRANCH_EDITOR_WORDS, language);
  const names = unreadGuidebooks.map(({ position, title }) =>
    title.trim() === "" ? branchName(position + 1) : title,
  );
  const list = names
    .map((name, index) => `${separatorBefore(index, names.length, language)}${name}`)
    .join("");
  return wordsIn(AI_FILL_WORDS, language).unreadGuidebooks(list);
};

const notFilledInLabelsOf = (language: AppLanguage): Record<NotFilledInField, string> => {
  const cabangLabels = repostCabangFieldLabelsIn(language);
  const { feeWave } = wordsIn(COMPETITION_FIELD_WORDS, language);
  const { stages } = wordsIn(REPOST_FORM_WORDS, language);
  return {
    stage: stages.heading,
    stageEnd: stages.endLabel,
    feeWaves: cabangLabels.feeWaves,
    priceName: feeWave.name,
    priceDay: feeWave.endsOn,
    locationCity: cabangLabels.locationCity,
  };
};

const shownDayOf = (day: string, language: AppLanguage): string =>
  isCalendarDate(day) ? longDateOf(day, language) : day;

const shownPriceDayOf = (day: ShownPriceDay, language: AppLanguage): string => {
  if (typeof day === "string") return shownDayOf(day, language);
  const words = wordsIn(AI_FILL_WORDS, language);
  return "month" in day ? words.monthAlone(day.month, day.year) : words.dayAlone(day.day);
};

const shownPriceTextOf = (price: ShownPrice, language: AppLanguage): string => {
  const amount = formatRupiah(price.amount, "IDR", language);
  const named = price.name === "" ? amount : `${price.name} ${amount}`;
  if (price.lastDay === null) return named;
  const lastDay = shownPriceDayOf(price.lastDay, language);
  return wordsIn(AI_FILL_WORDS, language).feeUntil(named, lastDay);
};

// A stage of one day is written with that day alone, as in a row of the stages above.
const shownStageTextOf = (
  { name, firstDay, lastDay, cabang }: ShownStage,
  language: AppLanguage,
): string => {
  const { startLabel, endLabel } = wordsIn(REPOST_FORM_WORDS, language).stages;
  const first = firstDay === null ? null : shownDayOf(firstDay, language);
  const last = lastDay === null ? null : `${endLabel} ${shownDayOf(lastDay, language)}`;
  const labelledFirst = first !== null && last !== null ? `${startLabel} ${first}` : first;
  return joinParts(name, labelledFirst, last, cabang);
};

const shownPriceListTextOf = (
  prices: ShownPrice[],
  feeBasis: FeeBasisSuffix | null,
  language: AppLanguage,
): string => {
  const list = prices.map((price) => shownPriceTextOf(price, language)).join(", ");
  if (feeBasis === null) return list;
  return `${list}${wordsIn(AI_FILL_WORDS, language).feeBasisSuffixes[feeBasis]}`;
};

const notFilledInValueOf = (entry: NotFilledIn, language: AppLanguage): string => {
  if ("prices" in entry) return shownPriceListTextOf(entry.prices, entry.feeBasis, language);
  if ("firstDay" in entry) return shownStageTextOf(entry, language);
  return entry.value;
};

const notFilledInLinesOf = (notFilledIn: NotFilledIn[], language: AppLanguage): string[] => {
  const labels = notFilledInLabelsOf(language);
  return notFilledIn.map((entry) => {
    const value = notFilledInValueOf(entry, language);
    return joinParts(entry.cabangTitle, labelledLineOf(labels[entry.field], value, language));
  });
};

type RepostReadingPanelProps = {
  proposed: Partial<RepostFormValues>;
  currentValues: RepostFormValues;
  notFilledIn: NotFilledIn[];
  stagesWithYearToCheck: StageWithYearToCheck[];
  pricesOver: PricesOver[];
  ranksNotInPrizes: string[];
  // Stored positions, counted from 0, of the poster images the reading left out.
  leftOutImagePositions: number[];
  unreadGuidebooks: UnreadGuidebook[];
  websiteSkipReason: WebsiteSkipReason | null;
  checks: ReadingCheck[];
  imageCutOff: boolean;
  sourcePostNeeded: boolean;
  onUse: (chosen: Partial<RepostFormValues>, notes: RepostCheckNotes) => void;
  onDismiss: () => void;
};

// The values a reading of the post proposes, for the editor to keep or leave out. Nothing reaches
// the form until Pakai is pressed, and nothing is saved by it.
export function RepostReadingPanel({
  proposed,
  currentValues,
  leftOutImagePositions,
  unreadGuidebooks,
  websiteSkipReason,
  checks,
  notFilledIn,
  stagesWithYearToCheck,
  pricesOver,
  ranksNotInPrizes,
  imageCutOff,
  sourcePostNeeded,
  onUse,
  onDismiss,
}: RepostReadingPanelProps) {
  const language = useLanguage();
  const words = useWords(AI_FILL_WORDS);
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const rows = readingRowsOf(proposed, currentValues, language);
  const proposedStages = proposed.stages ?? [];
  const stageLimitLines = stageLimitLinesOf(proposedStages, currentValues.stages, language);
  const yearToCheckLines = yearToCheckLinesOf(
    stagesWithYearToCheck,
    proposedStages,
    currentValues.stages,
    language,
  );
  const { heading: stagesHeading } = wordsIn(REPOST_FORM_WORDS, language).stages;
  const cabangLabels = repostCabangFieldLabelsIn(language);
  const pricesOverLines = pricesOverLinesOf(pricesOver, language);
  const rankLines = ranksNotInPrizesLinesOf(ranksNotInPrizes, language);
  const checkRows = checkRowsOf(checks, language, repostCheckFieldLabelsOf(language));
  const hasRowsToTick = rows.length > 0;
  const websiteSkipLine = websiteSkipLineOf(websiteSkipReason, language);
  const unreadGuidebooksLine = unreadGuidebooksLineOf(unreadGuidebooks, language);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const checked = checkedRowsOf(rows, toggled);
  const nothingChecked = rows.every((row) => !checked[row.key]);

  const handOverCheckedRows = () => {
    const picked = pickCheckedValues(proposed, rows, checked);
    // Neither list is replaced: what is proposed is added to the entries the form holds now.
    if (checked.guidebooks) {
      const proposedGuidebooks = proposed.guidebooks ?? [];
      picked.guidebooks = withProposedGuidebooks(currentValues.guidebooks, proposedGuidebooks);
    }
    if (checked.stages) {
      picked.stages = withProposedStages(currentValues.stages, proposed.stages ?? []);
    }
    onUse(picked, checkNotesOf(checks, picked.categories, language));
  };

  // A passive effect can still be waiting when Abaikan is pressed, and would then take the focus
  // from the Isian AI button, which closing the panel focuses.
  useLayoutEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <Panel className="repost-reading" role="region" aria-labelledby={headingId}>
      <h3 id={headingId} ref={headingRef} tabIndex={-1}>
        {words.postResultHeading}
      </h3>
      {hasRowsToTick ? <p className="form-help">{words.keepFilledHint}</p> : null}
      {checkRows.map((row) => (
        <ReadingCheckRowView key={row.key} row={row} />
      ))}
      {notFilledIn.length === 0 ? null : (
        <ReadingCheckRowView
          row={{
            key: "not-filled-in",
            label: words.notFilledInHeading,
            lines: notFilledInLinesOf(notFilledIn, language),
          }}
          help={words.notFilledInHelp}
        />
      )}
      {yearToCheckLines.length === 0 ? null : (
        <ReadingCheckRowView
          row={{ key: "year-to-check", label: stagesHeading, lines: yearToCheckLines }}
        />
      )}
      {pricesOverLines.length === 0 ? null : (
        <ReadingCheckRowView
          row={{ key: "prices-over", label: cabangLabels.feeWaves, lines: pricesOverLines }}
        />
      )}
      {rankLines.length === 0 ? null : (
        <ReadingCheckRowView
          row={{ key: "ranks-not-in-prizes", label: cabangLabels.prizes, lines: rankLines }}
        />
      )}
      {rows.map((row) => (
        <ReadingRowView
          key={row.key}
          row={row}
          checked={Boolean(checked[row.key])}
          onChange={(isChecked) => setToggled((current) => ({ ...current, [row.key]: isChecked }))}
        />
      ))}
      {leftOutImagePositions.map((position) => (
        <p className="form-help" key={position}>
          {leftOutImageLineOf(position, language)}
        </p>
      ))}
      {stageLimitLines.map((line, index) => (
        <p className="form-help" key={`${index}-${line}`}>
          {line}
        </p>
      ))}
      {sourcePostNeeded ? (
        <p className="form-help">
          {words.sourcePostNeeded(
            wordsIn(COMPETITION_FIELD_WORDS, language).repost.originalPostUrl,
          )}
        </p>
      ) : null}
      {unreadGuidebooksLine === null ? null : <p className="form-help">{unreadGuidebooksLine}</p>}
      {websiteSkipLine === null ? null : <p className="form-help">{websiteSkipLine}</p>}
      {imageCutOff ? <p className="form-help">{words.imageCutOff}</p> : null}
      <div className="pf-editor-form-actions">
        {hasRowsToTick ? (
          <Button
            type="button"
            size="sm"
            disabled={nothingChecked}
            onClick={handOverCheckedRows}
            aria-describedby={nothingChecked ? `${headingId}-hint` : undefined}
          >
            {words.useButton}
          </Button>
        ) : null}
        <Button type="button" variant="outline" size="sm" onClick={onDismiss}>
          {words.dismissButton}
        </Button>
      </div>
      {hasRowsToTick && nothingChecked ? (
        <p className="form-help" id={`${headingId}-hint`}>
          {words.tickOneHint}
        </p>
      ) : null}
    </Panel>
  );
}

// A check of the reading: what the sources disagree on or leave unstated. It has no checkbox,
// because the reading proposes nothing for it.
export function ReadingCheckRowView({ row, help }: { row: CheckRow; help?: string }) {
  const words = useWords(AI_FILL_WORDS);
  return (
    <div className="repost-reading-row">
      <div className="repost-reading-detail">
        <p className="repost-reading-note">{row.label}</p>
        <span className="status-badge" data-status="closing">
          {words.checkBadge}
        </span>
        <ul className="repost-reading-list">
          {row.lines.map((line, index) => (
            <li key={`${index}-${line}`}>{line}</li>
          ))}
        </ul>
        {help === undefined ? null : <p className="form-help">{help}</p>}
      </div>
    </div>
  );
}

export function ReadingRowView({
  row,
  checked,
  onChange,
}: {
  row: ReadingRowDisplay;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const words = useWords(AI_FILL_WORDS);
  const detailId = useId();
  return (
    <div className="repost-reading-row">
      <CheckboxField
        className="pf-editor-check"
        checked={checked}
        aria-describedby={detailId}
        onChange={(event) => onChange(event.target.checked)}
      >
        {row.label}
      </CheckboxField>
      <div className="repost-reading-detail" id={detailId}>
        {row.replacesCurrent ? (
          <p className="repost-reading-note">{words.replacesCurrent}</p>
        ) : null}
        {row.needsCheck ? (
          <span className="status-badge" data-status="closing">
            {words.checkBadge}
          </span>
        ) : null}
        <ul className="repost-reading-list">
          {row.lines.map((line, index) => (
            <li key={`${index}-${line}`}>{line}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
