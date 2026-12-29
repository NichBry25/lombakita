"use client";

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { useLanguage } from "@/components/language/language-context";
import type { ButtonTone } from "@/components/ui/button";
import { wordsIn } from "@/lib/language/words";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";

// What a main action reports when it has finished. Returning nothing means it worked.
export type ModalOutcome = { ok: true } | { ok: false; message: string };

export type ModalTaskResult = ModalOutcome | void;

// An action is the main action (Utama, right of the footer) or a safe choice (a link, left of the
// footer). A main action may be async: the pop-up stays open and shows it is waiting until the task
// settles, then closes on success or shows the failure inside itself. A safe choice runs at once
// and closes the pop-up.
type MainModalAction = {
  label: string;
  variant: "primary";
  // "danger" fills the main button in the error colour, for an action that deletes or ends something.
  tone?: ButtonTone;
  onClick?: () => ModalTaskResult | Promise<ModalTaskResult>;
  href?: never;
};

// A main action that leaves the site: a link that opens a new tab and closes the pop-up.
type LinkModalAction = {
  label: string;
  variant: "primary";
  href: string;
  tone?: never;
  onClick?: never;
};

type SafeModalAction = {
  label: string;
  variant?: "safe";
  onClick?: () => void;
};

export type ModalAction = MainModalAction | LinkModalAction | SafeModalAction;

// The main button of a form pop-up submits the form, so it cannot carry a click handler too.
type FormSubmitModalAction = {
  label: string;
  variant: "primary";
  tone?: ButtonTone;
  onClick?: never;
};

// A full-height pop-up draws its own header, so `title` is only the dialog's accessible name and
// must be plain text. Any other pop-up shows `title` as its heading. `drawer` turns a full-height
// pop-up into a drawer on the right edge, narrower than the screen where the screen is wide.
type ModalTitle =
  | { fullHeight?: false; title: ReactNode }
  | { fullHeight: true; title: string; drawer?: boolean };

type ModalConfigFields = {
  body: ReactNode;
  onClose?: () => void;
  // 560 wide instead of 480. Also means the pop-up holds a field or an image, so a tap outside
  // never closes it and typed text is not lost.
  wide?: boolean;
  // Rendered as role="alertdialog": destructive confirms and pop-ups that report a failure.
  alert?: boolean;
  // Where focus lands on open. Defaults to the first field when `formId` is set, the safe choice
  // for an `alert` (the main action when it has none), and the main action otherwise.
  initialFocus?: "safe" | "main" | "field";
};

// One main action and up to two safe choices. The first safe choice is what Esc and a tap
// outside do. A pop-up with only a main action (Informasi) uses that one instead. With a `formId`
// the main button submits that form from the footer, so the form itself lives in `body`.
export type ModalConfig = ModalConfigFields &
  ModalTitle &
  (
    | { formId?: undefined; actions: ModalAction[] }
    | { formId: string; actions: Array<SafeModalAction | FormSubmitModalAction> }
  );

interface ModalContextValue {
  openModal: (config: ModalConfig) => void;
  closeModal: () => void;
  runTask: (task: () => ModalTaskResult | Promise<ModalTaskResult>) => Promise<void>;
  setMainActionLabel: (label: string) => void;
  setMainActionDisabled: (disabled: boolean) => void;
  clearFailureMessage: () => void;
  config: ModalConfig | null;
  // Kept beside the config, not inside it: a new config object would move focus again.
  mainActionLabel: string | null;
  mainActionDisabled: boolean;
  isPending: boolean;
  failureMessage: string | null;
}

const ModalContext = createContext<ModalContextValue | null>(null);

export function ModalProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<ModalConfig | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const [mainActionLabel, setMainActionLabelState] = useState<string | null>(null);
  const [mainActionDisabled, setMainActionDisabledState] = useState(false);
  const language = useLanguage();
  const configRef = useRef<ModalConfig | null>(null);
  const isPendingRef = useRef(false);

  const closeModal = useCallback(() => {
    const current = configRef.current;
    configRef.current = null;
    setConfig(null);
    setFailureMessage(null);
    setMainActionLabelState(null);
    setMainActionDisabledState(false);
    current?.onClose?.();
  }, []);

  const openModal = useCallback((newConfig: ModalConfig) => {
    configRef.current = newConfig;
    setFailureMessage(null);
    setMainActionLabelState(null);
    setMainActionDisabledState(false);
    setConfig(newConfig);
  }, []);

  const setMainActionLabel = useCallback((label: string) => {
    if (configRef.current === null) return;
    setMainActionLabelState(label);
  }, []);

  const setMainActionDisabled = useCallback((disabled: boolean) => {
    if (configRef.current === null) return;
    setMainActionDisabledState(disabled);
  }, []);

  const clearFailureMessage = useCallback(() => {
    setFailureMessage(null);
  }, []);

  const runTask = useCallback(
    async (task: () => ModalTaskResult | Promise<ModalTaskResult>) => {
      if (isPendingRef.current) return;
      isPendingRef.current = true;
      setIsPending(true);
      setFailureMessage(null);

      let outcome: ModalTaskResult;
      try {
        outcome = await task();
      } catch {
        const { requestNotSent } = wordsIn(SHARED_REFUSAL_WORDS, language);
        outcome = { ok: false, message: requestNotSent };
      }

      isPendingRef.current = false;
      setIsPending(false);

      if (outcome && !outcome.ok) {
        setFailureMessage(outcome.message);
        return;
      }
      closeModal();
    },
    [closeModal, language],
  );

  return (
    <ModalContext.Provider
      value={{
        openModal,
        closeModal,
        runTask,
        setMainActionLabel,
        setMainActionDisabled,
        clearFailureMessage,
        config,
        mainActionLabel,
        mainActionDisabled,
        isPending,
        failureMessage,
      }}
    >
      {children}
    </ModalContext.Provider>
  );
}

export function useModal(): Pick<ModalContextValue, "openModal" | "closeModal"> {
  const ctx = useContext(ModalContext);
  if (!ctx) {
    throw new Error(
      "useModal must be used inside <ModalProvider> (part of <UIPrimitivesProvider>)",
    );
  }
  return { openModal: ctx.openModal, closeModal: ctx.closeModal };
}

// For a form inside a pop-up: hand the submit to the pop-up so it owns the waiting and failure
// states, and closes itself when the task succeeds.
export function useModalTask(): ModalContextValue["runTask"] {
  const ctx = useContext(ModalContext);
  if (!ctx) {
    throw new Error(
      "useModalTask must be used inside <ModalProvider> (part of <UIPrimitivesProvider>)",
    );
  }
  return ctx.runTask;
}

// For a form inside a pop-up whose main button must say what it will now do. Replaces the label of
// the open pop-up's main action and changes nothing else; with no pop-up open it does nothing.
export function useModalMainActionLabel(): ModalContextValue["setMainActionLabel"] {
  const ctx = useContext(ModalContext);
  if (!ctx) {
    throw new Error(
      "useModalMainActionLabel must be used inside <ModalProvider> (part of <UIPrimitivesProvider>)",
    );
  }
  return ctx.setMainActionLabel;
}

// For a form inside a pop-up whose main action must wait until the form holds what it needs, such
// as a typed confirmation. The pop-up's own fields say what is missing; with no pop-up open it does
// nothing.
export function useModalMainActionDisabled(): ModalContextValue["setMainActionDisabled"] {
  const ctx = useContext(ModalContext);
  if (!ctx) {
    throw new Error(
      "useModalMainActionDisabled must be used inside <ModalProvider> (part of <UIPrimitivesProvider>)",
    );
  }
  return ctx.setMainActionDisabled;
}

// For a form inside a pop-up whose failure line stops applying once the user changes the choice it was about.
export function useModalFailureClear(): ModalContextValue["clearFailureMessage"] {
  const ctx = useContext(ModalContext);
  if (!ctx) {
    throw new Error(
      "useModalFailureClear must be used inside <ModalProvider> (part of <UIPrimitivesProvider>)",
    );
  }
  return ctx.clearFailureMessage;
}

// For a page that holds work or a second pop-up back while one is open.
export function useIsModalOpen(): boolean {
  const ctx = useContext(ModalContext);
  if (!ctx) {
    throw new Error(
      "useIsModalOpen must be used inside <ModalProvider> (part of <UIPrimitivesProvider>)",
    );
  }
  return ctx.config !== null;
}

export function useModalState(): ModalContextValue {
  const ctx = useContext(ModalContext);
  if (!ctx) {
    throw new Error(
      "useModalState must be used inside <ModalProvider> (part of <UIPrimitivesProvider>)",
    );
  }
  return ctx;
}
