// The note of a chosen language that the account may not hold yet, and the save that carries it there.

import type { AppLanguage } from "@/lib/language/app-languages";
import { knownAppLanguageOf, languageNamedInCookies } from "@/lib/language/language-cookie";
import { sessionFetch } from "@/lib/session/session-fetch";

const UNSENT_LANGUAGE_KEY = "lombakita-unsent-language";

// A save without an answer would hold back every later one of the page.
const SAVE_TIME_LIMIT_MS = 10_000;

type SaveResult = "saved" | "refused-for-another-person" | "not-saved";

// `userId` is null when the session had not yet named anybody at the press.
type UnsentLanguage = { language: AppLanguage; userId: string | null };

// Holds the note while the browser refuses local storage.
let noteInPageMemory: UnsentLanguage | null = null;

// One for the whole page, because the header and the phone menu each hold a switch.
let isSending = false;

// The person of the last call, whom the next request of a running send is for.
let lastNamedUserId = "";

export function writeUnsentLanguage(language: AppLanguage, userId: string | null) {
  const note: UnsentLanguage = { language, userId };
  try {
    window.localStorage.setItem(UNSENT_LANGUAGE_KEY, JSON.stringify(note));
    noteInPageMemory = null;
  } catch {
    noteInPageMemory = note;
  }
}

// Null when the stored text is JSON of another shape. Throws when it is no JSON.
function unsentLanguageOf(storedText: string): UnsentLanguage | null {
  const storedValue: unknown = JSON.parse(storedText);
  if (typeof storedValue !== "object" || storedValue === null) return null;

  const { language, userId } = storedValue as Record<string, unknown>;
  const knownLanguage = typeof language === "string" ? knownAppLanguageOf(language) : undefined;
  if (knownLanguage === undefined) return null;
  if (typeof userId !== "string" && userId !== null) return null;
  return { language: knownLanguage, userId };
}

export function readUnsentLanguage(): UnsentLanguage | null {
  if (noteInPageMemory !== null) return noteInPageMemory;
  try {
    const storedText = window.localStorage.getItem(UNSENT_LANGUAGE_KEY);
    return storedText === null ? null : unsentLanguageOf(storedText);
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
// reach the account that is signed in now, and neither must the choice of another person. A stored
// text that is no note is removed as well.
function removeNoteThatMustNotBeSentFor(userId: string) {
  const note = readUnsentLanguage();
  const maySend =
    note !== null &&
    note.language === languageNamedInCookies(document.cookie) &&
    (note.userId === null || note.userId === userId);
  if (!maySend) removeUnsentLanguage();
}

function isSameNote(note: UnsentLanguage | null, otherNote: UnsentLanguage | null): boolean {
  if (note === null || otherNote === null) return false;
  return note.language === otherNote.language && note.userId === otherNote.userId;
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

  let sentNote: UnsentLanguage | null = null;
  for (;;) {
    const namedUserId = lastNamedUserId;
    removeNoteThatMustNotBeSentFor(namedUserId);
    const note = readUnsentLanguage();
    // A send does not repeat a save, so a note that was not saved ends it.
    if (note === null || isSameNote(note, sentNote)) break;

    sentNote = { language: note.language, userId: namedUserId };
    // A note without a person belongs from here on to the person it is sent for.
    writeUnsentLanguage(note.language, namedUserId);
    const result = await saveLanguageOnAccount(namedUserId, note.language);
    const isAnswered = result !== "not-saved";
    if (isAnswered && isSameNote(readUnsentLanguage(), sentNote)) removeUnsentLanguage();
  }

  isSending = false;
}
