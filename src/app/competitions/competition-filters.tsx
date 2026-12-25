"use client";

import { useRef } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  CheckboxField,
  FilterDropdown,
  Icon,
  IconButton,
  RangeSlider,
  RemovableChip,
  SideScrollRow,
  Spinner,
  useToastLiftAbove,
  type FilterOption,
} from "@/components/ui";
import { competitionAudienceOptionsIn, formatAudienceLabels } from "@/lib/competitions/audiences";
import {
  competitionLocationOptionsIn,
  getCompetitionLocationLabel,
} from "@/lib/competitions/locations";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_LIST_WORDS } from "@/lib/language/words/competition-list-words";
import type { CompetitionAudience } from "@/server/db/schema";
import type { FilterSheetSection } from "./competition-filter-sheet";
import {
  FEE_HIGHEST,
  FEE_LOWEST,
  FEE_STEP,
  isFeeRangeNarrowed,
  type FeeRange,
} from "@/lib/competitions/fee-range";
import { isTeamRangeNarrowed } from "@/lib/competitions/team-range";
import {
  DEFAULT_SORT,
  describeFeeForSpeech,
  describeFeeRange,
  describeTeamRange,
  type FilterSelection,
} from "./search-params";

export const locationFilterOptionsIn = (language: AppLanguage): FilterOption[] => {
  const words = wordsIn(COMPETITION_LIST_WORDS, language);
  return [{ value: "", label: words.allLocations }, ...competitionLocationOptionsIn(language)];
};

// The default ("") hides competitions whose registration deadline has passed, so it is labelled
// for what it actually shows. "all" is the explicit opt-in that also surfaces finished
// competitions — their pages stay published, so they remain findable rather than disappearing.
export const statusFilterOptionsIn = (language: AppLanguage): FilterOption[] => {
  const words = wordsIn(COMPETITION_LIST_WORDS, language);
  return [
    { value: "", label: words.statusStillRunning },
    { value: "upcoming", label: words.statusUpcoming },
    { value: "open", label: words.statusOpen },
    { value: "closing", label: words.statusClosingSoon },
    { value: "closed", label: words.statusClosed },
    { value: "all", label: words.statusAll },
  ];
};

const SORT_CHOICES = [
  { value: "created_desc", wordKey: "sortNewest" },
  { value: "deadline_asc", wordKey: "sortNearestDeadline" },
  { value: "deadline_desc", wordKey: "sortFarthestDeadline" },
] as const;

export const sortFilterOptionsIn = (language: AppLanguage): FilterOption[] => {
  const words = wordsIn(COMPETITION_LIST_WORDS, language);
  return SORT_CHOICES.map(({ value, wordKey }) => ({ value, label: words[wordKey] }));
};

const OPEN_STATUS = "open";
const ONLINE_LOCATION = "online";

type AudienceChecklistProps = {
  idPrefix: string;
  ticked: readonly CompetitionAudience[];
  onToggle: (level: CompetitionAudience, isTicked: boolean) => void;
};

/** Umum ticked and fixed, then one tick box per level. Used by the filter panel. */
export function AudienceChecklist({ idPrefix, ticked, onToggle }: AudienceChecklistProps) {
  const language = useLanguage();
  const words = useWords(COMPETITION_LIST_WORDS);
  return (
    <div role="group" aria-label={words.audience} className="filter-checks">
      {competitionAudienceOptionsIn(language).map((option) =>
        option.value === "umum" ? (
          <CheckboxField key={option.value} id={`${idPrefix}-${option.value}`} checked disabled>
            {option.label}
          </CheckboxField>
        ) : (
          <CheckboxField
            key={option.value}
            id={`${idPrefix}-${option.value}`}
            checked={ticked.includes(option.value)}
            onChange={(event) => onToggle(option.value, event.target.checked)}
          >
            {option.label}
          </CheckboxField>
        ),
      )}
    </div>
  );
}

type FeeFilterControlsProps = {
  value: FeeRange;
  onChange: (range: FeeRange) => void;
};

/** The fee slider, from Gratis to Rp 250.000+. Used by the filter panel. */
export function FeeFilterControls({ value, onChange }: FeeFilterControlsProps) {
  const language = useLanguage();
  const words = useWords(COMPETITION_LIST_WORDS);
  return (
    <RangeSlider
      floor={FEE_LOWEST}
      ceiling={FEE_HIGHEST}
      step={FEE_STEP}
      value={value}
      onChange={onChange}
      label={words.fee}
      minHandleLabel={words.minimumFeeName}
      maxHandleLabel={words.maximumFeeName}
      summary={describeFeeRange(value, language)}
      describeValue={(amount) => describeFeeForSpeech(amount, language)}
    />
  );
}

export type SetFilter = {
  section: FilterSheetSection;
  // The filter in words, without the name of its section.
  value: string;
};

const labelOfOption = (options: FilterOption[], value: string): string =>
  options.find((option) => option.value === value)?.label ?? value;

const describePickedTopics = (topics: readonly string[], language: AppLanguage): string =>
  topics.map((topic) => getCompetitionTopicLabel(topic, language)).join(", ");

type TopicChipsProps = {
  topics: readonly string[];
  onRemove: (topic: string) => void;
};

/** One chip per picked topic, in the order picked. The close button of a chip takes its topic out of the filter. */
export function TopicChips({ topics, onRemove }: TopicChipsProps) {
  const language = useLanguage();
  const words = useWords(COMPETITION_LIST_WORDS);
  return topics.map((topic) => {
    const label = getCompetitionTopicLabel(topic, language);
    return (
      <RemovableChip
        key={topic}
        removeLabel={words.removeTopicName(label)}
        onRemove={() => onRemove(topic)}
      >
        {label}
      </RemovableChip>
    );
  });
}

/**
 * One entry per filter that is set, in the order of the panel's sections. Sort is a way of
 * ordering and not a filter, so it has no entry.
 */
export const listSetFilters = (selection: FilterSelection, language: AppLanguage): SetFilter[] => {
  const filters: SetFilter[] = [];
  if (selection.topic.length > 0) {
    filters.push({ section: "topic", value: describePickedTopics(selection.topic, language) });
  }
  if (isTeamRangeNarrowed(selection.teamRange)) {
    filters.push({ section: "team", value: describeTeamRange(selection.teamRange, language) });
  }
  if (selection.location !== "") {
    filters.push({
      section: "location",
      value: labelOfOption(locationFilterOptionsIn(language), selection.location),
    });
  }
  if (selection.audience.length > 0) {
    filters.push({
      section: "audience",
      value: formatAudienceLabels(selection.audience, language),
    });
  }
  if (isFeeRangeNarrowed(selection.feeRange)) {
    filters.push({ section: "fee", value: describeFeeRange(selection.feeRange, language) });
  }
  if (selection.status !== "") {
    const statusOptions = statusFilterOptionsIn(language);
    filters.push({ section: "status", value: labelOfOption(statusOptions, selection.status) });
  }
  return filters;
};

// A sort the list does not know is shown, and counted, as the default, like the Urutkan menu does.
const knownSort = (sort: string): string =>
  SORT_CHOICES.some((choice) => choice.value === sort) ? sort : DEFAULT_SORT;

/** The sort in words when it is not the default, else undefined. Sort has no entry in the list above. */
export const describeNonDefaultSort = (sort: string, language: AppLanguage): string | undefined => {
  const shownSort = knownSort(sort);
  if (shownSort === DEFAULT_SORT) return undefined;
  return labelOfOption(sortFilterOptionsIn(language), shownSort);
};

/** The phone bar's Urutkan button name: "Urutkan: " and the label of the sort in force. */
const describeSortButton = (sort: string, language: AppLanguage): string => {
  const sortLabel = labelOfOption(sortFilterOptionsIn(language), knownSort(sort));
  return wordsIn(COMPETITION_LIST_WORDS, language).sortButtonName(sortLabel);
};

/** The section the Filter pill opens the panel on: the first with a filter set, else Topik. */
export const sectionToOpenForFilterPill = (
  selection: FilterSelection,
  language: AppLanguage,
): FilterSheetSection => listSetFilters(selection, language)[0]?.section ?? "topic";

type FilterPillProps = {
  count: number;
  className: string;
  onClick: () => void;
};

// The Filter pill of the desktop row and of the phone bar. The number is how many filters are set,
// and the accessible name carries it so a screen reader does not hear a bare digit after "Filter".
function FilterPill({ count, className, onClick }: FilterPillProps) {
  const words = useWords(COMPETITION_LIST_WORDS);
  const hasSetFilters = count > 0;
  return (
    <button
      type="button"
      className={className}
      data-active={hasSetFilters ? "true" : undefined}
      aria-haspopup="dialog"
      aria-label={hasSetFilters ? words.filterWithCount(count) : undefined}
      onClick={onClick}
    >
      <Icon name="sliders" />
      {words.filter}
      {hasSetFilters ? (
        <span className="filter-count-badge" aria-hidden="true">
          {count}
        </span>
      ) : null}
    </button>
  );
}

type CompetitionFiltersProps = {
  selection: FilterSelection;
  // A filter change navigates, and this row is the control that owns that navigation, so it
  // carries the busy state while the next result set is being fetched.
  isPending?: boolean;
  onOpenSection: (section: FilterSheetSection) => void;
  onStatus: (value: string) => void;
  onLocation: (value: string) => void;
  onSort: (value: string) => void;
  onOpenPanel: () => void;
  onClearAll: () => void;
};

/**
 * The desktop row: the filled Filter pill that opens the panel with every filter comes first, then
 * Topik, Status and Lokasi, a trash button that shows while a filter is set, and the Urutkan
 * icon button at the right end. Topik opens the panel on its section, because a topic list is a
 * multi-select that a single-choice menu cannot hold. It never wraps. Where the screen is too
 * narrow for it, it is hidden and the bar at the bottom of the screen takes its place.
 */
export function CompetitionFilters({
  selection,
  isPending = false,
  onOpenSection,
  onStatus,
  onLocation,
  onSort,
  onOpenPanel,
  onClearAll,
}: CompetitionFiltersProps) {
  const language = useLanguage();
  const words = useWords(COMPETITION_LIST_WORDS);
  const setFilterCount = listSetFilters(selection, language).length;

  return (
    <div className="filter-toolbar-filters" aria-label={words.filtersName} aria-busy={isPending}>
      <FilterPill
        count={setFilterCount}
        className="filter-dropdown-trigger filter-toolbar-pill"
        onClick={onOpenPanel}
      />
      <button
        type="button"
        className="filter-dropdown-trigger"
        data-active={selection.topic.length > 0 ? "true" : undefined}
        aria-haspopup="dialog"
        onClick={() => onOpenSection("topic")}
      >
        <span className="filter-dropdown-trigger-label">
          {selection.topic.length > 0 ? words.topicWithCount(selection.topic.length) : words.topic}
        </span>
        <Icon name="chevron-down" className="filter-dropdown-chevron" />
      </button>
      <FilterDropdown
        label={words.status}
        options={statusFilterOptionsIn(language)}
        value={selection.status}
        onChange={onStatus}
      />
      <FilterDropdown
        label={words.location}
        options={locationFilterOptionsIn(language)}
        value={selection.location}
        onChange={onLocation}
      />
      {setFilterCount > 0 ? (
        <IconButton
          variant="outline"
          icon="trash"
          label={words.clearAllFiltersButton}
          onClick={onClearAll}
        />
      ) : null}
      <div className="filter-toolbar-sort">
        <FilterDropdown
          label={words.sort}
          options={sortFilterOptionsIn(language)}
          value={selection.sort}
          onChange={onSort}
          align="end"
          triggerIcon="arrow-up-down"
        />
      </div>
    </div>
  );
}

type CompetitionPhoneFiltersProps = {
  selection: FilterSelection;
  isPending?: boolean;
  onOpenPanel: () => void;
  onOpenSection: (section: FilterSheetSection) => void;
  onRemoveTopic: (topic: string) => void;
  onToggleOpenStatus: () => void;
  onToggleOnlineLocation: () => void;
};

/**
 * The phone filter bar, pinned to the bottom of the screen: the Filter pill stays at its left end
 * and the Urutkan icon button and three quick chips scroll sideways beside it. It is hidden where
 * the desktop row shows.
 */
export function CompetitionPhoneFilters({
  selection,
  isPending = false,
  onOpenPanel,
  onOpenSection,
  onRemoveTopic,
  onToggleOpenStatus,
  onToggleOnlineLocation,
}: CompetitionPhoneFiltersProps) {
  const isOpenStatusOn = selection.status === OPEN_STATUS;
  const isOnlineLocationOn = selection.location === ONLINE_LOCATION;
  const isSortSet = knownSort(selection.sort) !== DEFAULT_SORT;
  const barRef = useRef<HTMLDivElement>(null);
  const language = useLanguage();
  const words = useWords(COMPETITION_LIST_WORDS);
  useToastLiftAbove(barRef, true);

  return (
    <div ref={barRef} className="filter-phone glass-chrome" aria-busy={isPending}>
      <FilterPill
        count={listSetFilters(selection, language).length}
        className="action-chip filter-phone-pill"
        onClick={onOpenPanel}
      />
      <SideScrollRow className="filter-phone-row">
        <IconButton
          variant="outline"
          icon="arrow-up-down"
          label={describeSortButton(selection.sort, language)}
          data-active={isSortSet ? "true" : undefined}
          aria-haspopup="dialog"
          onClick={() => onOpenSection("sort")}
        />
        <button type="button" className="action-chip" onClick={() => onOpenSection("topic")}>
          {words.topic}
        </button>
        <TopicChips topics={selection.topic} onRemove={onRemoveTopic} />
        <button
          type="button"
          className="action-chip"
          aria-pressed={isOpenStatusOn}
          data-selected={isOpenStatusOn ? "true" : undefined}
          onClick={onToggleOpenStatus}
        >
          {words.statusOpen}
        </button>
        <button
          type="button"
          className="action-chip"
          aria-pressed={isOnlineLocationOn}
          data-selected={isOnlineLocationOn ? "true" : undefined}
          onClick={onToggleOnlineLocation}
        >
          {getCompetitionLocationLabel(ONLINE_LOCATION, language)}
        </button>
      </SideScrollRow>
      {isPending ? <Spinner size="sm" /> : null}
    </div>
  );
}
