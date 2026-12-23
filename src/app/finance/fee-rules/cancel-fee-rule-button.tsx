"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { OPERATOR_ERROR_MESSAGES } from "./fee-rule-form";

const CANCEL_FALLBACK = "Aturan gagal dibatalkan. Coba lagi.";

// These three refusals come from the server already worded in Indonesian.
const SERVER_WORDED_CODES = [
  "fee_rule_cancel_exposes_rule",
  "fee_rule_cancel_too_late",
  "fee_rule_not_cancellable",
];

type CancelErrorBody = { error?: { code?: string; message?: string } };

const refusalMessageOf = (body: CancelErrorBody | null): string => {
  const code = body?.error?.code;
  const message = body?.error?.message;

  if (code !== undefined && message !== undefined && SERVER_WORDED_CODES.includes(code)) {
    return message;
  }
  if (code !== undefined) {
    return OPERATOR_ERROR_MESSAGES[code] ?? CANCEL_FALLBACK;
  }
  return CANCEL_FALLBACK;
};

export function CancelFeeRuleButton({ ruleId }: { ruleId: string }) {
  const router = useRouter();
  const { addToast } = useToast();
  const { openModal } = useModal();

  const cancelRule = async (): Promise<ModalOutcome> => {
    try {
      const response = await fetch(`/api/finance-ops/fee-rules/${encodeURIComponent(ruleId)}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as CancelErrorBody | null;
        return { ok: false, message: refusalMessageOf(body) };
      }

      addToast({ type: "success", message: "Aturan dibatalkan." });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: "Terjadi kesalahan jaringan." };
    }
  };

  const openConfirm = () => {
    openModal({
      title: "Batalkan aturan terjadwal?",
      alert: true,
      body: (
        <p>
          Aturan ini tidak akan berlaku. Institusi yang sudah diberi tahu akan menerima kabar bahwa
          perubahan ini dibatalkan.
        </p>
      ),
      actions: [
        { label: "Kembali" },
        { label: "Batalkan aturan", variant: "primary", tone: "danger", onClick: cancelRule },
      ],
    });
  };

  return (
    <Button variant="link" size="sm" className="danger-link" onClick={openConfirm}>
      Batalkan aturan
    </Button>
  );
}
