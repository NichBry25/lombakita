"use client";

import { useId } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";

const PUBLISH_FAILED_MESSAGE = "Hasil gagal diterbitkan. Coba lagi.";
const NOTHING_TO_PUBLISH_TOAST = "Belum ada hasil draf untuk diterbitkan.";
const CATEGORY_NOT_FOUND_CODE = "result_category_not_found";
const BEFORE_EVENT_END_CODE = "result_publish_before_event_end";
const ACTOR_IS_ENTRANT_CODE = "result_actor_is_entrant";
const REFUSAL_CODES_WITH_OWN_MESSAGE = [
  CATEGORY_NOT_FOUND_CODE,
  BEFORE_EVENT_END_CODE,
  ACTOR_IS_ENTRANT_CODE,
];

type PublishAllCounts = { publishedCount: number; skippedWithoutLabelCount: number };

const publishedToastFor = ({
  publishedCount,
  skippedWithoutLabelCount,
}: PublishAllCounts): string => {
  if (publishedCount === 0) return NOTHING_TO_PUBLISH_TOAST;
  const published = `${publishedCount} hasil diterbitkan.`;
  if (skippedWithoutLabelCount === 0) return published;
  return `${published} ${skippedWithoutLabelCount} draf tanpa hasil dilewati.`;
};

const refusalMessageFrom = async (response: Response): Promise<string> => {
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string } };
    const code = body.error?.code;
    const speaksForItself = code !== undefined && REFUSAL_CODES_WITH_OWN_MESSAGE.includes(code);
    if (speaksForItself && typeof body.error?.message === "string") return body.error.message;
    return PUBLISH_FAILED_MESSAGE;
  } catch {
    return PUBLISH_FAILED_MESSAGE;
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

  // Plain fetch: the route acts on other people's results and reads no expected-user header.
  const requestPublishAll = async (): Promise<ModalOutcome> => {
    const url = `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competitionId)}/results/publish`;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ categoryId }),
      });
      if (!response.ok) return { ok: false, message: await refusalMessageFrom(response) };
      const counts = (await response.json()) as PublishAllCounts;
      addToast({ type: "success", message: publishedToastFor(counts) });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: PUBLISH_FAILED_MESSAGE };
    }
  };

  const confirmPublishAll = () => {
    openModal({
      title: isOnlyCabang ? "Terbitkan semua hasil?" : "Terbitkan semua hasil cabang ini?",
      body: isOnlyCabang
        ? "Semua hasil berstatus draf diterbitkan dan setiap peserta diberi tahu. Draf tanpa hasil dilewati."
        : `Semua hasil berstatus draf di cabang ${categoryTitle} diterbitkan dan setiap peserta diberi tahu. Draf tanpa hasil dilewati.`,
      actions: [
        { label: "Batal" },
        { label: "Terbitkan", variant: "primary", onClick: requestPublishAll },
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
        Terbitkan semua hasil
      </Button>
      {isWaiting ? (
        <p id={waitMessageId} className="participant-summary-withheld">
          {publishWaitMessage}
        </p>
      ) : null}
    </>
  );
}
