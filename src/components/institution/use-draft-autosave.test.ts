// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTOSAVE_DELAY_MS, useDraftAutosave, type AutosaveOutcome } from "./use-draft-autosave";

type Props = {
  enabled: boolean;
  hasUnsavedChanges: boolean;
  editKey: string;
  save: () => Promise<AutosaveOutcome>;
};

const renderAutosave = (initial: Props) =>
  renderHook((props: Props) => useDraftAutosave(props), { initialProps: initial });

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useDraftAutosave", () => {
  it("saves once, two seconds after the last edit", async () => {
    const save = vi.fn(async (): Promise<AutosaveOutcome> => "saved");
    const view = renderAutosave({ enabled: true, hasUnsavedChanges: true, editKey: "a", save });

    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1);
    });
    view.rerender({ enabled: true, hasUnsavedChanges: true, editKey: "ab", save });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1);
    });
    expect(save).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(view.result.current.state).toBe("saved");
  });

  it("schedules nothing while disabled or with nothing unsaved", async () => {
    const save = vi.fn(async (): Promise<AutosaveOutcome> => "saved");
    const view = renderAutosave({ enabled: false, hasUnsavedChanges: true, editKey: "a", save });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 3);
    });
    view.rerender({ enabled: true, hasUnsavedChanges: false, editKey: "b", save });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 3);
      view.result.current.saveNow();
    });

    expect(save).not.toHaveBeenCalled();
  });

  it("saves at once on saveNow and runs one save at a time", async () => {
    let finish: (outcome: AutosaveOutcome) => void = () => {};
    const save = vi.fn(() => new Promise<AutosaveOutcome>((resolve) => (finish = resolve)));
    const view = renderAutosave({ enabled: true, hasUnsavedChanges: true, editKey: "a", save });

    act(() => view.result.current.saveNow());
    act(() => view.result.current.saveNow());
    expect(save).toHaveBeenCalledTimes(1);
    expect(view.result.current.state).toBe("saving");

    await act(async () => finish("saved"));
    await act(async () => {
      await view.result.current.waitForSave();
    });
    expect(view.result.current.state).toBe("saved");
  });

  it("shows a failure and waits for the next edit instead of retrying", async () => {
    const save = vi.fn(async (): Promise<AutosaveOutcome> => "failed");
    const view = renderAutosave({ enabled: true, hasUnsavedChanges: true, editKey: "a", save });

    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    expect(view.result.current.state).toBe("failed");
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 5);
    });
    expect(save).toHaveBeenCalledTimes(1);

    view.rerender({ enabled: true, hasUnsavedChanges: true, editKey: "ab", save });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("goes back to quiet when a save is skipped", async () => {
    const save = vi.fn(async (): Promise<AutosaveOutcome> => "skipped");
    const view = renderAutosave({ enabled: true, hasUnsavedChanges: true, editKey: "a", save });

    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    });

    expect(view.result.current.state).toBe("idle");
  });
});
