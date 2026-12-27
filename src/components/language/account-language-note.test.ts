// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readUnsentLanguage,
  removeUnsentLanguage,
  sendUnsentLanguage,
  writeUnsentLanguage,
} from "./account-language-note";

const NOTE_KEY = "lombakita-unsent-language";

const send = vi.fn();

function refuseLocalStorage() {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  });
}

beforeEach(() => {
  window.localStorage.clear();
  removeUnsentLanguage();
  document.cookie = "lombakita-language=en; path=/";
  send.mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", send);
});

afterEach(() => {
  document.cookie = "lombakita-language=; path=/; max-age=0";
  send.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the note of an unsent language", () => {
  it("is written under its key, read and removed", () => {
    writeUnsentLanguage("en");

    expect(window.localStorage.getItem(NOTE_KEY)).toBe("en");
    expect(readUnsentLanguage()).toBe("en");

    removeUnsentLanguage();

    expect(window.localStorage.getItem(NOTE_KEY)).toBeNull();
    expect(readUnsentLanguage()).toBeNull();
  });

  it("counts a value that names no language as none", () => {
    window.localStorage.setItem(NOTE_KEY, "fr");

    expect(readUnsentLanguage()).toBeNull();
  });

  it("is held in the page when the browser refuses local storage", () => {
    refuseLocalStorage();

    writeUnsentLanguage("en");

    expect(readUnsentLanguage()).toBe("en");

    removeUnsentLanguage();

    expect(readUnsentLanguage()).toBeNull();
  });

  it("is the newer choice when local storage holds an older one and refuses the write", () => {
    writeUnsentLanguage("id");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });

    writeUnsentLanguage("en");

    expect(readUnsentLanguage()).toBe("en");
  });
});

describe("sending the noted language", () => {
  it("keeps the note until the answer says it is saved", async () => {
    let answerSave = (_answer: Response) => {};
    send.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          answerSave = resolve;
        }),
    );
    writeUnsentLanguage("en");

    const sending = sendUnsentLanguage("user_1");
    const noteWhileSaving = readUnsentLanguage();
    // Answered before any assertion, because a save left open holds back every later one.
    answerSave(new Response(null, { status: 200 }));
    await sending;

    expect(noteWhileSaving).toBe("en");
    expect(readUnsentLanguage()).toBeNull();
  });

  it("works from the note held in the page when local storage is refused", async () => {
    refuseLocalStorage();
    writeUnsentLanguage("en");

    await sendUnsentLanguage("user_1");

    expect(send).toHaveBeenCalledTimes(1);
    expect(readUnsentLanguage()).toBeNull();
  });
});
