// The note of a chosen language that the account may not hold yet, and the save that carries it there.

import type { AppLanguage } from "@/lib/language/app-languages";
import { knownAppLanguageOf, languageNamedInCookies } from "@/lib/language/language-cookie";
import { sessionFetch } from "@/lib/session/session-fetch";

const UNSENT_LANGUAGE_KEY = "lombakita-unsent-language";

// A save without an answer would hold back every later one of the page.
const SAVE_TIME_LIMIT_MS = 10_000;

type SaveResult = "saved" | "refused-for-another-person" | "not-saved";

// Holds the note while the browser refuses local storage.
let noteInPageMemory: AppLanguage | null = null;

// One for the whole page, because the header and the phone menu each hold a switch.
let isSending = false;

// The person of the last call, whom the next request of a running send is for.
let lastNamedUserId = "";

export function writeUnsentLanguage(language: AppLanguage) {
  try {
    window.localStorage.setItem(UNSENT_LANGUAGE_KEY, language);
    noteInPageMemory = null;
  } catch {
    noteInPageMemory = language;
  }
}

export function readUnsentLanguage(): AppLanguage | null {
  if (noteInPageMemory !== null) return noteInPageMemory;
  try {
    const storedValue = window.localStorage.getItem(UNSENT_LANGUAGE_KEY);
    return knownAppLanguageOf(storedValue) ?? null;
  } catch {
    return null;
  }
}

export function removeUnsentLanguage() {
  noteInPageMemory = null;
  try {
    window.localStorage.removeItem(UNSENT_LANGUAGE_KEY);
  } catch {
    // A browser that refuses local storage holds no note there.
  }
}

// A sign-in gives the cookie the language of its account, so a note of another language must not
// reach the account that is signed in now.
function removeNoteUnlessItNamesTheCookieLanguage() {
  if (readUnsentLanguage() !== languageNamedInCookies(document.cookie)) removeUnsentLanguage();
}

// keepalive lets the request outlive a page that is loaded again at once.
async function saveLanguageOnAccount(userId: string, language: AppLanguage): Promise<SaveResult> {
  try {
    const response = await sessionFetch(userId, "/api/v1/users/me/language", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ language }),
      keepalive: true,
      signal: AbortSignal.timeout(SAVE_TIME_LIMIT_MS),
    });
    if (response.ok) return "saved";
    // The route answers 409 only when the session names another person than the request does.
    return response.status === 409 ? "refused-for-another-person" : "not-saved";
  } catch {
    return "not-saved";
  }
}

export async function sendUnsentLanguage(userId: string) {
  lastNamedUserId = userId;
  // A running send reads the person and the note again after its answer.
  if (isSending) return;
  isSending = true;

  let sentUserId: string | null = null;
  let sentLanguage: AppLanguage | null = null;
  for (;;) {
    removeNoteUnlessItNamesTheCookieLanguage();
    const notedLanguage = readUnsentLanguage();
    if (notedLanguage === null) break;
    // A send does not repeat a save for the same person, so a note that was not saved ends it.
    if (lastNamedUserId === sentUserId && notedLanguage === sentLanguage) break;

    sentUserId = lastNamedUserId;
    sentLanguage = notedLanguage;
    const result = await saveLanguageOnAccount(sentUserId, sentLanguage);
    if (result !== "not-saved" && readUnsentLanguage() === sentLanguage) removeUnsentLanguage();
  }

  isSending = false;
}
