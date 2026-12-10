"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Feedback,
  FormLabelText,
  Icon,
  InfoHint,
  TagChoiceChip,
  nextActiveIndex,
  optionMatchesQuery,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  describePartLoadFailure,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import { PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON } from "@/lib/competitions/publish-locks";
import {
  COMPETITION_TOPIC_OPTIONS,
  getCompetitionTopicLabel,
  MAX_COMPETITION_TOPICS,
} from "@/lib/competitions/topics";
import { CONTACT_REQUIRED_TO_SAVE_MESSAGE } from "@/lib/competitions/competition-contacts";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

const SAVE_ERROR_COPY: Partial<Record<string, string>> = {
  competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
  competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
  forbidden: "Anda tidak memiliki akses ke kompetisi institusi ini.",
  competition_topics_invalid: "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  competition_topics_invalid_value: "Pilih topik dari daftar yang tersedia.",
  competition_topics_duplicate: "Satu topik hanya dapat dipilih sekali.",
  competition_topics_too_many: "Maksimal 5 topik.",
  competition_public_edit_blocked_trust_removed: PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON,
};

const SAVE_FALLBACK = "Gagal menyimpan topik. Coba lagi.";

/** Replaces the competition's topics. A refusal or a failed request comes back as the error text. */
export const saveCompetitionTopics = async (
  expectedUserId: string,
  competitionId: string,
  topics: string[],
): Promise<CompetitionPartSaveResult> => {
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
      return { ok: false, errorMessage: errorMessageFor(code, SAVE_ERROR_COPY, SAVE_FALLBACK) };
    }
    return { ok: true };
  } catch {
    return { ok: false, errorMessage: "Gagal menyimpan topik karena gangguan koneksi." };
  }
};

const TopicsSection = ({ children }: { children: ReactNode }) => (
  <section className="content-section tag-section stack-md">
    <div className="stack-xs">
      <h2 className="section-title">Topik</h2>
      <p className="form-help">Pilih 1 sampai 5 topik. Topik pertama tampil sebagai label utama.</p>
    </div>
    {children}
  </section>
);

export const TopicCheckboxes = ({
  picked,
  onToggle,
}: {
  picked: readonly string[];
  onToggle: (topic: string) => void;
}) => {
  const isAtLimit = picked.length >= MAX_COMPETITION_TOPICS;
  return (
    <div className="stack-sm">
      <div className="tag-choice-list">
        {COMPETITION_TOPIC_OPTIONS.map((option) => {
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
              {isPicked ? <span className="sr-only">(topik ke-{pickIndex + 1})</span> : null}
            </TagChoiceChip>
          );
        })}
      </div>
      {isAtLimit ? (
        <p className="form-help" role="status">
          Maksimal {MAX_COMPETITION_TOPICS} topik.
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
  const listId = useId();
  const optionIdPrefix = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const isAtLimit = picked.length >= MAX_COMPETITION_TOPICS;
  const shownOptions = COMPETITION_TOPIC_OPTIONS.filter((option) =>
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
                const label = getCompetitionTopicLabel(topic);
                return (
                  <li key={topic} className="topic-picker-chip">
                    <span className="topic-picker-order" aria-hidden="true">
                      {index + 1}
                    </span>
                    {label}
                    <button
                      type="button"
                      className="topic-picker-remove"
                      aria-label={`Hapus topik ${label}`}
                      onClick={() => toggle(topic)}
                    >
                      <Icon name="close" size="sm" />
                    </button>
                  </li>
                );
              })}
            </ol>
          ) : null}
          <input
            type="text"
            role="combobox"
            className="topic-picker-search"
            placeholder="Cari topik"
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
          aria-label={isOpen ? "Tutup daftar topik" : "Buka daftar topik"}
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
            Topik tidak ditemukan.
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

const TOPIC_MAIN_LABEL_HINT = "Topik pertama tampil sebagai label utama.";

/** The line above a topic picker: the pick range with its hint, and the count picked so far. */
export const TopicFieldHead = ({ pickedCount }: { pickedCount: number }) => (
  <div className="cabang-topic-head">
    <span className="form-label-row">
      <span className="form-help">{`Pilih 1–${MAX_COMPETITION_TOPICS}`}</span>
      <InfoHint text={TOPIC_MAIN_LABEL_HINT} />
    </span>
    <span className="form-counter">{`${pickedCount}/${MAX_COMPETITION_TOPICS}`}</span>
  </div>
);

const ControlledTopicsEditor = ({
  value,
  onChange,
}: Omit<ControlledTopicsProps, "competitionId">) => {
  const labelId = useId();
  return (
    <div className="form-field">
      <FormLabelText id={labelId} required>
        Topik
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

  const loadTopics = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(`/api/v1/competitions/${competitionId}/topics`, {
        cache: "no-store",
        credentials: "include",
      });
      if (!response.ok) {
        addToast({ type: "error", message: "Gagal memuat topik." });
        return;
      }
      const { topics } = (await response.json()) as { topics: string[] };
      setPicked(topics);
      setSavedTopics(topics);
      setHasLoaded(true);
    } catch {
      addToast({ type: "error", message: "Gagal memuat topik." });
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
    const result = await saveCompetitionTopics(expectedUserId, competitionId, sentTopics);
    if (result.ok) setSavedTopics(sentTopics);
    return result;
  };

  useCompetitionEditorPart("topics", isDirty, saveTopics);

  return (
    <TopicsSection>
      {isLoading ? (
        <p className="muted-copy">Memuat topik…</p>
      ) : !hasLoaded ? (
        <Feedback tone="error">{describePartLoadFailure("topics")}</Feedback>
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
