// The note of a chosen language that the account may not hold yet, and the save that carries it there.

import type { AppLanguage } from "@/lib/language/app-languages";
import { knownAppLanguageOf, languageNamedInCookies } from "@/lib/language/language-cookie";
import { sessionFetch } from "@/lib/session/session-fetch";

const UNSENT_LANGUAGE_KEY = "lombakita-unsent-language";

// Holds the note while the browser refuses local storage.
let noteInPageMemory: AppLanguage | null = null;

// One for the whole page, because the header and the phone menu each hold a switch.
let isSending = false;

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
async function saveLanguageOnAccount(userId: string, language: AppLanguage): Promise<boolean> {
  try {
    const response = await sessionFetch(userId, "/api/v1/users/me/language", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ language }),
      keepalive: true,
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function sendUnsentLanguage(userId: string) {
  // The running send reads the note again after its answer, so it covers this call too.
  if (isSending) return;
  isSending = true;

  let sentLanguage: AppLanguage | null = null;
  for (;;) {
    removeNoteUnlessItNamesTheCookieLanguage();
    const notedLanguage = readUnsentLanguage();
    // A refused or lost save is not repeated in this page, so its note ends the send.
    if (notedLanguage === null || notedLanguage === sentLanguage) break;

    const isSaved = await saveLanguageOnAccount(userId, notedLanguage);
    if (isSaved && readUnsentLanguage() === notedLanguage) removeUnsentLanguage();
    sentLanguage = notedLanguage;
  }

  isSending = false;
}
