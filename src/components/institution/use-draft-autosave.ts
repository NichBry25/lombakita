"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// A draft saves this long after the last edit (the developer's answer D7 A of 2026-12-11).
export const AUTOSAVE_DELAY_MS = 2000;

export type AutosaveOutcome = "saved" | "failed" | "skipped";
export type AutosaveState = "idle" | "saving" | "saved" | "failed";

type DraftAutosaveOptions = {
  // Off on a page that does not save as you type, so nothing is ever scheduled there.
  enabled: boolean;
  hasUnsavedChanges: boolean;
  // Changes with every edit, so the delay restarts while the author keeps typing.
  editKey: string;
  save: () => Promise<AutosaveOutcome>;
};

// Returns a wait that resolves after the next draw and the effects of that draw.
const useWaitForDraw = () => {
  const [requestCount, setRequestCount] = useState(0);
  const waitingRef = useRef<(() => void)[]>([]);

  useEffect(() => {
    const waiting = waitingRef.current.splice(0);
    for (const resolve of waiting) resolve();
  }, [requestCount]);

  return useCallback(
    () =>
      new Promise<void>((resolve) => {
        waitingRef.current.push(resolve);
        setRequestCount((count) => count + 1);
      }),
    [],
  );
};

/**
 * Saves a draft on its own: AUTOSAVE_DELAY_MS after the last edit, and at once through `saveNow`
 * when the author leaves a field. One save runs at a time. A save that failed waits for the next
 * edit instead of retrying on its own, and one that was skipped leaves the state as it was.
 */
export function useDraftAutosave({
  enabled,
  hasUnsavedChanges,
  editKey,
  save,
}: DraftAutosaveOptions) {
  const [state, setState] = useState<AutosaveState>("idle");
  const [savedRound, setSavedRound] = useState(0);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const saveRef = useRef(save);
  const waitForDraw = useWaitForDraw();

  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  const settleOutcome = useCallback((outcome: AutosaveOutcome) => {
    if (outcome === "saved") {
      setState("saved");
      setSavedRound((round) => round + 1);
      return;
    }
    setState(outcome === "failed" ? "failed" : "idle");
  }, []);

  const runSave = useCallback(() => {
    if (inFlightRef.current !== null) return;
    setState("saving");
    inFlightRef.current = saveRef
      .current()
      .then(settleOutcome)
      .finally(() => {
        inFlightRef.current = null;
      });
  }, [settleOutcome]);

  // A finished save bumps savedRound, so what was typed while it ran is scheduled again.
  useEffect(() => {
    if (!enabled || !hasUnsavedChanges) return;
    const timer = setTimeout(runSave, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [enabled, hasUnsavedChanges, editKey, savedRound, runSave]);

  const saveNow = useCallback(() => {
    if (enabled && hasUnsavedChanges) runSave();
  }, [enabled, hasUnsavedChanges, runSave]);

  // Resolves once no autosave is running and what a running one changed is drawn, so an explicit
  // save never runs beside one and can judge what to send by what that one left.
  const waitForSave = useCallback(async () => {
    if (inFlightRef.current === null) return;
    await inFlightRef.current;
    // The first draw lets each part of the step see what was saved and report itself again. The
    // second draws what they reported.
    await waitForDraw();
    await waitForDraw();
  }, [waitForDraw]);

  return { state, saveNow, waitForSave };
}
