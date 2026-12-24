"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Spinner } from "@/components/ui";
import { APP_LANGUAGES, type AppLanguage } from "@/lib/language/app-languages";
import {
  LANGUAGE_COOKIE_MAX_AGE_SECONDS,
  LANGUAGE_COOKIE_NAME,
} from "@/lib/language/language-cookie";
import { LANGUAGE_SWITCH_WORDS } from "@/lib/language/words/language-switch-words";
import { useLanguage } from "./language-context";
import { useWords } from "./use-words";

const OPTION_LETTERS: Record<AppLanguage, string> = { id: "ID", en: "EN" };

function saveLanguageCookie(language: AppLanguage) {
  document.cookie = [
    `${LANGUAGE_COOKIE_NAME}=${language}`,
    "path=/",
    `max-age=${LANGUAGE_COOKIE_MAX_AGE_SECONDS}`,
    "SameSite=Lax",
  ].join("; ");
}

export function LanguageSwitch() {
  const router = useRouter();
  const language = useLanguage();
  const words = useWords(LANGUAGE_SWITCH_WORDS);
  const [isRebuildingPage, startRebuildingPage] = useTransition();

  function chooseLanguage(choice: AppLanguage) {
    if (choice === language) return;
    saveLanguageCookie(choice);
    startRebuildingPage(() => router.refresh());
  }

  return (
    <div role="radiogroup" aria-label={words.controlName} className="segmented-choice">
      {APP_LANGUAGES.map((option) => {
        const isChosen = option === language;
        const isAwaited = isRebuildingPage && !isChosen;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={isChosen}
            aria-label={words.optionNames[option]}
            aria-busy={isAwaited || undefined}
            className="segmented-choice-option"
            onClick={() => chooseLanguage(option)}
          >
            {isAwaited ? <Spinner size="sm" /> : null}
            {OPTION_LETTERS[option]}
          </button>
        );
      })}
    </div>
  );
}
