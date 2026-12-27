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
 * until the author picks a version or presses a save button.
 */
export const useColleagueQuestions = (isPressRunning: boolean) => {
  const language = useLanguage();
  const { openModal } = useModal();
  const isModalOpen = useIsModalOpen();
  const [waiting, setWaiting] = useState<WaitingMessage | null>(null);
  const shownRef = useRef<WaitingMessage | null>(null);
  const [restingKeys, setRestingKeys] = useState<ReadonlySet<SavedPartKey>>(new Set());

  useEffect(() => {
    if (waiting === null || waiting === shownRef.current) return;
    if (isModalOpen || isPressRunning) return;
    shownRef.current = waiting;
    waiting.show();
  }, [waiting, isModalOpen, isPressRunning]);

  const showWhenClear = useCallback((show: () => void) => setWaiting({ show }), []);

  const rest = (key: SavedPartKey) => {
    setRestingKeys((previous) => new Set(previous).add(key));
  };

  const wake = (key: SavedPartKey) => {
    setRestingKeys((previous) => {
      const next = new Set(previous);
      next.delete(key);
      return next;
    });
  };

  const forgetQuestions = useCallback(() => {
    setWaiting(null);
    setRestingKeys(new Set());
  }, []);

  const ask = (question: ColleagueQuestion) => {
    rest(question.key);
    const words = wordsIn(COMPETITION_EDITOR_WORDS, language).changedByOther;
    const text = colleagueChangeTextOf(question.change, question.partName, language);
    showWhenClear(() =>
      openModal({
        title: text.title,
        alert: true,
        body: <p>{text.body}</p>,
        actions: [
          { label: words.back },
          {
            label: words.useLatest,
            onClick: () => void question.readLatest().then(() => wake(question.key)),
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
      }),
    );
  };

  const isResting = (key: SavedPartKey): boolean => restingKeys.has(key);

  return { ask, showWhenClear, forgetQuestions, isResting, isModalOpen };
};
