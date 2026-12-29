"use client";

import { useWords } from "@/components/language/use-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";

// The sentence stands once on the form, and every marked field points at it by this id.
export const OWN_CHECK_SENTENCE_ID = "repost-own-check-sentence";

/** The mark beside the label of a field that a person must compare with the post. */
export function OwnCheckMark() {
  const { ownCheckMark } = useWords(REPOST_FORM_WORDS).fields;
  return (
    <span className="status-badge repost-own-check-mark" data-status="closed">
      {ownCheckMark}
    </span>
  );
}

/** What the mark means. */
export function OwnCheckSentence() {
  const { ownCheckSentence } = useWords(REPOST_FORM_WORDS).fields;
  return (
    <p className="form-help" id={OWN_CHECK_SENTENCE_ID}>
      {ownCheckSentence}
    </p>
  );
}
