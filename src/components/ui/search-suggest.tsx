"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useWords } from "@/components/language/use-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import { Button, IconButton } from "./button";
import { Icon } from "./icon";
import { nextActiveIndex } from "./list-keys";

export type SearchSuggestion = {
  id: string;
  label: string;
  // What the suggestion is, such as Institusi or Lomba, shown as a small tag before it.
  kind: string;
  detail?: string;
};

// By default suggestions open after two typed letters and show at most eight (ruled with the
// feature notes).
const DEFAULT_MIN_LETTERS = 2;
const DEFAULT_MAX_SUGGESTIONS = 8;

/**
 * A search field that suggests matches while typing. Enter or Cari searches the typed text, and
 * picking a suggestion searches for that one entry. The caller finds the suggestions for the
 * typed text and decides what a search does to its list.
 */
export function SearchSuggest({
  label,
  placeholder,
  value,
  onValueChange,
  suggestions,
  onSearch,
  onPick,
  onClear,
  searching = false,
  suggestionsLoading = false,
  minLetters = DEFAULT_MIN_LETTERS,
  maxSuggestions = DEFAULT_MAX_SUGGESTIONS,
  maxLength,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onValueChange: (value: string) => void;
  suggestions: readonly SearchSuggestion[];
  onSearch: (query: string) => void;
  onPick: (suggestion: SearchSuggestion) => void;
  onClear: () => void;
  searching?: boolean;
  // True while the suggestions for the latest typed words are still being read.
  suggestionsLoading?: boolean;
  // The typed letters it takes to open the list, and the most suggestions it shows.
  minLetters?: number;
  maxSuggestions?: number;
  // The most characters the field takes, for a caller whose search reads no more.
  maxLength?: number;
}) {
  const inputId = useId();
  const listId = useId();
  const optionIdPrefix = useId();
  const words = useWords(UI_WORDS).searchSuggest;
  const rootRef = useRef<HTMLFormElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const hasEnoughLetters = value.trim().length >= minLetters;
  const shown = hasEnoughLetters ? suggestions.slice(0, maxSuggestions) : [];
  const isListShown = isOpen && hasEnoughLetters;
  const activeSuggestion = isListShown ? shown[activeIndex] : undefined;

  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setIsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePress);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePress);
  }, [isOpen]);

  const pick = (suggestion: SearchSuggestion) => {
    setIsOpen(false);
    setActiveIndex(-1);
    onPick(suggestion);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsOpen(false);
    onSearch(value.trim());
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const moved = nextActiveIndex(event.key, activeIndex, shown.length);
    if (moved !== null) {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex(moved);
      return;
    }
    if (event.key === "Enter" && activeSuggestion) {
      event.preventDefault();
      pick(activeSuggestion);
      return;
    }
    if (event.key === "Escape" && isListShown) {
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(false);
    }
  };

  return (
    <form ref={rootRef} role="search" noValidate className="search-suggest" onSubmit={submit}>
      <label className="form-label" htmlFor={inputId}>
        {label}
      </label>
      <div className="search-suggest-field">
        <Icon name="search" className="search-suggest-icon" aria-hidden="true" />
        <input
          id={inputId}
          type="text"
          role="combobox"
          className="form-input search-suggest-input"
          placeholder={placeholder}
          autoComplete="off"
          maxLength={maxLength}
          value={value}
          aria-expanded={isListShown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            activeSuggestion ? `${optionIdPrefix}-${activeSuggestion.id}` : undefined
          }
          onChange={(event) => {
            onValueChange(event.target.value);
            setActiveIndex(-1);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
        />
        <div className="search-suggest-actions">
          {value === "" ? null : (
            <IconButton
              icon="close"
              label={words.clearButtonName}
              variant="plain"
              onClick={() => {
                setIsOpen(false);
                onClear();
              }}
            />
          )}
          <Button type="submit" size="sm" loading={searching}>
            {words.submitButton}
          </Button>
        </div>
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="search-suggest-list"
          hidden={!isListShown}
        >
          {shown.map((suggestion, index) => (
            <li
              key={suggestion.id}
              id={`${optionIdPrefix}-${suggestion.id}`}
              role="option"
              aria-selected={index === activeIndex}
              data-active={index === activeIndex ? "true" : undefined}
              className="search-suggest-option"
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => pick(suggestion)}
            >
              <span className="search-suggest-kind">{suggestion.kind}</span>
              <span className="search-suggest-text">
                <span className="search-suggest-label">{suggestion.label}</span>
                {suggestion.detail ? (
                  <span className="search-suggest-detail">{suggestion.detail}</span>
                ) : null}
              </span>
            </li>
          ))}
          {shown.length === 0 ? (
            <li className="search-suggest-empty" role="presentation">
              {suggestionsLoading ? words.searching : words.noMatch}
            </li>
          ) : null}
        </ul>
      </div>
    </form>
  );
}
