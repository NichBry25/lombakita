"use client";

import { useId } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { bulkPublishWaitMessageOf } from "@/lib/competitions/bulk-result-publish-window";
import type { AppLanguage } from "@/lib/language/app-languages";
import { ORGANIZER_COMPETITION_PAGE_WORDS } from "@/lib/language/words/organizer-competition-page-words";
import { resolveSessionMismatchMessage, sessionFetch } from "@/lib/session/session-fetch";
const CATEGORY_NOT_FOUND_CODE = "result_category_not_found";
const BEFORE_EVENT_END_CODE = "result_publish_before_event_end";
const ACTOR_IS_ENTRANT_CODE = "result_actor_is_entrant";

type PublishAllCounts = { publishedCount: number; skippedWithoutLabelCount: number };

type ResultsWords = (typeof ORGANIZER_COMPETITION_PAGE_WORDS)["id"]["results"];

const publishedToastFor = (
  { publishedCount, skippedWithoutLabelCount }: PublishAllCounts,
  words: ResultsWords,
): string => {
  if (publishedCount === 0) return words.nothingToPublish;
  const published = words.published(publishedCount);
  if (skippedWithoutLabelCount === 0) return published;
  return `${published} ${words.skipped(skippedWithoutLabelCount)}`;
};

export const refusalMessageFrom = async (
  response: Response,
  words: ResultsWords,
  language: AppLanguage,
): Promise<string> => {
  try {
    const body = (await response.json()) as {
      error?: { code?: string; message?: string; details?: { eventEndAt?: string | null } };
    };
    const code = body.error?.code;
    if (code === CATEGORY_NOT_FOUND_CODE) return words.categoryNotFound;
    if (code === BEFORE_EVENT_END_CODE) {
      const eventEndAt = body.error?.details?.eventEndAt ?? null;
      return bulkPublishWaitMessageOf(eventEndAt, language);
    }
    const routeSentence = body.error?.message;
    if (code === ACTOR_IS_ENTRANT_CODE && typeof routeSentence === "string") {
      return words.actorIsEntrant(routeSentence);
    }
    return resolveSessionMismatchMessage(code, words.publishFailed, language);
  } catch {
    return words.publishFailed;
  }
};

export function CabangResultsPublishButton({
  expectedUserId,
  institutionSlug,
  competitionId,
  categoryId,
  categoryTitle,
  isOnlyCabang,
  publishWaitMessage,
}: {
  expectedUserId: string;
  institutionSlug: string;
  competitionId: string;
  categoryId: string;
  categoryTitle: string;
  // The competition holds this one cabang, so the confirmation speaks of all results.
  isOnlyCabang: boolean;
  // Why the button waits, or null once the event has ended.
  publishWaitMessage: string | null;
}) {
  const router = useRouter();
  const { openModal } = useModal();
  const { addToast } = useToast();
  const waitMessageId = useId();
  const pageWords = useWords(ORGANIZER_COMPETITION_PAGE_WORDS);
  const words = pageWords.results;
  const language = useLanguage();

  // The publish is recorded under the caller's account, so the request names the page's account.
  const requestPublishAll = async (): Promise<ModalOutcome> => {
    const url = `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competitionId)}/results/publish`;
    try {
      const response = await sessionFetch(expectedUserId, url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ categoryId }),
      });
      if (!response.ok) {
        const message = await refusalMessageFrom(response, words, language);
        return { ok: false, message };
      }
      const counts = (await response.json()) as PublishAllCounts;
      addToast({ type: "success", message: publishedToastFor(counts, words) });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: words.publishFailed };
    }
  };

  const confirmPublishAll = () => {
    openModal({
      title: isOnlyCabang ? words.publishAllTitle : words.publishBranchTitle,
      body: isOnlyCabang ? words.publishAllBody : words.publishBranchBody(categoryTitle),
      actions: [
        { label: pageWords.cancel },
        { label: words.publishButton, variant: "primary", onClick: requestPublishAll },
      ],
    });
  };

  const isWaiting = publishWaitMessage !== null;

  return (
    <>
      <Button
        variant="primary"
        onClick={confirmPublishAll}
        disabled={isWaiting}
        aria-describedby={isWaiting ? waitMessageId : undefined}
      >
        {words.publishAllButton}
      </Button>
      {isWaiting ? (
        <p id={waitMessageId} className="participant-summary-withheld">
          {publishWaitMessage}
        </p>
      ) : null}
    </>
  );
}
