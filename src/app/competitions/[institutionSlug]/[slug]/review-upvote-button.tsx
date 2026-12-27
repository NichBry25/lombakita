"use client";

import { useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Icon } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { errorMessageFor } from "@/lib/errors/error-copy";
import {
  COMPETITION_ACTION_WORDS,
  type HelpfulWords,
} from "@/lib/language/words/competition-action-words";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";
import { sessionFetch } from "@/lib/session/session-fetch";

const upvoteErrorCopyOf = (words: HelpfulWords): Partial<Record<string, string>> => ({
  review_upvote_own: words.ownReview,
  review_not_found: words.reviewGone,
});

type Props = {
  competitionId: string;
  reviewId: string;
  upvoteCount: number;
  upvotedByMe: boolean;
  // Null for a visitor who is not signed in, who sees the count only.
  expectedUserId: string | null;
  writtenByMe: boolean;
};

function UpvoteCount({ count }: { count: number }) {
  const words = useWords(COMPETITION_ACTION_WORDS).helpful;

  return (
    <span className="detail-review-upvote" role="img" aria-label={words.countName(count)}>
      <Icon name="thumbs-up" size="sm" aria-hidden="true" />
      <span className="data-text">{count}</span>
    </span>
  );
}

/** The upvote of one review: a toggle for a signed-in reader, the count alone for anyone else. */
export function ReviewUpvoteButton({ expectedUserId, writtenByMe, ...toggleProps }: Props) {
  if (expectedUserId === null || writtenByMe) {
    return <UpvoteCount count={toggleProps.upvoteCount} />;
  }
  return <UpvoteToggle {...toggleProps} expectedUserId={expectedUserId} />;
}

type UpvoteToggleProps = Omit<Props, "expectedUserId" | "writtenByMe"> & {
  expectedUserId: string;
};

function UpvoteToggle({
  competitionId,
  reviewId,
  upvoteCount,
  upvotedByMe,
  expectedUserId,
}: UpvoteToggleProps) {
  const { addToast } = useToast();
  const words = useWords(COMPETITION_ACTION_WORDS).helpful;
  const language = useLanguage();
  const { requestNotSent } = useWords(SHARED_REFUSAL_WORDS);
  const [upvoted, setUpvoted] = useState(upvotedByMe);
  const [count, setCount] = useState(upvoteCount);
  const [isSaving, setIsSaving] = useState(false);

  // The toggle shows its new state at once and goes back if the server refuses it.
  const onToggle = async () => {
    if (isSaving) return;
    const wantsUpvote = !upvoted;
    const step = wantsUpvote ? 1 : -1;
    setIsSaving(true);
    setUpvoted(wantsUpvote);
    setCount((current) => current + step);
    const undo = () => {
      setUpvoted(!wantsUpvote);
      setCount((current) => current - step);
    };
    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${competitionId}/reviews/${reviewId}/upvote`,
        { method: wantsUpvote ? "PUT" : "DELETE" },
      );
      if (!response.ok) {
        undo();
        const payload = (await response.json().catch(() => null)) as {
          error?: { code?: string };
        } | null;
        addToast({
          type: "error",
          message: errorMessageFor(
            payload?.error?.code,
            upvoteErrorCopyOf(words),
            words.saveFailed,
            language,
          ),
        });
      }
    } catch {
      undo();
      addToast({ type: "error", message: requestNotSent });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <button
      type="button"
      className="detail-review-upvote"
      data-pressable="true"
      aria-pressed={upvoted}
      aria-label={words.buttonName(count)}
      onClick={() => void onToggle()}
    >
      <Icon name="thumbs-up" size="sm" aria-hidden="true" />
      <span className="data-text">{count}</span>
    </button>
  );
}
