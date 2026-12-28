"use client";

import { useId } from "react";
import { useLanguage } from "@/components/language/language-context";
import { FormHelp } from "@/components/ui";

// The sentence has no Indonesian side, so it stays out of the word files, which hold only pairs.
const NOTE_SENTENCE = "Write in Indonesian. The reader gets this text as you type it.";

// The id of the note a field names. It is undefined where the page draws no note, so a field never
// names an element that is missing.
export function useStaffTextLanguageNoteId(): string | undefined {
  const noteId = useId();
  const language = useLanguage();
  return language === "en" ? noteId : undefined;
}

// Tells staff who work in English in which language to write a text that somebody outside reads.
export function StaffTextLanguageNote({ id }: { id: string | undefined }) {
  if (id === undefined) return null;
  return <FormHelp id={id}>{NOTE_SENTENCE}</FormHelp>;
}
