"use client";

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";

// What a page asks before the language changes, when the change would cost it something. Without
// `allowsChange` the pop-up offers no way to go on.
export type LanguageChangeQuestion = {
  title: string;
  body: string;
  allowsChange: boolean;
};

type QuestionRef = RefObject<LanguageChangeQuestion | null>;

const LanguageChangeQuestionContext = createContext<QuestionRef | null>(null);

// Holds at most one question. It sits in a ref because nothing reads it while drawing, so setting
// one has nothing to draw.
export function LanguageChangeQuestionProvider({ children }: { children: ReactNode }) {
  const questionRef = useRef<LanguageChangeQuestion | null>(null);
  return (
    <LanguageChangeQuestionContext.Provider value={questionRef}>
      {children}
    </LanguageChangeQuestionContext.Provider>
  );
}

function useQuestionRef(): QuestionRef {
  const questionRef = useContext(LanguageChangeQuestionContext);
  if (!questionRef) {
    throw new Error(
      "The language change question hooks must be used inside <LanguageChangeQuestionProvider>",
    );
  }
  return questionRef;
}

// Holds the question for as long as the calling component is on screen. A layout effect sets it,
// so it is there before the browser can answer a press on what was just drawn, and before the
// follower of the page's language reads it after a move. A component that arrives behind a loading
// screen sets it too late for that follower.
export function useLanguageChangeQuestion(question: LanguageChangeQuestion | null) {
  const questionRef = useQuestionRef();
  useLayoutEffect(() => {
    if (question === null) return;
    questionRef.current = question;
    return () => {
      // Another component's later question is not this one's to remove.
      if (questionRef.current === question) questionRef.current = null;
    };
  }, [question, questionRef]);
}

// The question is read when asked for, not while drawing: a ref changes without a new drawing.
export function useReadLanguageChangeQuestion(): () => LanguageChangeQuestion | null {
  const questionRef = useQuestionRef();
  return useCallback(() => questionRef.current, [questionRef]);
}
