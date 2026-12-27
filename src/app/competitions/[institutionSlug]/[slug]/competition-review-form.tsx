"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLanguageChangeQuestion } from "@/components/language/language-change-question";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, FormLabel, FormLabelText, FormTextarea, StarRatingInput } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { errorMessageFor, refusalCopyKey } from "@/lib/errors/error-copy";
import {
  COMPETITION_ACTION_WORDS,
  type ReviewFormWords,
} from "@/lib/language/words/competition-action-words";
import { LANGUAGE_SWITCH_WORDS } from "@/lib/language/words/language-switch-words";
import { sessionFetch } from "@/lib/session/session-fetch";

// A key "<code>.<field>" holds the sentence for a refusal about one field.
const reviewErrorCopyOf = (words: ReviewFormWords): Partial<Record<string, string>> => ({
  forbidden: words.notCandidate,
  "review_invalid_value.stars": words.invalidStars,
  "review_invalid_value.body": words.invalidBody,
  review_invalid_value: words.invalidValue,
  review_not_eligible: words.notEligible,
  review_not_open: words.notOpen,
  review_competition_cancelled: words.competitionCanceled,
});

type Props = {
  competitionId: string;
  expectedUserId: string;
  initialReview: { stars: number; body: string | null } | null;
};

export function CompetitionReviewForm({ competitionId, expectedUserId, initialReview }: Props) {
  const router = useRouter();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(COMPETITION_ACTION_WORDS).reviewForm;
  const { pageQuestionTitle } = useWords(LANGUAGE_SWITCH_WORDS);
  const storedStars = initialReview?.stars ?? 5;
  const storedBody = initialReview?.body ?? "";
  const [stars, setStars] = useState(storedStars);
  const [body, setBody] = useState(storedBody);
  const [isSaving, setIsSaving] = useState(false);
  const hasUnsentReview = stars !== storedStars || body.trim() !== storedBody.trim();
  useLanguageChangeQuestion(
    hasUnsentReview
      ? { title: pageQuestionTitle, body: words.languageChangeBody, allowsChange: true }
      : null,
  );

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${competitionId}/reviews/me`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ stars, body }),
        },
      );
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { code?: string; details?: { fields?: string[] } };
        } | null;
        const errorCopy = reviewErrorCopyOf(words);
        const copyKey = refusalCopyKey(
          payload?.error?.code,
          payload?.error?.details?.fields?.[0],
          errorCopy,
        );
        addToast({
          type: "error",
          message: errorMessageFor(copyKey, errorCopy, words.saveFailed, language),
        });
        return;
      }
      addToast({
        type: "success",
        message: initialReview ? words.updated : words.sent,
      });
      router.refresh();
    } catch {
      addToast({ type: "error", message: words.connectionFailed });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form className="stack-sm" onSubmit={onSubmit}>
      <div className="form-field">
        <FormLabelText id="review-rating-label" required>
          {words.ratingLabel}
        </FormLabelText>
        <StarRatingInput
          id="review-rating"
          labelledBy="review-rating-label"
          value={stars}
          onChange={setStars}
        />
      </div>
      <div className="form-field">
        <FormLabel htmlFor="review-body" optional>
          {words.reviewLabel}
        </FormLabel>
        <FormTextarea
          id="review-body"
          rows={3}
          value={body}
          maxLength={2000}
          onChange={(event) => setBody(event.target.value)}
        />
      </div>
      <Button type="submit" loading={isSaving}>
        {initialReview ? words.saveChanges : words.send}
      </Button>
    </form>
  );
}
