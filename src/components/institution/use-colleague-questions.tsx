"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useIsModalOpen, useModal } from "@/components/ui/primitives";
import {
  colleagueChangeTextOf,
  type ColleagueChange,
} from "@/components/institution/competition-colleague-change";
import type { CompetitionEditorPartKey } from "@/components/institution/competition-editor-parts";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";

export type SavedPartKey = CompetitionEditorPartKey | "main_fields";

export type ColleagueQuestion = {
  key: SavedPartKey;
  change: ColleagueChange;
  partName: string;
  // Sends the refused save again. It raises whatever that save is refused with.
  saveMine: () => Promise<void>;
  readLatest: () => Promise<void>;
};

type WaitingMessage = { show: () => void };

/**
 * Asks the author about a colleague's change, one question at a time, once no pop-up is open and no
 * press of a save button is running. A part with a question rests, so the autosave leaves it alone,
 * until the author picks a version or presses a save button. A question the author has not answered
 * can be asked again.
 */
export const useColleagueQuestions = (isPressRunning: boolean) => {
  const language = useLanguage();
  const { openModal } = useModal();
  const isModalOpen = useIsModalOpen();
  const [waiting, setWaiting] = useState<WaitingMessage | null>(null);
  const shownRef = useRef<WaitingMessage | null>(null);
  // Each resting part with its pop-up, or with null once it is answered and only its read is awaited.
  const [resting, setResting] = useState<ReadonlyMap<SavedPartKey, (() => void) | null>>(new Map());

  useEffect(() => {
    if (waiting === null || waiting === shownRef.current) return;
    if (isModalOpen || isPressRunning) return;
    shownRef.current = waiting;
    waiting.show();
  }, [waiting, isModalOpen, isPressRunning]);

  const showWhenClear = useCallback((show: () => void) => setWaiting({ show }), []);

  const rest = (key: SavedPartKey, show: (() => void) | null) => {
    setResting((previous) => new Map(previous).set(key, show));
  };

  const wake = (key: SavedPartKey) => {
    setResting((previous) => {
      const next = new Map(previous);
      next.delete(key);
      return next;
    });
  };

  const forgetQuestions = useCallback(() => {
    setWaiting(null);
    setResting(new Map());
  }, []);

  const ask = (question: ColleagueQuestion) => {
    const words = wordsIn(COMPETITION_EDITOR_WORDS, language).changedByOther;
    const text = colleagueChangeTextOf(question.change, question.partName, language);
    const show = () =>
      openModal({
        title: text.title,
        alert: true,
        body: <p>{text.body}</p>,
        actions: [
          { label: words.back },
          {
            label: words.useLatest,
            onClick: () => {
              rest(question.key, null);
              void question.readLatest().then(() => wake(question.key));
            },
          },
          {
            label: words.saveMine,
            variant: "primary",
            // Woken before the send, so that a second refusal leaves the part resting.
            onClick: () => {
              wake(question.key);
              return question.saveMine();
            },
          },
        ],
      });
    rest(question.key, show);
    showWhenClear(show);
  };

  const isResting = (key: SavedPartKey): boolean => resting.has(key);

  // Absent when no question awaits an answer. It does nothing while a pop-up is open, which may be
  // that question itself.
  const unanswered = [...resting.values()].find((show) => show !== null);
  const askAgain = unanswered
    ? () => {
        if (!isModalOpen) showWhenClear(unanswered);
      }
    : undefined;

  return {
    ask,
    askAgain,
    showWhenClear,
    forgetQuestions,
    isResting,
    hasRestingPart: resting.size > 0,
    isModalOpen,
  };
};
