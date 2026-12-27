"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Feedback,
  FormLabelText,
  Icon,
  InfoHint,
  TagChoiceChip,
  nextActiveIndex,
  optionMatchesQuery,
  RemovableChip,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  describePartLoadFailure,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import {
  competitionTopicOptionsIn,
  getCompetitionTopicLabel,
  MAX_COMPETITION_TOPICS,
} from "@/lib/competitions/topics";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

/** Replaces the competition's topics. A refusal or a failed request comes back as the error text. */
export const saveCompetitionTopics = async (
  expectedUserId: string,
  competitionId: string,
  topics: string[],
  language: AppLanguage,
): Promise<CompetitionPartSaveResult> => {
  const words = wordsIn(COMPETITION_SECTION_WORDS, language).topics;
  try {
    const response = await sessionFetch(
      expectedUserId,
      `/api/v1/competitions/${competitionId}/topics`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ topics }),
      },
    );
    if (!response.ok) {
      const code = await readErrorCode(response);
      return {
        ok: false,
        errorMessage: errorMessageFor(code, words.saveRefusals, words.saveFallback, language),
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, errorMessage: words.networkFailed };
  }
};

const TopicsSection = ({ children }: { children: ReactNode }) => {
  const words = useWords(COMPETITION_SECTION_WORDS).topics;
  return (
    <section className="content-section tag-section stack-md">
      <div className="stack-xs">
        <h2 className="section-title">{words.heading}</h2>
        <p className="form-help">{words.help}</p>
      </div>
      {children}
    </section>
  );
};

export const TopicCheckboxes = ({
  picked,
  onToggle,
}: {
  picked: readonly string[];
  onToggle: (topic: string) => void;
}) => {
  const language = useLanguage();
  const words = useWords(COMPETITION_SECTION_WORDS).topics;
  const isAtLimit = picked.length >= MAX_COMPETITION_TOPICS;
  return (
    <div className="stack-sm">
      <div className="tag-choice-list">
        {competitionTopicOptionsIn(language).map((option) => {
          const pickIndex = picked.indexOf(option.value);
          const isPicked = pickIndex !== -1;
          return (
            <TagChoiceChip
              key={option.value}
              checked={isPicked}
              disabled={isAtLimit && !isPicked}
              onChange={() => onToggle(option.value)}
            >
              {isPicked ? (
                <span className="tag-choice-chip-order" aria-hidden="true">
                  {pickIndex + 1}
                </span>
              ) : null}
              {option.label}
              {isPicked ? <span className="sr-only">{words.pickOrder(pickIndex + 1)}</span> : null}
            </TagChoiceChip>
          );
        })}
      </div>
      {isAtLimit ? (
        <p className="form-help" role="status">
          {words.atLimit(MAX_COMPETITION_TOPICS)}
        </p>
      ) : null}
    </div>
  );
};

// Arrow keys move through the shown options, Enter toggles the active one, Escape closes the list,
// and Backspace in an empty search drops the last chip.
/**
 * The topic field of a cabang: the picked topics as numbered chips inside one field, and a list
 * under it that narrows as the organiser types. The first chip is the main label, and removing a
 * chip renumbers the rest.
 */
export const TopicPicker = ({
  picked,
  onChange,
  labelId,
  describedBy,
  invalid = false,
}: {
  picked: readonly string[];
  onChange: (topics: string[]) => void;
  labelId: string;
  describedBy?: string;
  invalid?: boolean;
}) => {
  const language = useLanguage();
  const words = useWords(COMPETITION_SECTION_WORDS).topics;
  const listId = useId();
  const optionIdPrefix = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const isAtLimit = picked.length >= MAX_COMPETITION_TOPICS;
  const shownOptions = competitionTopicOptionsIn(language).filter((option) =>
    optionMatchesQuery(option, query),
  );
  const activeOption = isOpen ? shownOptions[activeIndex] : undefined;

  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setIsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePress);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePress);
  }, [isOpen]);

  const toggle = (topic: string) => onChange(togglePicked(picked, topic));

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const moved = nextActiveIndex(event.key, activeIndex, shownOptions.length);
    if (moved !== null) {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex(moved);
      return;
    }
    if (event.key === "Enter" && isOpen && activeOption) {
      event.preventDefault();
      const isDisabled = isAtLimit && !picked.includes(activeOption.value);
      if (!isDisabled) toggle(activeOption.value);
      return;
    }
    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(false);
      return;
    }
    if (event.key === "Backspace" && query === "" && picked.length > 0) {
      onChange(picked.slice(0, -1));
    }
  };

  return (
    <div className="topic-picker" ref={rootRef} data-open={isOpen ? "true" : undefined}>
      <div className="topic-picker-field" aria-invalid={invalid ? true : undefined}>
        <div className="topic-picker-entry">
          {picked.length > 0 ? (
            <ol className="topic-picker-chips">
              {picked.map((topic, index) => {
                const label = getCompetitionTopicLabel(topic, language);
                return (
                  <li key={topic}>
                    <RemovableChip
                      leading={
                        <span className="topic-picker-order" aria-hidden="true">
                          {index + 1}
                        </span>
                      }
                      removeLabel={words.removeName(label)}
                      onRemove={() => toggle(topic)}
                    >
                      {label}
                    </RemovableChip>
                  </li>
                );
              })}
            </ol>
          ) : null}
          <input
            type="text"
            role="combobox"
            className="topic-picker-search"
            placeholder={words.searchPlaceholder}
            value={query}
            aria-labelledby={labelId}
            aria-describedby={describedBy}
            aria-expanded={isOpen}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={
              activeOption ? `${optionIdPrefix}-${activeOption.value}` : undefined
            }
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
              setIsOpen(true);
            }}
            onFocus={() => setIsOpen(true)}
            onKeyDown={handleKeyDown}
          />
        </div>
        <button
          type="button"
          className="topic-picker-toggle"
          aria-label={isOpen ? words.closeListName : words.openListName}
          tabIndex={-1}
          onClick={() => setIsOpen((open) => !open)}
        >
          <Icon name="chevron-down" size="sm" />
        </button>
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-multiselectable="true"
        aria-labelledby={labelId}
        className="topic-picker-list"
        hidden={!isOpen}
      >
        {shownOptions.map((option, index) => {
          const isPicked = picked.includes(option.value);
          const isDisabled = isAtLimit && !isPicked;
          return (
            <li
              key={option.value}
              id={`${optionIdPrefix}-${option.value}`}
              role="option"
              aria-selected={isPicked}
              aria-disabled={isDisabled ? true : undefined}
              data-active={index === activeIndex ? "true" : undefined}
              className="topic-picker-option"
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                if (!isDisabled) toggle(option.value);
              }}
            >
              <span className="topic-picker-check" aria-hidden="true">
                {isPicked ? <Icon name="check" size="sm" /> : null}
              </span>
              {option.label}
            </li>
          );
        })}
        {shownOptions.length === 0 ? (
          <li className="topic-picker-empty" role="presentation">
            {words.noMatch}
          </li>
        ) : null}
      </ul>
    </div>
  );
};

export const togglePicked = (picked: readonly string[], topic: string): string[] => {
  if (picked.includes(topic)) return picked.filter((item) => item !== topic);
  if (picked.length >= MAX_COMPETITION_TOPICS) return [...picked];
  return [...picked, topic];
};

type StoredTopicsProps = { competitionId: string; expectedUserId: string };

// A competition that does not exist yet has nothing to load or save, so its creator holds the topics.
type ControlledTopicsProps = {
  competitionId?: undefined;
  value: string[];
  onChange: (topics: string[]) => void;
};

export const CompetitionTopicsEditor = (props: StoredTopicsProps | ControlledTopicsProps) => {
  if (props.competitionId === undefined) {
    return <ControlledTopicsEditor value={props.value} onChange={props.onChange} />;
  }
  return (
    <StoredTopicsEditor competitionId={props.competitionId} expectedUserId={props.expectedUserId} />
  );
};

/** The line above a topic picker: the pick range with its hint, and the count picked so far. */
export const TopicFieldHead = ({ pickedCount }: { pickedCount: number }) => {
  const words = useWords(COMPETITION_SECTION_WORDS).topics;
  return (
    <div className="cabang-topic-head">
      <span className="form-label-row">
        <span className="form-help">{words.pickRange(MAX_COMPETITION_TOPICS)}</span>
        <InfoHint text={words.mainLabelHint} />
      </span>
      <span className="form-counter">{`${pickedCount}/${MAX_COMPETITION_TOPICS}`}</span>
    </div>
  );
};

const ControlledTopicsEditor = ({
  value,
  onChange,
}: Omit<ControlledTopicsProps, "competitionId">) => {
  const words = useWords(COMPETITION_SECTION_WORDS).topics;
  const labelId = useId();
  return (
    <div className="form-field">
      <FormLabelText id={labelId} required>
        {words.heading}
      </FormLabelText>
      <TopicFieldHead pickedCount={value.length} />
      <TopicPicker picked={value} onChange={onChange} labelId={labelId} />
    </div>
  );
};

const sameTopicsInOrder = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((topic, index) => topic === b[index]);

const StoredTopicsEditor = ({ competitionId, expectedUserId }: StoredTopicsProps) => {
  const { addToast } = useToast();
  const [picked, setPicked] = useState<string[]>([]);
  const [savedTopics, setSavedTopics] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const language = useLanguage();
  const words = useWords(COMPETITION_SECTION_WORDS).topics;
  // The loader reads the language from here, so a change of language does not load the topics again.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });

  const loadTopics = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(`/api/v1/competitions/${competitionId}/topics`, {
        cache: "no-store",
        credentials: "include",
      });
      if (!response.ok) {
        const { loadFailed } = wordsIn(COMPETITION_SECTION_WORDS, languageRef.current).topics;
        addToast({ type: "error", message: loadFailed });
        return;
      }
      const { topics } = (await response.json()) as { topics: string[] };
      setPicked(topics);
      setSavedTopics(topics);
      setHasLoaded(true);
    } catch {
      const { loadFailed } = wordsIn(COMPETITION_SECTION_WORDS, languageRef.current).topics;
      addToast({ type: "error", message: loadFailed });
    } finally {
      setIsLoading(false);
    }
  }, [competitionId, addToast]);

  useEffect(() => {
    void loadTopics();
  }, [loadTopics]);

  const isDirty = !sameTopicsInOrder(picked, savedTopics);

  const saveTopics = async (): Promise<CompetitionPartSaveResult> => {
    const sentTopics = [...picked];
    const result = await saveCompetitionTopics(expectedUserId, competitionId, sentTopics, language);
    if (result.ok) setSavedTopics(sentTopics);
    return result;
  };

  useCompetitionEditorPart("topics", isDirty, saveTopics);

  return (
    <TopicsSection>
      {isLoading ? (
        <p className="muted-copy">{words.loadingLine}</p>
      ) : !hasLoaded ? (
        <Feedback tone="error">{describePartLoadFailure("topics", language)}</Feedback>
      ) : (
        <div className="stack-md">
          <TopicCheckboxes
            picked={picked}
            onToggle={(topic) => setPicked(togglePicked(picked, topic))}
          />
        </div>
      )}
    </TopicsSection>
  );
};
