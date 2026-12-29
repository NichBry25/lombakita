"use client";

import { useState, type FormEvent } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { FormField, FormLabel, FormTextarea, Spinner } from "@/components/ui";
import { useModalTask, type ModalOutcome } from "@/components/ui/primitives";
import { fieldIdOf, helpIdOf } from "@/components/reposts/repost-field-controls";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { AI_FILL_WORDS } from "@/lib/language/words/ai-fill-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { separatorBefore } from "@/lib/text/indonesian-list";

export const READING_DIALOG_FORM_ID = "repost-reading-dialog-form";

const PRIVACY_PAGE_SECTION = "/kebijakan-privasi#info-lomba-pihak-lain";

const MOST_GUIDEBOOKS_NAMED = 3;

// What a reading takes from the form besides the caption and the stored poster images.
export type ReadingFormSources = {
  guidebookFileNames: string[];
  hasOrganizerWebsite: boolean;
};

const guidebookNamesOf = (fileNames: string[], language: AppLanguage): string[] => {
  const words = wordsIn(AI_FILL_WORDS, language);
  if (fileNames.length > MOST_GUIDEBOOKS_NAMED) return [words.guidebookCount(fileNames.length)];
  return fileNames.map((fileName) => words.namedGuidebook(fileName));
};

const alsoReadLineOf = (sources: ReadingFormSources, language: AppLanguage): string => {
  const words = wordsIn(AI_FILL_WORDS, language);
  const guidebookNames = guidebookNamesOf(sources.guidebookFileNames, language);
  const names = [words.uploadedPosters, ...guidebookNames];
  if (sources.hasOrganizerWebsite) {
    names.push(wordsIn(COMPETITION_FIELD_WORDS, language).repost.organizerWebsiteUrl);
  }
  const list = names
    .map((name, index) => `${separatorBefore(index, names.length, language)}${name}`)
    .join("");
  return words.alsoRead(list);
};

/** The body of the Isian AI dialog: the caption to read, and what else is read with it. */
export function RepostReadingDialogForm({
  initialCaption,
  onCaptionChange,
  sources,
  onRead,
}: {
  initialCaption: string;
  onCaptionChange: (caption: string) => void;
  sources: ReadingFormSources;
  onRead: (caption: string) => Promise<ModalOutcome>;
}) {
  const language = useLanguage();
  const words = useWords(AI_FILL_WORDS);
  const { captionLabel, captionHint } = useWords(REPOST_FORM_WORDS).fields;
  const runModalTask = useModalTask();
  // The pop-up keeps the body it was opened with, so the field holds its own copy of the caption.
  const [caption, setCaption] = useState(initialCaption);
  const [isReading, setIsReading] = useState(false);
  const readsGuidebook = sources.guidebookFileNames.length > 0;

  const changeCaption = (typed: string) => {
    setCaption(typed);
    onCaptionChange(typed);
  };

  const readWhileFieldIsOff = async (): Promise<ModalOutcome> => {
    setIsReading(true);
    try {
      return await onRead(caption);
    } finally {
      setIsReading(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runModalTask(readWhileFieldIsOff);
  };

  return (
    <form id={READING_DIALOG_FORM_ID} noValidate onSubmit={submit} className="stack-md">
      <FormField>
        <FormLabel htmlFor={fieldIdOf("caption")} optional>
          {captionLabel}
        </FormLabel>
        <FormTextarea
          id={fieldIdOf("caption")}
          rows={8}
          value={caption}
          disabled={isReading}
          onChange={(event) => changeCaption(event.target.value)}
          aria-describedby={helpIdOf("caption")}
        />
        <p className="form-help" id={helpIdOf("caption")}>
          {captionHint}
        </p>
      </FormField>
      {/* A file name without a space has to break, or the dialog slides sideways. */}
      <p className="form-help repost-reading-file">{alsoReadLineOf(sources, language)}</p>
      <p className="form-help">
        {words.privacyNote}{" "}
        <a
          href={addressInLanguage(language, PRIVACY_PAGE_SECTION)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {words.privacyLink}
        </a>
      </p>
      {isReading ? (
        <p className="repost-reading-pending" role="status">
          <Spinner size="sm" />
          {readsGuidebook ? words.readingPostAndGuidebooks : words.readingPost}
        </p>
      ) : null}
    </form>
  );
}
