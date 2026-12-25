"use client";

import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useState, useTransition } from "react";
import { Icon, Spinner } from "@/components/ui";
import { APP_LANGUAGES, type AppLanguage } from "@/lib/language/app-languages";
import {
  isPublicFamilyAddress,
  toEnglishAddress,
  toPlainAddress,
} from "@/lib/language/english-address";
import { languageCookieTextOf } from "@/lib/language/language-cookie";
import { LANGUAGE_SWITCH_WORDS } from "@/lib/language/words/language-switch-words";
import { useLanguage } from "./language-context";
import { useWords } from "./use-words";

const OPTION_LETTERS: Record<AppLanguage, string> = { id: "ID", en: "EN" };

function saveLanguageCookie(language: AppLanguage) {
  document.cookie = languageCookieTextOf(language);
}

// The address of the current page in the given language, or null when the page has one address.
function currentPageAddressIn(language: AppLanguage): string | null {
  const { pathname, search, hash } = window.location;
  const plainPath = toPlainAddress(pathname);
  if (!isPublicFamilyAddress(plainPath)) return null;

  const path = language === "en" ? toEnglishAddress(plainPath) : plainPath;
  return `${path}${search}${hash}`;
}

// The language whose page the browser is loading. A page brought back from the browser's history
// keeps its state, so the wait ends when the page is shown again.
function useLoadingPageLanguage() {
  const [loadingLanguage, setLoadingLanguage] = useState<AppLanguage | null>(null);
  useEffect(() => {
    const endTheWait = () => setLoadingLanguage(null);
    window.addEventListener("pageshow", endTheWait);
    return () => window.removeEventListener("pageshow", endTheWait);
  }, []);
  return [loadingLanguage, setLoadingLanguage] as const;
}

export function LanguageSwitch() {
  const router = useRouter();
  const pageLanguage = useLanguage();
  const words = useWords(LANGUAGE_SWITCH_WORDS);
  const [isRebuildingPage, startRebuildingPage] = useTransition();
  const [rebuiltLanguage, showLanguage] = useOptimistic(pageLanguage);
  const [loadingLanguage, setLoadingLanguage] = useLoadingPageLanguage();
  // The pressed option counts as chosen while its page is awaited, then the page's language does.
  const shownLanguage = loadingLanguage ?? rebuiltLanguage;
  const isAwaitingPage = isRebuildingPage || loadingLanguage !== null;
  const chosenMark = isAwaitingPage ? (
    <Spinner size="sm" />
  ) : (
    <Icon name="check" size="sm" aria-hidden="true" />
  );

  function chooseLanguage(choice: AppLanguage) {
    if (choice === shownLanguage) return;
    saveLanguageCookie(choice);
    const otherAddress = currentPageAddressIn(choice);
    // A public page is loaded as a whole document at its other address.
    if (otherAddress !== null) {
      setLoadingLanguage(choice);
      window.location.assign(otherAddress);
      return;
    }
    startRebuildingPage(() => {
      showLanguage(choice);
      router.refresh();
    });
  }

  return (
    <div role="radiogroup" aria-label={words.controlName} className="segmented-choice">
      {APP_LANGUAGES.map((option) => {
        const isChosen = option === shownLanguage;
        const isAwaited = isChosen && isAwaitingPage;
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
            {isChosen ? chosenMark : null}
            {OPTION_LETTERS[option]}
          </button>
        );
      })}
    </div>
  );
}
