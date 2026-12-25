"use client";

import { useState, type ReactNode } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Button,
  Icon,
  IconButton,
  RangeSlider,
  optionMatchesQuery,
  type FilterOption,
} from "@/components/ui";
import { useModal } from "@/components/ui/primitives";
import { audienceFilterLevels } from "@/lib/competitions/audiences";
import { TEAM_SIZE_HIGHEST, TEAM_SIZE_LOWEST } from "@/lib/competitions/team-range";
import { isCompetitionTopic } from "@/lib/competitions/topics";
import { COMPETITION_LIST_WORDS } from "@/lib/language/words/competition-list-words";
import type { CompetitionAudience } from "@/server/db/schema";
import {
  AudienceChecklist,
  FeeFilterControls,
  describeNonDefaultSort,
  listSetFilters,
} from "./competition-filters";
import {
  DEFAULT_FILTER_SELECTION,
  describeTeamRange,
  describeTeamSizeForSpeech,
  type FilterSelection,
} from "./search-params";

export type FilterSheetSection =
  | "topic"
  | "team"
  | "location"
  | "audience"
  | "fee"
  | "status"
  | "sort";

type OptionChoiceListProps = {
  label: string;
  options: FilterOption[];
  value: string;
  onChange: (value: string) => void;
  // Marks the selected option as where focus lands when the panel opens on this section.
  takesOpeningFocus?: boolean;
};

function OptionChoiceList({
  label,
  options,
  value,
  onChange,
  takesOpeningFocus = false,
}: OptionChoiceListProps) {
  return (
    <div role="radiogroup" aria-label={label} className="filter-sheet-options">
      {options.map((option) => {
        const isSelected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={isSelected}
            className="filter-dropdown-option filter-sheet-option"
            data-selected={isSelected ? "true" : undefined}
            data-modal-focus={takesOpeningFocus && isSelected ? "main" : undefined}
            onClick={() => onChange(option.value)}
          >
            <span>{option.label}</span>
            <span className="filter-dropdown-option-check" aria-hidden="true">
              {isSelected ? <Icon name="check" /> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

type OptionMultiChoiceListProps = {
  label: string;
  options: FilterOption[];
  values: readonly string[];
  onToggle: (value: string) => void;
};

function OptionMultiChoiceList({ label, options, values, onToggle }: OptionMultiChoiceListProps) {
  return (
    <div role="group" aria-label={label} className="filter-sheet-options">
      {options.map((option) => {
        const isSelected = values.includes(option.value);
        return (
          <button
            key={option.value}
            type="button"
            role="checkbox"
            aria-checked={isSelected}
            className="filter-dropdown-option filter-sheet-option"
            data-selected={isSelected ? "true" : undefined}
            onClick={() => onToggle(option.value)}
          >
            <span>{option.label}</span>
            <span className="filter-dropdown-option-check" aria-hidden="true">
              {isSelected ? <Icon name="check" /> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

type TopicChoiceProps = {
  options: FilterOption[];
  values: readonly string[];
  onToggle: (value: string) => void;
  takesOpeningFocus: boolean;
};

function TopicChoice({ options, values, onToggle, takesOpeningFocus }: TopicChoiceProps) {
  const [query, setQuery] = useState("");
  const words = useWords(COMPETITION_LIST_WORDS);
  const shownOptions = options.filter((option) => optionMatchesQuery(option, query));

  return (
    <div className="filter-sheet-category">
      <input
        type="text"
        className="form-input"
        placeholder={words.topicSearchPlaceholder}
        aria-label={words.topicSearchName}
        autoComplete="off"
        data-modal-focus={takesOpeningFocus ? "main" : undefined}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {shownOptions.length > 0 ? (
        <OptionMultiChoiceList
          label={words.topic}
          options={shownOptions}
          values={values}
          onToggle={onToggle}
        />
      ) : (
        <p className="filter-dropdown-empty" role="status">
          {words.noTopicFound}
        </p>
      )}
    </div>
  );
}

type CompetitionFilterSheetProps = {
  initial: FilterSelection;
  topicOptions: FilterOption[];
  locationOptions: FilterOption[];
  statusOptions: FilterOption[];
  sortOptions: FilterOption[];
  // The one section that is open when the panel opens.
  openAtSection: FilterSheetSection;
  // The section whose opening target takes focus when the panel opens, for a panel opened from the
  // chip of that section. Absent leaves focus where the pop-up puts it.
  focusSection?: FilterSheetSection;
  onApply: (selection: FilterSelection) => void;
};

type CollapsibleSectionProps = {
  id: FilterSheetSection;
  title: string;
  // The section's current filter in words, shown after its name. Absent when nothing is set.
  value: string | undefined;
  isOpen: boolean;
  onToggle: (id: FilterSheetSection) => void;
  children: ReactNode;
};

// A closed section keeps its content in the page, hidden, so what was typed in it survives a
// collapse and the open section is the only one a reader can reach.
function CollapsibleSection({
  id,
  title,
  value,
  isOpen,
  onToggle,
  children,
}: CollapsibleSectionProps) {
  const headerId = `filter-sheet-${id}-header`;
  const panelId = `filter-sheet-${id}-panel`;

  return (
    <section className="filter-sheet-section">
      <h3 className="filter-sheet-heading">
        <button
          id={headerId}
          type="button"
          className="filter-sheet-toggle"
          aria-expanded={isOpen}
          aria-controls={panelId}
          onClick={() => onToggle(id)}
        >
          <span>
            {title}
            {value ? <span className="filter-sheet-value"> · {value}</span> : null}
          </span>
          <Icon name="chevron-down" className="filter-sheet-chevron" />
        </button>
      </h3>
      <div id={panelId} hidden={!isOpen}>
        {children}
      </div>
    </section>
  );
}

/**
 * The filter panel, drawn inside the full-height pop-up: a drawer on desktop and the whole screen
 * on a phone. It edits a copy of the filters, so nothing reaches the address until "Terapkan",
 * and closing or Esc throws the copy away. It makes no request of its own: applying hands the copy
 * to the page, which closes the panel and shows the loading itself. One section is open at a time.
 */
export function CompetitionFilterSheet({
  initial,
  topicOptions,
  locationOptions,
  statusOptions,
  sortOptions,
  openAtSection,
  focusSection,
  onApply,
}: CompetitionFilterSheetProps) {
  const { closeModal } = useModal();
  const [draft, setDraft] = useState(initial);
  const [openSection, setOpenSection] = useState<FilterSheetSection | null>(openAtSection);
  const language = useLanguage();
  const words = useWords(COMPETITION_LIST_WORDS);
  const setFilters = listSetFilters(draft, language);

  const toggleAudienceLevel = (level: CompetitionAudience, isTicked: boolean) => {
    const next = isTicked ? [...draft.audience, level] : draft.audience.filter((i) => i !== level);
    setDraft({ ...draft, audience: audienceFilterLevels(next) });
  };

  const toggleTopic = (topic: string) => {
    if (!isCompetitionTopic(topic)) return;
    const isPicked = draft.topic.includes(topic);
    const next = isPicked ? draft.topic.filter((item) => item !== topic) : [...draft.topic, topic];
    setDraft({ ...draft, topic: next });
  };

  const clearEveryFilter = () => {
    setDraft((current) => ({ ...DEFAULT_FILTER_SELECTION, sort: current.sort }));
  };

  const toggleSection = (id: FilterSheetSection) => {
    setOpenSection((current) => (current === id ? null : id));
  };

  const valueOfSection = (id: FilterSheetSection): string | undefined =>
    setFilters.find((filter) => filter.section === id)?.value;

  const sectionProps = (id: FilterSheetSection, title: string) => ({
    id,
    title,
    value: id === "sort" ? describeNonDefaultSort(draft.sort, language) : valueOfSection(id),
    isOpen: openSection === id,
    onToggle: toggleSection,
  });

  return (
    <div className="filter-sheet">
      <header className="filter-sheet-header">
        <h2 className="filter-sheet-title">{words.filter}</h2>
        <div className="filter-sheet-header-actions">
          <IconButton
            variant="plain"
            icon="trash"
            label={words.clearAllFiltersButton}
            onClick={clearEveryFilter}
          />
          <IconButton variant="plain" icon="close" label={words.closeButton} onClick={closeModal} />
        </div>
      </header>

      <div className="filter-sheet-body">
        <CollapsibleSection {...sectionProps("topic", words.topic)}>
          <TopicChoice
            options={topicOptions}
            values={draft.topic}
            onToggle={toggleTopic}
            takesOpeningFocus={focusSection === "topic"}
          />
        </CollapsibleSection>

        <CollapsibleSection {...sectionProps("team", words.teamSize)}>
          <RangeSlider
            floor={TEAM_SIZE_LOWEST}
            ceiling={TEAM_SIZE_HIGHEST}
            value={draft.teamRange}
            onChange={(teamRange) => setDraft((current) => ({ ...current, teamRange }))}
            label={words.teamSize}
            minHandleLabel={words.minimumTeamSizeName}
            maxHandleLabel={words.maximumTeamSizeName}
            summary={describeTeamRange(draft.teamRange, language)}
            describeValue={(size) => describeTeamSizeForSpeech(size, language)}
          />
        </CollapsibleSection>

        <CollapsibleSection {...sectionProps("location", words.location)}>
          <OptionChoiceList
            label={words.location}
            options={locationOptions}
            value={draft.location}
            onChange={(location) => setDraft({ ...draft, location })}
          />
        </CollapsibleSection>

        <CollapsibleSection {...sectionProps("audience", words.audience)}>
          <AudienceChecklist
            idPrefix="filter-sheet-audience"
            ticked={draft.audience}
            onToggle={toggleAudienceLevel}
          />
        </CollapsibleSection>

        <CollapsibleSection {...sectionProps("fee", words.fee)}>
          <FeeFilterControls
            value={draft.feeRange}
            onChange={(feeRange) => setDraft((current) => ({ ...current, feeRange }))}
          />
        </CollapsibleSection>

        <CollapsibleSection {...sectionProps("status", words.status)}>
          <OptionChoiceList
            label={words.status}
            options={statusOptions}
            value={draft.status}
            onChange={(status) => setDraft({ ...draft, status })}
          />
        </CollapsibleSection>

        <CollapsibleSection {...sectionProps("sort", words.sort)}>
          <OptionChoiceList
            label={words.sort}
            options={sortOptions}
            value={draft.sort}
            onChange={(sort) => setDraft({ ...draft, sort })}
            takesOpeningFocus={focusSection === "sort"}
          />
        </CollapsibleSection>
      </div>

      <footer className="filter-sheet-footer">
        <Button variant="primary" size="lg" fullWidth onClick={() => onApply(draft)}>
          {words.applyButton}
        </Button>
      </footer>
    </div>
  );
}
