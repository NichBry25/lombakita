"use client";

import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useEffect, useOptimistic, useState, useTransition } from "react";
import { Icon, Spinner } from "@/components/ui";
import { useModal, type ModalAction } from "@/components/ui/primitives";
import { APP_LANGUAGES, type AppLanguage } from "@/lib/language/app-languages";
import {
  isPublicFamilyAddress,
  toEnglishAddress,
  toPlainAddress,
} from "@/lib/language/english-address";
import { languageCookieTextOf, languageNamedInCookies } from "@/lib/language/language-cookie";
import { LANGUAGE_SWITCH_WORDS } from "@/lib/language/words/language-switch-words";
import { sessionFetch } from "@/lib/session/session-fetch";
import {
  useReadLanguageChangeQuestion,
  type LanguageChangeQuestion,
} from "./language-change-question";
import { useLanguage } from "./language-context";
import { TWO_STEP_SETUP_PATH } from "./two-step-setup-path";
import { useWords } from "./use-words";

const OPTION_LETTERS: Record<AppLanguage, string> = { id: "ID", en: "EN" };

function saveLanguageCookie(language: AppLanguage) {
  document.cookie = languageCookieTextOf(language);
}

// keepalive lets the request outlive a page that is loaded again at once. Nothing waits for the
// answer: after a refusal or a lost connection the account keeps its older language.
function saveChoiceOnAccount(userId: string, language: AppLanguage) {
  void sessionFetch(userId, "/api/v1/users/me/language", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ language }),
    keepalive: true,
  }).catch(() => {});
}

// The address of the current page in the given language, or null when the page has one address.
function currentPageAddressIn(language: AppLanguage): string | null {
  const { pathname, search, hash } = window.location;
  const plainPath = toPlainAddress(pathname);
  if (!isPublicFamilyAddress(plainPath)) return null;

  const path = language === "en" ? toEnglishAddress(plainPath) : plainPath;
  return `${path}${search}${hash}`;
}

// Assigning the current address again only moves within the page when it has a hash, so the current
// address is reloaded.
function loadDocumentAt(address: string) {
  const { pathname, search, hash } = window.location;
  if (address === `${pathname}${search}${hash}`) {
    window.location.reload();
    return;
  }
  window.location.assign(address);
}

// A page brought back from the browser's memory keeps its words and its state. It is loaded again
// when the reader has since chosen another language, and otherwise its wait ends.
function useReloadOrEndTheWaitOnRestore(
  pageLanguage: AppLanguage,
  setLoadingLanguage: (loadingLanguage: null) => void,
) {
  useEffect(() => {
    const answerPageShow = (event: PageTransitionEvent) => {
      // A first load raises the same event.
      if (!event.persisted) return;
      const chosenLanguage = languageNamedInCookies(document.cookie);
      if (chosenLanguage && chosenLanguage !== pageLanguage) {
        window.location.reload();
        return;
      }
      setLoadingLanguage(null);
    };
    window.addEventListener("pageshow", answerPageShow);
    return () => window.removeEventListener("pageshow", answerPageShow);
  }, [pageLanguage, setLoadingLanguage]);
}

export function LanguageSwitch() {
  const router = useRouter();
  const { data: session, status: sessionStatus } = useSession();
  const pageLanguage = useLanguage();
  const words = useWords(LANGUAGE_SWITCH_WORDS);
  const [isRebuildingPage, startRebuildingPage] = useTransition();
  const [rebuiltLanguage, showLanguage] = useOptimistic(pageLanguage);
  // The language whose page the browser is loading.
  const [loadingLanguage, setLoadingLanguage] = useState<AppLanguage | null>(null);
  useReloadOrEndTheWaitOnRestore(pageLanguage, setLoadingLanguage);
  // The pressed option counts as chosen while its page is awaited, then the page's language does.
  const shownLanguage = loadingLanguage ?? rebuiltLanguage;
  const isAwaitingPage = isRebuildingPage || loadingLanguage !== null;
  const chosenMark = isAwaitingPage ? (
    <Spinner size="sm" />
  ) : (
    <Icon name="check" size="sm" aria-hidden="true" />
  );
  const { openModal } = useModal();
  const readLanguageChangeQuestion = useReadLanguageChangeQuestion();

  function changeLanguageTo(choice: AppLanguage) {
    saveLanguageCookie(choice);
    if (sessionStatus === "authenticated") saveChoiceOnAccount(session.user.id, choice);
    const otherAddress = currentPageAddressIn(choice);
    // A public page is loaded as a whole document at its other address.
    if (otherAddress !== null) {
      setLoadingLanguage(choice);
      loadDocumentAt(otherAddress);
      return;
    }
    startRebuildingPage(() => {
      showLanguage(choice);
      router.refresh();
    });
  }

  function askBeforeChangingTo(choice: AppLanguage, question: LanguageChangeQuestion) {
    const goOnActions: ModalAction[] = [
      { label: words.cancelButton },
      {
        label: words.changeLanguageButton,
        variant: "primary",
        onClick: () => changeLanguageTo(choice),
      },
    ];
    const closeOnlyActions: ModalAction[] = [{ label: words.gotItButton, variant: "primary" }];

    openModal({
      title: question.title,
      body: question.body,
      // Puts the focus on the safe choice, or on the only action where there is none.
      alert: true,
      actions: question.allowsChange ? goOnActions : closeOnlyActions,
    });
  }

  // The refusal of the two-step setup page while no component has set a question there. Each drawing
  // of that page makes a new key, its loading screen stands before its form can set a question, and
  // the server may have taken a code whose answer never arrived.
  function readTwoStepSetupQuestion(): LanguageChangeQuestion | null {
    if (window.location.pathname !== TWO_STEP_SETUP_PATH) return null;
    return {
      title: words.twoStepSetupQuestionTitle,
      body: words.twoStepSetupQuestionBody,
      allowsChange: false,
    };
  }

  function chooseLanguage(choice: AppLanguage) {
    if (choice === shownLanguage) return;

    // Asked before anything is saved: a cookie or an account written first would leave this page in
    // one language and the next one in another.
    const question = readLanguageChangeQuestion() ?? readTwoStepSetupQuestion();
    if (question !== null) {
      askBeforeChangingTo(choice, question);
      return;
    }
    changeLanguageTo(choice);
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
