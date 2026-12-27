"use client";

import { Button } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { HOST_CHECK_WORDS } from "@/lib/language/words/host-check-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

// An owner or staff member of the workspace takes back the pending check on this draft, whoever
// opened it, so the draft can be edited again. Both shells that show a pending check render it, so
// the confirm, the request and the words are written once.
export const WithdrawHostCheckButton = ({
  institutionSlug,
  competitionId,
  expectedUserId,
  disabled = false,
  onWithdrawn,
}: {
  institutionSlug: string;
  competitionId: string;
  // Rule 16: the rendered-for user id, sent as `X-Expected-User-Id`.
  expectedUserId: string;
  disabled?: boolean;
  onWithdrawn: () => void;
}) => {
  const { openModal } = useModal();
  const { addToast } = useToast();
  const words = useWords(HOST_CHECK_WORDS);
  const language = useLanguage();

  const withdrawHostCheck = async (): Promise<ModalOutcome> => {
    const url = `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competitionId)}/host-check`;
    try {
      const response = await sessionFetch(expectedUserId, url, { method: "DELETE" });
      if (!response.ok) {
        const code = await readErrorCode(response);
        return {
          ok: false,
          message: errorMessageFor(code, words.refusals, words.failed, language),
        };
      }
    } catch {
      return { ok: false, message: words.notSent };
    }
    addToast({ type: "success", message: words.withdrawn });
    onWithdrawn();
    return { ok: true };
  };

  const confirmWithdraw = () => {
    openModal({
      title: words.confirmTitle,
      body: words.confirmBody,
      alert: true,
      actions: [
        { label: words.keepButton },
        {
          label: words.withdrawButton,
          variant: "primary",
          tone: "danger",
          onClick: withdrawHostCheck,
        },
      ],
    });
  };

  return (
    <Button variant="outline" tone="danger" size="sm" disabled={disabled} onClick={confirmWithdraw}>
      {words.withdrawButton}
    </Button>
  );
};
