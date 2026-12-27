"use client";

import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/language/language-context";
import { Button } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { FEE_RULE_WORDS } from "@/lib/language/words/fee-rule-words";

// These three refusals come from the server already worded in Indonesian.
const SERVER_WORDED_CODES = [
  "fee_rule_cancel_exposes_rule",
  "fee_rule_cancel_too_late",
  "fee_rule_not_cancellable",
];

type CancelErrorBody = { error?: { code?: string; message?: string } };

const refusalMessageOf = (body: CancelErrorBody | null, language: AppLanguage): string => {
  const code = body?.error?.code;
  const message = body?.error?.message;

  if (code !== undefined && message !== undefined && SERVER_WORDED_CODES.includes(code)) {
    return message;
  }
  const words = wordsIn(FEE_RULE_WORDS, language);
  if (code !== undefined) {
    const operatorRefusals: Partial<Record<string, string>> = words.form.operatorRefusals;
    return operatorRefusals[code] ?? words.cancel.fallback;
  }
  return words.cancel.fallback;
};

export function CancelFeeRuleButton({ ruleId }: { ruleId: string }) {
  const router = useRouter();
  const { addToast } = useToast();
  const { openModal } = useModal();
  const language = useLanguage();
  const words = wordsIn(FEE_RULE_WORDS, language).cancel;

  const cancelRule = async (): Promise<ModalOutcome> => {
    try {
      const response = await fetch(`/api/finance-ops/fee-rules/${encodeURIComponent(ruleId)}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as CancelErrorBody | null;
        return { ok: false, message: refusalMessageOf(body, language) };
      }

      addToast({ type: "success", message: words.cancelled });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: words.networkFailed };
    }
  };

  const openConfirm = () => {
    openModal({
      title: words.title,
      alert: true,
      body: <p>{words.consequence}</p>,
      actions: [
        { label: words.goBack },
        { label: words.button, variant: "primary", tone: "danger", onClick: cancelRule },
      ],
    });
  };

  return (
    <Button variant="link" size="sm" className="danger-link" onClick={openConfirm}>
      {words.button}
    </Button>
  );
}
