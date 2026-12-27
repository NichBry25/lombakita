"use client";

import { useId } from "react";
import { useRouter } from "next/navigation";
import { useWords } from "@/components/language/use-words";
import { Button } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { ORGANIZER_COMPETITION_PAGE_WORDS } from "@/lib/language/words/organizer-competition-page-words";
const CATEGORY_NOT_FOUND_CODE = "result_category_not_found";
const BEFORE_EVENT_END_CODE = "result_publish_before_event_end";
const ACTOR_IS_ENTRANT_CODE = "result_actor_is_entrant";
const REFUSAL_CODES_WITH_OWN_MESSAGE = [
  CATEGORY_NOT_FOUND_CODE,
  BEFORE_EVENT_END_CODE,
  ACTOR_IS_ENTRANT_CODE,
];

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

const refusalMessageFrom = async (response: Response, words: ResultsWords): Promise<string> => {
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string } };
    const code = body.error?.code;
    const speaksForItself = code !== undefined && REFUSAL_CODES_WITH_OWN_MESSAGE.includes(code);
    const routeSentence = body.error?.message;
    if (!speaksForItself || typeof routeSentence !== "string") return words.publishFailed;
    if (code === ACTOR_IS_ENTRANT_CODE) return words.actorIsEntrant(routeSentence);
    return routeSentence;
  } catch {
    return words.publishFailed;
  }
};

export function CabangResultsPublishButton({
  institutionSlug,
  competitionId,
  categoryId,
  categoryTitle,
  isOnlyCabang,
  publishWaitMessage,
}: {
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

  // Plain fetch: the route acts on other people's results and reads no expected-user header.
  const requestPublishAll = async (): Promise<ModalOutcome> => {
    const url = `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competitionId)}/results/publish`;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ categoryId }),
      });
      if (!response.ok) return { ok: false, message: await refusalMessageFrom(response, words) };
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
