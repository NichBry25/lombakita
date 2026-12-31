"use client";

import { useWords } from "@/components/language/use-words";
import { Button, ButtonLink, Feedback } from "@/components/ui";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";
import { SYSTEM_PAGE_WORDS } from "@/lib/language/words/system-page-words";

const LOAD_FAILURE_ID = "competition-load-failure";

// The page of a competition whose first read failed. It stays on screen while the retry reads.
export function CompetitionLoadFailure({
  institutionSlug,
  failureText,
  isRetrying,
  onRetry,
}: {
  institutionSlug: string;
  failureText: string;
  isRetrying: boolean;
  onRetry: () => void;
}) {
  const { heading, retryButton } = useWords(SYSTEM_PAGE_WORDS).unexpectedError;
  const { backToList } = useWords(COMPETITION_EDITOR_WORDS).notFound;
  return (
    <main className="page-shell app-page competition-form-page">
      <div className="stack-md">
        <h1>{heading}</h1>
        <Feedback
          tone="error"
          action={
            <div className="record-actions">
              <Button
                type="button"
                variant="outline"
                aria-describedby={LOAD_FAILURE_ID}
                loading={isRetrying}
                keepFocusWhileLoading
                onClick={onRetry}
              >
                {retryButton}
              </Button>
              <ButtonLink href={`/institution/${institutionSlug}/competitions`} variant="link">
                {backToList}
              </ButtonLink>
            </div>
          }
        >
          <p id={LOAD_FAILURE_ID}>{failureText}</p>
        </Feedback>
      </div>
    </main>
  );
}
