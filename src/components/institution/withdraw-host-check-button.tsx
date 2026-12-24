"use client";

import { IconButton } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { HOST_CHECK_WITHDRAWN_TOAST_TEXT } from "@/components/institution/competition-publish-messages";
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

const WITHDRAW_ERROR_COPY: Partial<Record<string, string>> = {
  host_check_not_pending: "Permintaan ini sudah tidak menunggu keputusan. Muat ulang halaman.",
  competition_not_found: "Lomba tidak ditemukan.",
};

const WITHDRAW_FALLBACK = "Permintaan gagal ditarik. Coba lagi.";

const CONFIRM_BODY =
  "Staf tidak akan memeriksa draf ini lagi. Setelah ditarik, draf bisa diubah dan dikirim untuk diperiksa lagi.";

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

  const withdrawHostCheck = async (): Promise<ModalOutcome> => {
    const url = `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competitionId)}/host-check`;
    try {
      const response = await sessionFetch(expectedUserId, url, { method: "DELETE" });
      if (!response.ok) {
        const code = await readErrorCode(response);
        return {
          ok: false,
          message: errorMessageFor(code, WITHDRAW_ERROR_COPY, WITHDRAW_FALLBACK),
        };
      }
    } catch {
      return { ok: false, message: NETWORK_ERROR_MESSAGE };
    }
    addToast({ type: "success", message: HOST_CHECK_WITHDRAWN_TOAST_TEXT });
    onWithdrawn();
    return { ok: true };
  };

  const confirmWithdraw = () => {
    openModal({
      title: "Tarik permintaan ini?",
      body: CONFIRM_BODY,
      alert: true,
      actions: [
        { label: "Batal" },
        {
          label: "Tarik Permintaan",
          variant: "primary",
          tone: "danger",
          onClick: withdrawHostCheck,
        },
      ],
    });
  };

  return (
    <IconButton
      label="Tarik Permintaan"
      icon="close"
      variant="outline"
      tone="danger"
      disabled={disabled}
      onClick={confirmWithdraw}
    />
  );
};
