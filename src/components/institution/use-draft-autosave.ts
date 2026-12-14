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

  // Resolves once no autosave is running, so an explicit save never runs beside one.
  const waitForSave = useCallback(async () => {
    await inFlightRef.current;
  }, []);

  return { state, saveNow, waitForSave };
}
